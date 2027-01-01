/**
 * `mimir mcp` driven as an MCP client drives it, over the stdio of a process or
 * of an Application run in process. Test-only.
 *
 * The in-process one runs on `processHandle` with piped streams rather than `mockProcess`: the
 * mock's stdin is fixed text that ends, while an MCP session writes each
 * request after it has read the previous reply. Environment and home are given
 * (`home: ''` is no home), so no real home is read.
 */
import { PassThrough } from 'node:stream';
import type { Readable, Writable } from 'node:stream';

import { processHandle } from '@loomcli/core';
import type { Application } from '@loomcli/core';
import { parseJson } from '@mimir/helpers';

/** What a tool call answered. */
export type ToolAnswer = { isError: boolean; structured: unknown; text: string };

/** One JSON-RPC message the server wrote. */
export type Reply = {
  error?: { code: number; message: string };
  id?: number | string | null;
  method?: string;
  result?: Record<string, unknown>;
};

type ListedTool = { description: string; name: string };

/** A stream that is not a terminal. */
const pipe = { columns: undefined, isTTY: false, rows: undefined };

/** The text parts of a result's content, joined. */
const textOf = (content: unknown): string =>
  (Array.isArray(content) ? content : [])
    .map((part: { text?: unknown }) => (typeof part.text === 'string' ? part.text : ''))
    .join('');

/** A client on the two ends of a server's stdio. */
export function mcpClient(stdin: Writable, stdout: Readable) {
  const waiting = new Map<number, (reply: Reply) => void>();
  /** Every message the server wrote, in order. */
  const written: Reply[] = [];
  let printed = '';
  let buffered = '';
  stdout.on('data', (chunk: Buffer) => {
    printed += chunk.toString('utf8');
    buffered += chunk.toString('utf8');
    const lines = buffered.split('\n');
    buffered = lines.pop() ?? '';
    for (const line of lines) {
      const message = parseJson<Reply>(line);
      written.push(message);
      if (typeof message.id === 'number') {
        waiting.get(message.id)?.(message);
      }
    }
  });
  let id = 0;
  const send = (line: string) => stdin.write(`${line}\n`);
  /** Send a request, and give its id to cancel it by. */
  const start = (method: string, params: Record<string, unknown> = {}) => {
    id += 1;
    const { promise: answered, resolve } = Promise.withResolvers<Reply>();
    waiting.set(id, resolve);
    send(JSON.stringify({ id, jsonrpc: '2.0', method, params }));
    return { answered, id };
  };
  const request = (method: string, params?: Record<string, unknown>) =>
    start(method, params).answered;
  return {
    call: async (name: string, args: Record<string, unknown> = {}): Promise<ToolAnswer> => {
      const { error, result } = await request('tools/call', { arguments: args, name });
      if (result === undefined) {
        throw new Error(`protocol error calling ${name}: ${error?.message ?? 'no result'}`);
      }
      return {
        isError: result.isError === true,
        structured: result.structuredContent,
        text: textOf(result.content),
      };
    },
    /** Begin as a client does, and return what the agent is told. */
    initialize: async (): Promise<string> => {
      const { result } = await request('initialize', {
        capabilities: {},
        clientInfo: { name: 'test', version: '1.0.0' },
        protocolVersion: '2025-06-18',
      });
      send(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }));
      return String(result?.instructions);
    },
    /** Everything the server wrote. */
    printed: () => printed,
    request,
    send,
    start,
    tools: async (): Promise<ListedTool[]> => {
      const { result } = await request('tools/list');
      const tools = result?.tools;
      return Array.isArray(tools) ? tools.map((tool: ListedTool) => tool) : [];
    },
    written,
  };
}

export type McpSession = ReturnType<typeof mcpSession>;

/** `<app> mcp` run in process over piped stdio. */
export function mcpSession(app: Pick<Application, 'run'>, env: Record<string, string> = {}) {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  let warned = '';
  stderr.on('data', (chunk: Buffer) => {
    warned += chunk.toString('utf8');
  });
  // run() sets the process exit code too; the test process keeps its own.
  const before = process.exitCode;
  const running = app.run({
    process: processHandle({
      argv: ['mcp'],
      env: { TERM: 'xterm-256color', ...env },
      home: '',
      stderr,
      stdin,
      stdout,
      terminal: { stderr: pipe, stdin: { isTTY: false }, stdout: pipe },
    }),
  });
  const client = mcpClient(stdin, stdout);
  return {
    ...client,
    /** End the client's side, and give the exit code once the server has ended. */
    close: async (): Promise<number> => {
      stdin.end();
      const exitCode = await running;
      process.exitCode = before ?? 0;
      return exitCode;
    },
    /** Everything written to stdout and stderr. */
    printed: () => client.printed() + warned,
  };
}
