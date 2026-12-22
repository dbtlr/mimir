import { expect } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { SQLITE_FILE } from '@mimir/core';
import { WINDOW_VERSION, writeMigratedSqliteFile } from '@mimir/core/testing';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { z } from 'zod';

import { readHostConfig } from './config';
import { guardEveryRoute, hostGuard } from './guard';
import { openHost } from './host';

/** A real host over a new store, serving its MCP endpoints behind its guards on a port of its own. */
export async function openMcpHost() {
  const root = await mkdtemp(join(tmpdir(), 'mimir-host-mcp-'));
  await writeMigratedSqliteFile(join(root, SQLITE_FILE));
  const host = await openHost(await readHostConfig({ MIMIR_DATA_DIR: root }), WINDOW_VERSION);
  const server = Bun.serve({
    fetch: guardEveryRoute(
      (request) =>
        new URL(request.url).pathname === '/device/mcp'
          ? host.handleDeviceMcp(request)
          : host.handleMcp(request),
      Promise.resolve(hostGuard(undefined)),
    ),
    hostname: '127.0.0.1',
    port: 0,
  });
  const endpoint = new URL('/mcp', server.url);
  const deviceEndpoint = new URL('/device/mcp', server.url);
  return {
    close: async () => {
      await server.stop(true);
      await host.close();
      await rm(root, { force: true, recursive: true });
    },
    /** An MCP client with nothing but the URL and a token. */
    connect: async (token: string, url = endpoint) => {
      const client = new Client({ name: 'remote-agent', version: '1.0.0' });
      await client.connect(
        new StreamableHTTPClientTransport(url, {
          requestInit: { headers: { authorization: `Bearer ${token}` } },
        }),
      );
      return client;
    },
    deviceEndpoint,
    endpoint,
    host,
  };
}

const answerSchema = z.object({
  content: z.tuple([z.object({ text: z.string(), type: z.literal('text') })]),
  isError: z.boolean().optional(),
  structuredContent: z.unknown().optional(),
});

const failureSchema = z.object({
  failure: z.strictObject({
    code: z.string(),
    hints: z.array(z.string()),
    message: z.string(),
  }),
});

const send = async (client: Client, name: string, input: Record<string, unknown>) =>
  answerSchema.parse(await client.callTool({ arguments: input, name }));

/** Call a tool that must succeed, and return all an agent gets: its text. */
export async function call(client: Client, name: string, input: Record<string, unknown> = {}) {
  const { content, isError, structuredContent } = await send(client, name, input);
  expect(isError ?? false, content[0].text).toBe(false);
  expect(structuredContent).toBeUndefined();
  return content[0].text;
}

/** Call a tool that must be refused, and return the failure it carries. */
export async function refusal(client: Client, name: string, input: Record<string, unknown>) {
  const { content, isError, structuredContent } = await send(client, name, input);
  expect(isError, content[0].text).toBe(true);
  const { failure } = failureSchema.parse(structuredContent);
  // The text says the same, for a client that reads no structured content.
  expect(content[0].text).toBe([failure.message, ...failure.hints].join('\n'));
  return failure;
}
