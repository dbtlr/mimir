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
import type { GrantAccess } from './access-grant';
import { findTool, listTools, MCP_INSTRUCTIONS, runTool } from './mcp-tools';
import { methodNotAllowed } from './pairing';

/*
 * The host's MCP endpoint for remote agents, over Streamable HTTP. It keeps no
 * session: each request is admitted by its own access grant and served by a
 * server that lives as long as the request. The board is reached only through
 * the Engine the grant is admitted to.
 */

/** The largest request body the endpoint reads: 1 MiB. */
export const MCP_BODY_BYTES = 1024 * 1024;

export type McpHandlerOptions = {
  /** Admit a request by its access grant, or reject with {@link UnauthorizedError}. */
  authorize: (request: Request) => Promise<GrantAccess>;
  log: (line: string) => void;
  version: string;
};

/**
 * Answer one request at `/mcp`. The mounting host applies Host filtering and
 * the cross-origin write check first.
 */
export function createMcpHandler({ authorize, log, version }: McpHandlerOptions) {
  return async (request: Request): Promise<Response> => {
    const fault = (error: unknown, tool?: string) =>
      log(
        `✗ host: request did not complete — ${formatDiagnostic({
          ...describeFault(error),
          method: request.method,
          path: '/mcp',
          tool,
        })}`,
      );
    try {
      const grant = await authorize(request);
      // Without a session there is no stream to open with GET and none to end with DELETE.
      return request.method === 'POST'
        ? await serve(request, { fault, grant, version })
        : methodNotAllowed('POST');
    } catch (error) {
      if (error instanceof UnauthorizedError) {
        return unauthorized();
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

/** Serve one POST. A grant that dies during it rejects with {@link UnauthorizedError}. */
async function serve(request: Request, { fault, grant, version }: Serving): Promise<Response> {
  const died = Promise.withResolvers<never>();
  // The handlers are set by hand: the SDK's own tool registry checks arguments
  // before the tool runs and words the refusal itself, in place of the Engine.
  const mcp = new McpServer({ name: 'mimir', version }, { instructions: MCP_INSTRUCTIONS });
  mcp.server.registerCapabilities({ tools: {} });
  // Without a session a cancellation can only arrive beside its own call, and the
  // SDK would then leave the HTTP request unanswered.
  mcp.server.removeNotificationHandler('notifications/cancelled');
  mcp.server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: listTools(grant.access) }));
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
  { engine }: GrantAccess,
  { arguments: input = {}, name }: CallToolRequest['params'],
): Promise<CallToolResult> {
  const tool = findTool(name);
  if (tool === undefined) {
    throw new McpError(ErrorCode.InvalidParams, `there is no tool named ${name}`);
  }
  const output = await runTool(tool, engine, input);
  return {
    content: [{ text: JSON.stringify(output), type: 'text' }],
    structuredContent: output,
  };
}

/** A refused call, in the shape `mimir mcp` gives one: the Engine's code, message, and hints. */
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

/** The one answer to a request without a live grant, whatever is wrong with its credential. */
function unauthorized(): Response {
  return Response.json(
    {
      error: {
        code: 'unauthorized',
        hint: 'send the token of a live access grant as Authorization: Bearer <token>; the operator creates one on the host',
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
