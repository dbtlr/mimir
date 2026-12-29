import { MimirError } from '@mimir/contract';
import { describeFault, formatDiagnostic } from '@mimir/helpers';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from '@modelcontextprotocol/sdk/types.js';
import type { CallToolRequest, CallToolResult } from '@modelcontextprotocol/sdk/types.js';

import { HostFaultError } from '../api/errors';
import { UnauthorizedError } from './access-grant';
import type { CredentialKind, GrantAccess } from './access-grant';
import { findTool, listTools, MCP_INSTRUCTIONS } from './mcp-listing';
import { methodNotAllowed } from './pairing';

/*
 * The host's MCP endpoint, over Streamable HTTP: for remote agents, and for the
 * `mimir mcp` of a paired device. It keeps no session: each request is admitted
 * by the token it carries, an access grant's or a paired device's, and served by a
 * server that lives as long as the request. The board is reached only through
 * the Engine the token is admitted to.
 */

/** The largest request body the endpoint reads: 1 MiB. */
export const MCP_BODY_BYTES = 1024 * 1024;

/**
 * Where each kind of token is admitted. They are apart so that a proxy which
 * exposes `/mcp` to remote agents opens nothing to a paired device's token.
 */
export const MCP_PATHS: Record<CredentialKind, string> = { device: '/device/mcp', grant: '/mcp' };

/** What a caller without a live token of the endpoint's kind is told to send. */
const CREDENTIAL_HINTS: Record<CredentialKind, string> = {
  device:
    'send the token of a paired device as Authorization: Bearer <token>; run mimir pair on the device',
  grant:
    'send the token of a live access grant as Authorization: Bearer <token>; the operator creates one on the host',
};

export type McpHandlerOptions = {
  /** Admit a request by its token of this kind, or reject with {@link UnauthorizedError}. */
  authorize: (request: Request, kind: CredentialKind) => Promise<GrantAccess>;
  log: (line: string) => void;
  version: string;
};

/**
 * Answer one request at the endpoint for a kind of token. The mounting host applies Host filtering and
 * the cross-origin write check first.
 */
export function createMcpHandler({ authorize, log, version }: McpHandlerOptions) {
  return async (request: Request, kind: CredentialKind): Promise<Response> => {
    const fault = (error: unknown, tool?: string) =>
      log(
        `✗ host: request did not complete — ${formatDiagnostic({
          ...describeFault(error),
          method: request.method,
          path: MCP_PATHS[kind],
          tool,
        })}`,
      );
    try {
      const grant = await authorize(request, kind);
      // Without a session there is no stream to open with GET and none to end with DELETE.
      return request.method === 'POST'
        ? await serve(request, { fault, grant, version })
        : methodNotAllowed('POST');
    } catch (error) {
      if (error instanceof UnauthorizedError) {
        return unauthorized(kind);
      }
      fault(error);
      return failed();
    }
  };
}

type Serving = {
  fault: (error: unknown, tool: string) => void;
  grant: GrantAccess;
  version: string;
};

/** Serve one POST. A credential that dies during it rejects with {@link UnauthorizedError}. */
async function serve(request: Request, { fault, grant, version }: Serving): Promise<Response> {
  const died = Promise.withResolvers<never>();
  // The handlers are set by hand: the SDK's own tool registry checks arguments
  // before the tool runs and words the refusal itself, in place of the Engine.
  const mcp = new McpServer({ name: 'mimir', version }, { instructions: MCP_INSTRUCTIONS });
  mcp.server.registerCapabilities({ tools: {} });
  // Without a session a cancellation can only arrive beside its own call, and the
  // SDK would then leave the HTTP request unanswered.
  mcp.server.removeNotificationHandler('notifications/cancelled');
  mcp.server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: listTools(grant.access, grant.credentialKind),
  }));
  mcp.server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    try {
      return await callTool(grant, params);
    } catch (error) {
      if (error instanceof UnauthorizedError) {
        died.reject(error);
      }
      if (error instanceof UnauthorizedError || error instanceof McpError) {
        throw error;
      }
      if (!(error instanceof MimirError)) {
        fault(error, params.name);
      }
      return refused(error);
    }
  });
  const transport = new WebStandardStreamableHTTPServerTransport({
    // One JSON answer, whose status is still open while the tool runs.
    enableJsonResponse: true,
    maxRequestBodySize: MCP_BODY_BYTES,
  });
  await mcp.connect(transport);
  try {
    const response = await Promise.race([transport.handleRequest(request), died.promise]);
    response.headers.set('cache-control', 'no-store');
    return response;
  } finally {
    await mcp.close();
  }
}

async function callTool(
  grant: GrantAccess,
  { arguments: input = {}, name }: CallToolRequest['params'],
): Promise<CallToolResult> {
  const tool = findTool(name);
  if (tool === undefined) {
    throw new McpError(ErrorCode.InvalidParams, `there is no tool named ${name}`);
  }
  return { content: [{ text: await tool(grant, input), type: 'text' }] };
}

/** A refused call: the message and hint as text, and beside them the Engine's own code. */
function refused(error: unknown): CallToolResult {
  const { code, hint, message } =
    error instanceof MimirError ? error : { code: 'internal', ...faultText() };
  const hints = hint === undefined ? [] : [hint];
  return {
    content: [{ text: [message, ...hints].join('\n'), type: 'text' }],
    isError: true,
    structuredContent: { failure: { code, hints, message } },
  };
}

/** What a caller reads for a fault inside the host; the cause stays in the host's log. */
function faultText() {
  const { hint, message } = new HostFaultError();
  return { hint, message };
}

/** The one answer to a request without a live token, whatever is wrong with its credential. */
function unauthorized(kind: CredentialKind): Response {
  return Response.json(
    {
      error: {
        code: 'unauthorized',
        hint: CREDENTIAL_HINTS[kind],
        message: 'unauthorized',
      },
    },
    { headers: { 'cache-control': 'no-store', 'www-authenticate': 'Bearer' }, status: 401 },
  );
}

function failed(): Response {
  return Response.json(
    { error: { code: 'internal', ...faultText() } },
    { headers: { 'cache-control': 'no-store' }, status: 500 },
  );
}
