import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test';

import type { EngineMethods } from '@mimir/contract';
import { errorOf, pairTestDevice, WINDOW_VERSION } from '@mimir/core/testing';
import { RemoteEngine } from '@mimir/wire/client';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';

import { UnauthorizedError } from './access-grant';
import { createMcpHandler, MCP_BODY_BYTES } from './mcp';
import { call, openMcpHost, refusal } from './mcp-fixtures';
import { listTools } from './mcp-listing';
import { CATALOG } from './mcp-tools';

/*
 * An MCP client's whole path to the board: a URL and a bearer token, against a
 * real host. ENG is granted; OTH is not, and its titles say "secret", so no
 * grant's answer may hold that word. The grant's own rules
 * are proved in access-grant.test.ts, the catalog's in mcp-listing.test.ts, and
 * the life of a board in mcp-board.test.ts.
 */

type McpHost = Awaited<ReturnType<typeof openMcpHost>>;

let mcp: McpHost;
let host: McpHost['host'];
/** The Engine a paired device reaches through `/trpc`. */
let device: RemoteEngine;
let deviceToken: string;
let writer: string;
let reader: string;

const endpoint = () => mcp.endpoint;
const connect = (token: string) => mcp.connect(token);

const mint = async (
  name: string,
  access: 'read' | 'write',
  more: { expiresAt?: string } = {},
): Promise<string> =>
  (await host.accessGrants.create({ access, name, projects: ['ENG'], ...more })).token;

beforeAll(async () => {
  mcp = await openMcpHost();
  ({ host } = mcp);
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

afterAll(() => mcp.close());

const toolNames = async (client: Client) =>
  (await client.listTools()).tools.map(({ name }) => name);

test('an agent with only a URL and a token orients, starts a task, and carries on after a refusal', async () => {
  const client = await connect(writer);
  const instructions = client.getInstructions() ?? '';
  for (const tool of ['projects', 'overview', 'next', 'get', 'task_status', 'help']) {
    expect(instructions).toContain(tool);
  }

  const projects = await call(client, 'projects');
  expect(projects).toContain('ENG');
  expect(projects).not.toContain('secret');
  expect(await call(client, 'overview', { project: 'ENG' })).toContain('ENG-2');

  const next = await call(client, 'next', { limit: 1, project: 'ENG' });
  expect(next).toStartWith('2 tasks\n\nENG-2 ');
  expect(next).toEndWith('1 of 2 shown; raise limit for more');
  expect(await call(client, 'get', { id: 'ENG-2' })).toContain('How to do it');

  const started = await call(client, 'task_status', {
    action: 'start',
    harness: 'codex',
    id: 'ENG-2',
    session: 's-1',
  });
  expect(started).toStartWith('[ok] started ENG-2\nENG-2\n');
  expect(started).toMatch(/session +s-1/);
  await call(client, 'note', { action: 'annotate', content: 'Under way', id: 'ENG-2' });
  const { annotations, history } = await host.engine.getNode({
    facets: ['annotations', 'history'],
    id: 'ENG-2',
  });
  expect(annotations).toMatchObject([{ content: 'Under way' }]);
  expect(history?.at(-1)).toMatchObject({ caller: 'grant:builder', to: 'in_progress' });

  const again = await refusal(client, 'task_status', { action: 'start', id: 'ENG-2' });
  expect(again.message).toContain('in_progress');
  expect(await call(client, 'next', { project: 'ENG' })).toStartWith('1 task\n\nENG-4 ');
  await client.close();
});

/** Send one JSON-RPC message, as a client that speaks HTTP and nothing more. */
const send = (body: unknown, headers: Record<string, string>, method = 'POST', url = endpoint()) =>
  fetch(url, {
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
const startCall = rpc('tools/call', {
  arguments: { action: 'start', id: 'ENG-4' },
  name: 'task_status',
});
/** A note of this many characters, as a call's body. */
const note = (length: number) =>
  JSON.stringify(
    rpc('tools/call', {
      arguments: { action: 'annotate', content: 'x'.repeat(length), id: 'ENG-1' },
      name: 'note',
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

describe('a request without a live token', () => {
  test.each([
    ['/mcp', () => endpoint(), () => deviceToken],
    ['/device/mcp', () => mcp.deviceEndpoint, () => writer],
  ])('at %s gets one 401 whatever its credential, message, or method', async (path, url, other) => {
    const revoked = await mint(`revoked${path}`, 'write');
    await host.accessGrants.revoke(`revoked${path}`);
    const unpaired = await pairTestDevice(host.tokens, 'unpaired');
    await host.tokens.revoke('unpaired');
    const expiring = await mint(`expiring${path}`, 'write', {
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    const credentials: Record<string, string>[] = [
      {},
      { authorization: other() },
      { authorization: `Basic ${other()}` },
      bearer('wrong'),
      // A live token that the other endpoint admits.
      bearer(other()),
      bearer(unpaired),
      bearer(revoked),
      bearer(expiring),
      // A session id is no credential.
      { 'mcp-session-id': other() },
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
          answers.push(await seen(await send(message, headers, 'POST', url())));
        }
        answers.push(await seen(await send(null, headers, 'GET', url())));
        answers.push(await seen(await send(null, headers, 'DELETE', url())));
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
    await call(client, 'projects');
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
    const response = await handler(posted(startCall), 'grant');
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toBe('Bearer');
  });
});

describe('the tools', () => {
  test("a paired device lists agree alongside a manage grant's tools, and writes in its name", async () => {
    const client = await mcp.connect(deviceToken, mcp.deviceEndpoint);
    expect(await toolNames(client)).toEqual([
      ...listTools('manage').map(({ name }) => name),
      'agree',
    ]);
    expect(await call(client, 'help', { tool: 'agree' })).toContain('members');
    await call(client, 'task_status', { action: 'park', id: 'OTH-4', reason: 'Not yet' });
    const { history } = await host.engine.getNode({ facets: ['history'], id: 'OTH-4' });
    expect(history?.map(({ caller }) => caller)).toEqual(['device:laptop']);
    await client.close();
  });

  test('a paired client records the reply and every grant sees only its permitted reads', async () => {
    const paired = await mcp.connect(deviceToken, mcp.deviceEndpoint);
    const id = 'ENG-4';
    const read = { id, view: 'agreement' };
    const initial = await call(paired, 'get', read);
    expect(initial).toContain('approval missing');
    const version = /^version: (\S+)$/m.exec(initial)?.[1];
    const approval = {
      action: 'approve',
      authorize: [id],
      members: [{ id, version }],
      method: 'squash',
      reply: 'Yes, begin.',
      target: 'main',
      terms: 'Test the import.',
    };
    expect(await call(paired, 'agree', approval)).toContain('device:laptop');
    const detail = await device.agreement({ id });
    expect(detail.status).toMatchObject({
      authorized: true,
      merge_by: 'operator',
      state: 'current',
    });
    const manager = (await host.accessGrants.create({ access: 'manage', name: 'maintainer' }))
      .token;
    for (const token of [reader, writer, manager]) {
      const client = await connect(token);
      expect(await toolNames(client)).not.toContain('agree');
      expect((await refusal(client, 'help', { tool: 'agree' })).code).toBe('not_found');
      expect(await call(client, 'get', { ...read, history: true })).toContain('Yes, begin.');
      expect(await call(client, 'get', { id })).toContain('with view agreement');
      if (token !== manager) {
        expect((await refusal(client, 'get', { ...read, id: 'OTH-4' })).code).toBe('not_found');
      }
      const current = { members: [{ id, version: detail.version }], reply: 'Go ahead.' };
      for (const input of [
        { ...approval, ...current },
        { ...current, action: 'authorize', authorize: [id] },
        { ...current, action: 'delegate' },
        { ...current, action: 'revoke' },
      ]) {
        expect(await refusal(client, 'agree', input)).toMatchObject({
          code: 'validation',
          hints: [expect.stringContaining('paired device')],
        });
      }
      if (token !== reader) {
        expect(
          (
            await refusal(client, 'edit', {
              agreement_status: { ...detail.status, merge_by: 'agent' },
              id,
            })
          ).code,
        ).toBe('validation');
        await call(client, 'note', { action: 'annotate', content: 'Agent merges.', id });
      }
      await client.close();
    }
    expect((await device.agreement({ history: true, id })).history).toHaveLength(1);
    await paired.close();
  });

  test('a read grant lists only reads, and every write is refused and changes nothing', async () => {
    const client = await connect(reader);
    const reads = await toolNames(client);
    expect(reads).toEqual(listTools('read').map(({ name }) => name));
    const before = await host.engine.getNode({ facets: ['annotations', 'history'], id: 'ENG-4' });
    const writes = CATALOG.filter(({ name }) => !reads.includes(name));
    for (const { name, operations, selector } of writes) {
      for (const [action, { example }] of Object.entries(operations)) {
        const input = selector === undefined ? example : { [selector]: action, ...example };
        if (name === 'agree') {
          expect((await refusal(client, name, input)).hints).toEqual([
            expect.stringContaining('paired device'),
          ]);
          continue;
        }
        const managing = ['archive', 'project', 'unarchive'].includes(action) && name !== 'edit';
        expect(await refusal(client, name, input)).toEqual({
          code: 'validation',
          hints: [`ask the operator for a grant with ${managing ? 'manage' : 'write'} access`],
          message: 'this access grant is read-only; nothing was written',
        });
      }
    }
    expect(await host.engine.getNode({ facets: ['annotations', 'history'], id: 'ENG-4' })).toEqual(
      before,
    );
    await client.close();
  });

  test('are the only names that answer: no Engine method, and nothing of the console', async () => {
    const client = await connect(writer);
    for (const name of ['archive', 'start', 'getNode', 'console.review', 'constructor']) {
      const refused: unknown = await client
        .callTool({ arguments: { id: 'ENG', project: 'ENG' }, name })
        .catch((error: unknown) => error);
      expect(String(refused)).toContain(`there is no tool named ${name}`);
    }
    await client.close();
  });
});

describe('an answer', () => {
  test.each([
    ['task_status', { action: 'start', id: 'ENG-3' }, () => device.start({ id: 'ENG-3' })],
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
      ['task_status', 'id', 'OTH-2', 'OTH-99'],
      ['get', 'id', 'OTH', 'NONE'],
      ['overview', 'project', 'OTH', 'NONE'],
      ['next', 'project', 'OTH', 'NONE'],
    ] as const) {
      const action = name === 'task_status' ? { action: 'start' } : {};
      const outside = await refusal(client, name, { ...action, [field]: foreign });
      const absent = await refusal(client, name, { ...action, [field]: missing });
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
    })(posted(startCall), 'grant');
    expect(running.status).toBe(200);
    expect(await running.json()).toMatchObject({
      result: {
        isError: true,
        structuredContent: {
          failure: { code: 'internal', message: 'the request did not complete' },
        },
      },
    });

    const admitting = await createMcpHandler({ ...options, authorize: broken })(
      posted(startCall),
      'grant',
    );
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
    const byDevice = await send(over, bearer(deviceToken), 'POST', mcp.deviceEndpoint);
    expect(byDevice.status).toBe(413);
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
    for (const [token, url] of [
      [writer, endpoint()],
      [deviceToken, mcp.deviceEndpoint],
    ] as const) {
      for (const method of ['GET', 'DELETE']) {
        const response = await send(null, bearer(token), method, url);
        expect(response.status).toBe(405);
        expect(response.headers.get('allow')).toBe('POST');
      }
    }
    const listed = await send(rpc('tools/list'), {
      ...bearer(reader),
      'mcp-session-id': 'a-session-of-the-writer',
    });
    expect(listed.headers.get('mcp-session-id')).toBeNull();
    expect(listed.headers.get('cache-control')).toBe('no-store');
    expect((await listed.json()).result.tools).toHaveLength(8);
  });

  test('is answered even when it carries its own cancellation', async () => {
    const response = await send(
      [
        rpc('tools/call', { arguments: {}, name: 'projects' }),
        { jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } },
      ],
      bearer(reader),
    );
    expect(await response.json()).toMatchObject({ id: 1, result: { content: [{ type: 'text' }] } });
  });
});

test('paired MCP reads the local boundary and a later handback with no chosen method', async () => {
  const paired = await mcp.connect(deviceToken, mcp.deviceEndpoint);
  try {
    const id = 'OTH-3';
    const approve = async (plan: { local: true } | { target: string }, reply: string) => {
      const { version } = await device.agreement({ id });
      return call(paired, 'agree', {
        action: 'approve',
        members: [{ id, version }],
        reply,
        terms: reply,
        ...plan,
      });
    };
    expect(await approve({ local: true }, 'Attach a local report.')).toContain(
      'start not authorized · local only',
    );
    expect(await call(paired, 'get', { id })).toContain('local only');
    expect(await approve({ target: 'main' }, 'Prepare my PR.')).toContain('method: undecided');
    const history = await call(paired, 'get', { history: true, id, view: 'agreement' });
    expect(history).toContain('local only');
    expect(history).toContain('operator merges');
  } finally {
    await paired.close();
  }
});
