import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { EngineMethods } from '@mimir/contract';
import { SQLITE_FILE } from '@mimir/core';
import {
  errorOf,
  pairTestDevice,
  WINDOW_VERSION,
  writeMigratedSqliteFile,
} from '@mimir/core/testing';
import { RemoteEngine } from '@mimir/wire/client';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { z } from 'zod';

import { UnauthorizedError } from './access-grant';
import { readHostConfig } from './config';
import { guardEveryRoute, hostGuard } from './guard';
import { openHost } from './host';
import { createMcpHandler, MCP_BODY_BYTES } from './mcp';

/*
 * A remote agent's whole path to the board: an MCP client that holds a URL and
 * a bearer token, against a real host. ENG is granted; OTH is not, and its
 * titles say "secret", so no answer may hold that word. The grant's own rules
 * are proved in access-grant.test.ts.
 */

type Host = Awaited<ReturnType<typeof openHost>>;

let root: string;
let host: Host;
let server: ReturnType<typeof Bun.serve>;
/** The Engine a paired device reaches through `/trpc`. */
let device: RemoteEngine;
let deviceToken: string;
let writer: string;
let reader: string;

const endpoint = () => new URL('/mcp', server.url);

const mint = async (
  name: string,
  access: 'read' | 'write',
  more: { expiresAt?: string } = {},
): Promise<string> =>
  (await host.accessGrants.create({ access, name, projects: ['ENG'], ...more })).token;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'mimir-host-mcp-'));
  await writeMigratedSqliteFile(join(root, SQLITE_FILE));
  host = await openHost(await readHostConfig({ MIMIR_DATA_DIR: root }), WINDOW_VERSION);
  server = Bun.serve({
    fetch: guardEveryRoute(host.handleMcp, Promise.resolve(hostGuard(undefined))),
    hostname: '127.0.0.1',
    port: 0,
  });
  for (const [key, prefix] of [
    ['ENG', ''],
    ['OTH', 'secret '],
  ] as const) {
    await host.engine.create({ key, name: `${prefix}board`, type: 'project' });
    await host.engine.create({ parent: key, title: `${prefix}plan`, type: 'initiative' });
    for (const title of ['Remote work', 'Started already', 'Left alone']) {
      const { id } = await host.engine.create({
        description: `${prefix}How to do it`,
        parent: `${key}-1`,
        title: `${prefix}${title}`,
        type: 'task',
      });
      await host.engine.groom({ ids: [id], state: 'groomed' });
    }
  }
  await host.engine.start({ id: 'ENG-3' });
  deviceToken = await pairTestDevice(host.tokens, 'laptop');
  device = new RemoteEngine({
    fetch: async (input, init) => {
      const response = await host.handleTrpc(new Request(input, init));
      return { json: () => response.json(), ok: response.ok };
    },
    headers: { authorization: `Bearer ${deviceToken}` },
    url: 'http://host.test/trpc',
    version: WINDOW_VERSION,
  });
  writer = await mint('builder', 'write');
  reader = await mint('judge', 'read');
});

afterAll(async () => {
  await server.stop(true);
  await host.close();
  await rm(root, { force: true, recursive: true });
});

/** An MCP client with nothing but the URL and a token. */
async function connect(token: string) {
  const client = new Client({ name: 'remote-agent', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(endpoint(), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    }),
  );
  return client;
}

const answerSchema = z.object({
  content: z.tuple([z.object({ text: z.string(), type: z.literal('text') })]),
  isError: z.boolean().optional(),
  structuredContent: z.record(z.string(), z.unknown()),
});

/** Call a tool: what a client that reads structured content gets, and one that reads only text. */
async function call(client: Client, name: string, input: Record<string, unknown> = {}) {
  const answer = answerSchema.parse(await client.callTool({ arguments: input, name }));
  return {
    isError: answer.isError === true,
    structured: answer.structuredContent,
    text: answer.content[0].text,
  };
}

const failureSchema = z.object({
  failure: z.strictObject({
    code: z.string(),
    hints: z.array(z.string()),
    message: z.string(),
  }),
});

/** Call a tool that must be refused, and return the failure it carries. */
async function refusal(client: Client, name: string, input: Record<string, unknown>) {
  const answer = await call(client, name, input);
  expect(answer.isError, answer.text).toBe(true);
  const { failure } = failureSchema.parse(answer.structured);
  // The text says the same, for a client that reads no structured content.
  expect(answer.text).toBe([failure.message, ...failure.hints].join('\n'));
  return failure;
}

const toolNames = async (client: Client) =>
  (await client.listTools()).tools.map(({ name }) => name);

test('an agent with only a URL and a token orients, starts a task, and carries on after a refusal', async () => {
  const client = await connect(writer);
  const instructions = client.getInstructions() ?? '';
  for (const tool of ['projects', 'overview', 'next', 'get', 'start']) {
    expect(instructions).toContain(tool);
  }
  expect(await toolNames(client)).toEqual([
    'projects',
    'overview',
    'next',
    'get',
    'start',
    'annotate',
  ]);

  const projects = await call(client, 'projects');
  expect(projects.structured).toMatchObject({ projects: [{ id: 'ENG' }] });
  expect(projects.text).not.toContain('secret');

  const overview = await call(client, 'overview', { project: 'ENG' });
  expect(overview.isError).toBe(false);
  expect(overview.text).toContain('ENG-2');

  const next = await call(client, 'next', { project: 'ENG' });
  expect(next.structured).toMatchObject({ items: [{ id: 'ENG-2' }, { id: 'ENG-4' }] });

  const task = await call(client, 'get', { id: 'ENG-2' });
  expect(task.structured).toMatchObject({ description: 'How to do it', lifecycle: 'todo' });

  const started = await call(client, 'start', { harness: 'codex', id: 'ENG-2', session: 's-1' });
  expect(started.structured).toMatchObject({
    harness: 'codex',
    id: 'ENG-2',
    lifecycle: 'in_progress',
    session: 's-1',
  });
  expect((await call(client, 'annotate', { content: 'Under way', id: 'ENG-2' })).isError).toBe(
    false,
  );
  const { annotations, history } = await host.engine.getNode({
    facets: ['annotations', 'history'],
    id: 'ENG-2',
  });
  expect(annotations).toMatchObject([{ content: 'Under way' }]);
  expect(history?.at(-1)).toMatchObject({ caller: 'grant:builder', to: 'in_progress' });

  expect((await refusal(client, 'start', { id: 'ENG-2' })).message).toContain('in_progress');

  expect((await call(client, 'next', { project: 'ENG' })).structured).toMatchObject({
    items: [{ id: 'ENG-4' }],
  });
  await client.close();
});

/** Send one JSON-RPC message, as a client that speaks HTTP and nothing more. */
const send = (body: unknown, headers: Record<string, string>, method = 'POST') =>
  fetch(endpoint(), {
    headers: {
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
      ...headers,
    },
    method,
    ...(method === 'POST' ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  });

const rpc = (method: string, params: Record<string, unknown> = {}) => ({
  id: 1,
  jsonrpc: '2.0',
  method,
  params,
});
/** A POST handed straight to a handler. */
const posted = (body: unknown) =>
  new Request('http://host.test/mcp', {
    body: JSON.stringify(body),
    headers: {
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
    },
    method: 'POST',
  });
const startCall = rpc('tools/call', { arguments: { id: 'ENG-4' }, name: 'start' });
/** A note of this many characters, as a call's body. */
const note = (length: number) =>
  JSON.stringify(
    rpc('tools/call', {
      arguments: { content: 'x'.repeat(length), id: 'ENG-1' },
      name: 'annotate',
    }),
  );
const broken = () => Promise.reject(new Error('disk /data is gone'));
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

/** Everything about an answer that a caller could tell two refusals apart by. */
const seen = async (response: Response) => ({
  body: await response.text(),
  challenge: response.headers.get('www-authenticate'),
  status: response.status,
  type: response.headers.get('content-type'),
});

describe('a request without a live grant', () => {
  test('gets one 401 whatever its credential, message, or method', async () => {
    const revoked = await mint('revoked', 'write');
    await host.accessGrants.revoke('revoked');
    const expiring = await mint('expiring', 'write', {
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    const credentials: Record<string, string>[] = [
      {},
      { authorization: writer },
      { authorization: `Basic ${writer}` },
      bearer('wrong'),
      bearer(deviceToken),
      bearer(revoked),
      bearer(expiring),
      // A session id is no credential.
      { 'mcp-session-id': writer },
    ];
    const initialize = rpc('initialize', {
      capabilities: {},
      clientInfo: { name: 'stranger', version: '1.0.0' },
      protocolVersion: '2025-06-18',
    });
    const answers = [];
    try {
      setSystemTime(new Date(Date.now() + 60_000));
      for (const headers of credentials) {
        for (const message of [initialize, rpc('tools/list'), startCall, 'not json']) {
          answers.push(await seen(await send(message, headers)));
        }
        answers.push(await seen(await send(null, headers, 'GET')));
        answers.push(await seen(await send(null, headers, 'DELETE')));
      }
    } finally {
      setSystemTime();
    }
    expect(new Set(answers.map((answer) => JSON.stringify(answer))).size).toBe(1);
    expect(answers[0]).toMatchObject({ challenge: 'Bearer', status: 401 });
    expect(JSON.parse(answers[0]?.body ?? '')).toMatchObject({ error: { code: 'unauthorized' } });
    expect((await host.engine.getNode({ id: 'ENG-4' })).lifecycle).toBe('todo');
  });

  test('is refused before its body is read', async () => {
    const request = posted(startCall);
    expect((await host.handleMcp(request)).status).toBe(401);
    expect(request.bodyUsed).toBe(false);
  });

  test('is refused at the next request after the grant is revoked', async () => {
    const client = await connect(await mint('session', 'write'));
    expect((await call(client, 'projects')).isError).toBe(false);
    await host.accessGrants.revoke('session');
    for (const request of [
      () => client.listTools(),
      () => client.callTool({ arguments: {}, name: 'projects' }),
    ]) {
      const refused: unknown = await request().catch((error: unknown) => error);
      expect(refused).toMatchObject({ code: 401 });
    }
    await client.close();
  });

  test('gets the 401 even when the grant is revoked while its call runs', async () => {
    const handler = createMcpHandler({
      authorize: async () => ({
        access: 'write',
        // Only the method the call reaches matters here.
        engine: {
          start: () => Promise.reject(new UnauthorizedError()),
        } as unknown as EngineMethods,
      }),
      log: () => undefined,
      version: WINDOW_VERSION,
    });
    const response = await handler(posted(startCall));
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toBe('Bearer');
  });
});

describe('the tools', () => {
  test('a read grant lists the four reads, and its writes are refused and change nothing', async () => {
    const client = await connect(reader);
    expect(await toolNames(client)).toEqual(['projects', 'overview', 'next', 'get']);
    const before = await host.engine.getNode({ facets: ['annotations', 'history'], id: 'ENG-4' });
    for (const [name, input] of [
      ['start', { id: 'ENG-4' }],
      ['annotate', { content: 'Not allowed', id: 'ENG-4' }],
    ] as const) {
      expect(await refusal(client, name, input)).toEqual({
        code: 'validation',
        hints: ['ask the operator for a grant with write access'],
        message: 'this access grant is read-only; nothing was written',
      });
    }
    expect(await host.engine.getNode({ facets: ['annotations', 'history'], id: 'ENG-4' })).toEqual(
      before,
    );
    await client.close();
  });

  test('each says whether it writes', async () => {
    const client = await connect(writer);
    const { tools } = await client.listTools();
    expect(tools.filter((tool) => tool.annotations?.readOnlyHint !== true).map(({ name }) => name))
      // The two that change the board.
      .toEqual(['start', 'annotate']);
    await client.close();
  });

  test('are the only names that answer: no other Engine method, and nothing of the console', async () => {
    const client = await connect(writer);
    for (const name of ['archive', 'create', 'getNode', 'console.review', 'constructor']) {
      const refused: unknown = await client
        .callTool({ arguments: { id: 'ENG', project: 'ENG' }, name })
        .catch((error: unknown) => error);
      expect(String(refused)).toContain(`there is no tool named ${name}`);
    }
    await client.close();
  });
});

describe('an answer', () => {
  test('is the Engine answer a paired client gets, in structured content and in text', async () => {
    const client = await connect(reader);
    const { structured, text } = await call(client, 'get', { id: 'ENG-3' });
    const paired = await device.getNode({ id: 'ENG-3' });
    expect(text).toBe(JSON.stringify(paired));
    expect(JSON.parse(text)).toEqual(structured);
    await client.close();
  });

  test.each([
    ['start', { id: 'ENG-3' }, () => device.start({ id: 'ENG-3' })],
    ['get', { id: 'ENG-99' }, () => device.getNode({ id: 'ENG-99' })],
    ['get', { id: 'ENG-03' }, () => device.getNode({ id: 'ENG-03' })],
    // An argument the Engine does not take is refused, not dropped.
    ['get', { extra: 1, id: 'ENG-3' }, () => device.getNode({ extra: 1, id: 'ENG-3' } as never)],
    ['next', {}, () => device.next({} as never)],
  ])('%s %j is refused as /trpc refuses it', async (name, input, paired) => {
    const client = await connect(writer);
    const { code, hint, message } = await errorOf(paired());
    expect(await refusal(client, name, input)).toEqual({
      code,
      hints: hint === undefined ? [] : [hint],
      message,
    });
    await client.close();
  });

  test('for a record or project outside the grant is the answer for a missing one', async () => {
    const client = await connect(writer);
    for (const [name, field, foreign, missing] of [
      ['get', 'id', 'OTH-2', 'OTH-99'],
      ['start', 'id', 'OTH-2', 'OTH-99'],
      ['get', 'id', 'OTH', 'NONE'],
      ['overview', 'project', 'OTH', 'NONE'],
      ['next', 'project', 'OTH', 'NONE'],
    ] as const) {
      const outside = await refusal(client, name, { [field]: foreign });
      const absent = await refusal(client, name, { [field]: missing });
      expect(JSON.parse(JSON.stringify(outside).replaceAll(foreign, missing))).toEqual(absent);
    }
    await client.close();
  });

  test('for a fault inside the host says nothing of its cause, which the log keeps', async () => {
    const lines: string[] = [];
    const options = { log: (line: string) => void lines.push(line), version: WINDOW_VERSION };

    const running = await createMcpHandler({
      ...options,
      authorize: async () => ({
        access: 'write',
        engine: { start: broken } as unknown as EngineMethods,
      }),
    })(posted(startCall));
    expect(running.status).toBe(200);
    expect(await running.json()).toMatchObject({
      result: {
        isError: true,
        structuredContent: {
          failure: { code: 'internal', message: 'the request did not complete' },
        },
      },
    });

    const admitting = await createMcpHandler({ ...options, authorize: broken })(posted(startCall));
    expect(admitting.status).toBe(500);
    expect(await admitting.text()).not.toContain('disk');

    expect(lines).toHaveLength(2);
    expect(lines.every((line) => line.includes('disk /data is gone'))).toBe(true);
  });
});

describe('a granted request', () => {
  test('is refused when its body is over the limit, with or without a declared length', async () => {
    const over = note(MCP_BODY_BYTES);
    expect((await send(over, bearer(writer))).status).toBe(413);
    const streamed = await fetch(endpoint(), {
      body: new Blob([over]).stream(),
      headers: {
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
        ...bearer(writer),
      },
      method: 'POST',
    });
    expect(streamed.status).toBe(413);
    const { annotations } = await host.engine.getNode({ facets: ['annotations'], id: 'ENG-1' });
    expect(annotations).toEqual([]);
    expect((await send(note(MCP_BODY_BYTES - 1000), bearer(writer))).status).toBe(200);
  });

  test('is served by POST alone, with no session to open or close', async () => {
    for (const method of ['GET', 'DELETE']) {
      const response = await send(null, bearer(writer), method);
      expect(response.status).toBe(405);
      expect(response.headers.get('allow')).toBe('POST');
    }
    const listed = await send(rpc('tools/list'), {
      ...bearer(reader),
      'mcp-session-id': 'a-session-of-the-writer',
    });
    expect(listed.headers.get('mcp-session-id')).toBeNull();
    expect(listed.headers.get('cache-control')).toBe('no-store');
    expect((await listed.json()).result.tools).toHaveLength(4);
  });
  test('is answered even when it carries its own cancellation', async () => {
    const response = await send(
      [
        rpc('tools/call', { arguments: {}, name: 'projects' }),
        { jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } },
      ],
      bearer(reader),
    );
    expect(await response.json()).toMatchObject({ id: 1, result: { structuredContent: {} } });
  });
});
