import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { LocalEngine, writeCredentials } from '@mimir/core';
import type { GitPort } from '@mimir/core';
import { createTestStore, pairTestDevice } from '@mimir/core/testing';
import type { TestStore } from '@mimir/core/testing';
import { createEngineHandler } from '@mimir/wire/server';

import { createApp, workStateSource } from './app';
import { boundClone, writableClone } from './testing/fixture';
import { mcpSession } from './testing/mcp';
import type { McpSession } from './testing/mcp';
import { runArgv } from './testing/run';
import { closedWork } from './testing/work';
import { VERSION } from './version';

/*
 * What `mimir mcp` does with the host's answers, and in place of one. The host
 * here answers `/trpc` as a real one does and `/device/mcp` as each case says; what the
 * tools do is proved at the host, and through a real one in the sandbox lane.
 */

type HostRequest = Pick<Request, 'json' | 'signal'>;
type McpAnswer = (request: HostRequest) => Response | Promise<Response>;

let store: TestStore;
let token: string;
let dir: string;
let files: { configFile: string; credentialsFile: string; oldStoreFile: string };
let sessions: McpSession[] = [];
let servers: { stop: (now: boolean) => Promise<void> }[] = [];

beforeAll(async () => {
  store = await createTestStore();
  token = await pairTestDevice(store.tokens, 'laptop');
  const engine = new LocalEngine(store.store);
  for (const key of ['ONE', 'TWO', 'SOLE']) {
    const remote = key === 'SOLE' ? 'git@example.com:sole.git' : 'git@example.com:shared.git';
    await engine.create({ key, name: key, remote, type: 'project' });
  }
});

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mimir-bridge-'));
  files = {
    configFile: join(dir, 'config.toml'),
    credentialsFile: join(dir, 'credentials.toml'),
    oldStoreFile: join(dir, 'store.sqlite'),
  };
});

afterEach(async () => {
  // Whatever happened in a case, the token was never printed.
  const printed = sessions.map((session) => session.printed()).join('');
  await Promise.all(sessions.map((session) => session.close()));
  await Promise.all(servers.map((server) => server.stop(true)));
  sessions = [];
  servers = [];
  rmSync(dir, { force: true, recursive: true });
  expect(printed).not.toContain(token);
});

afterAll(() => store.close());

/** Pair the install with the host at `origin`. */
function pairWith(origin: string, held = token) {
  writeCredentials(
    { device: 'laptop', issuedAt: '2026-12-01T12:00:00.000Z', origin, token: held },
    files.credentialsFile,
  );
  writeFileSync(files.configFile, `[host]\nurl = "${origin}"\n`);
}

/** A host's plain answers: its instructions, one tool, and a word for every call. */
const healthy: McpAnswer = async (request) => {
  const { id, method } = (await request.json()) as { id: number; method: string };
  const answers: Record<string, object> = {
    initialize: {
      capabilities: { tools: {} },
      instructions: 'Host words.',
      protocolVersion: '2025-06-18',
      serverInfo: { name: 'mimir', version: VERSION },
    },
    'tools/call': { content: [{ text: 'done', type: 'text' }] },
    'tools/list': { tools: [{ description: 'Lists.', name: 'projects' }] },
  };
  const found = answers[method];
  return found === undefined
    ? Response.json({ error: { code: -32_601, message: 'Method not found' }, id, jsonrpc: '2.0' })
    : Response.json({ id, jsonrpc: '2.0', result: found });
};

/** The refusal a host gives at `/device/mcp` for a token it does not hold. */
const unauthorized: McpAnswer = () =>
  Response.json({ error: { code: 'unauthorized' } }, { status: 401 });

/** A host on loopback, and the requests its `/device/mcp` received. */
function hostWith(mcp: McpAnswer) {
  const received: { body: unknown; headers: Request['headers']; port: number | undefined }[] = [];
  const trpc = createEngineHandler(() => new LocalEngine(store.store), {
    verifyToken: store.tokens.verify,
    version: VERSION,
  });
  const server = Bun.serve({
    fetch: async (request, self) => {
      if (new URL(request.url).pathname !== '/device/mcp') {
        return trpc(request);
      }
      const body: unknown = await request.json();
      received.push({ body, headers: request.headers, port: self.requestIP(request)?.port });
      return mcp({ json: () => Promise.resolve(body), signal: request.signal });
    },
    hostname: '127.0.0.1',
    port: 0,
  });
  servers.push(server);
  return { origin: server.url.origin, received };
}

/** `mimir mcp` started in a clone. */
function start(git: GitPort = boundClone('ONE'), argv?: string[]): McpSession {
  const app = createApp({ git, machine: { cwd: dir }, work: workStateSource(files) });
  const session = mcpSession(app, argv);
  sessions.push(session);
  return session;
}

/** What an agent is told at each step it can take while `problem` holds. */
async function everyAnswer(session: McpSession) {
  const instructions = await session.initialize();
  const tools = await session.tools();
  const called = await session.call('task_status', { action: 'start', id: 'ONE-1' });
  expect(called.isError).toBe(true);
  // A client that asks whether the server is alive must not drop it for the host's sake.
  expect(await session.request('ping')).toMatchObject({ result: {} });
  expect(tools.map(({ name }) => name)).toEqual(['help']);
  return { called, texts: [instructions, tools[0]?.description ?? '', called.text] };
}

describe('a host that answers', () => {
  test('gets each request as the client sent it, with the device token, and its answer goes back', async () => {
    const { origin, received } = hostWith(healthy);
    pairWith(origin);
    const session = start();
    await session.initialize();
    expect(await session.tools()).toEqual([{ description: 'Lists.', name: 'projects' }]);
    const call = { arguments: { note: 'line\u2028one' }, name: 'projects' };
    expect(await session.request('tools/call', call)).toMatchObject({
      result: { content: [{ text: 'done' }] },
    });
    expect(received.map(({ headers }) => headers.get('authorization'))).toEqual(
      Array.from({ length: 3 }, () => `Bearer ${token}`),
    );
    expect(received.at(-1)?.body).toEqual({
      id: 3,
      jsonrpc: '2.0',
      method: 'tools/call',
      params: call,
    });
  });

  test('gets each call on a new connection, so none is lost on one that has gone dead', async () => {
    const { origin, received } = hostWith(healthy);
    pairWith(origin);
    const session = start();
    await session.call('projects');
    await session.call('projects');
    expect(new Set(received.map(({ port }) => port)).size).toBe(2);
  });

  test('refuses a method in its own words, so a client can fall back to an older protocol', async () => {
    pairWith(hostWith(healthy).origin);
    expect(await start().request('server/discover')).toMatchObject({
      error: { code: -32_601, message: 'Method not found' },
    });
  });

  test('is the one the install is paired with now, in a session that outlives a pairing', async () => {
    const [first, second] = [hostWith(healthy), hostWith(healthy)];
    pairWith(first.origin);
    const session = start();
    await session.call('projects');
    pairWith(second.origin);
    await session.call('projects');
    expect([first.received.length, second.received.length]).toEqual([1, 1]);
  });
});

describe('the binding', () => {
  test('plugin initialization leaves a clone with a matching remote unbound', async () => {
    pairWith(hostWith(healthy).origin);
    const git = writableClone(undefined, 'git@example.com:sole.git');
    const config = await Bun.file(
      new URL('../../../plugins/mimir/mcp_config.json', import.meta.url),
    ).json();
    expect(config.mcpServers.mimir.command).toBe('mimir');
    const session = start(git, config.mcpServers.mimir.args);
    const instructions = await session.initialize();
    expect(await git.readConfig('mimir.project')).toBeUndefined();
    expect(instructions).not.toContain('SOLE');
    expect((await session.tools()).map((tool) => tool.name)).toEqual(['projects']);
  });

  test.each([
    ['bound', boundClone('ONE'), 'is bound to the project ONE: '],
    ['unbound', boundClone(undefined), 'is bound to no project: '],
    [
      'matched by its remote',
      writableClone(undefined, 'git@example.com:sole.git'),
      'is bound to the project SOLE: ',
    ],
    [
      'matched by its remote twice',
      writableClone(undefined, 'git@example.com:shared.git'),
      'is bound to no project, and its Git remote matches ONE, TWO: ',
    ],
  ])('of a clone that is %s follows the host’s instructions', async (_state, git, words) => {
    pairWith(hostWith(healthy).origin);
    const instructions = await start(git).initialize();
    expect(instructions).toStartWith('Host words. The directory this session started in ');
    expect(instructions).toContain(words);
  });
});

describe('a host that cannot serve the session', () => {
  test('an unpaired install is told to pair, and the same session works once it has', async () => {
    const session = start();
    const { texts } = await everyAnswer(session);
    for (const text of texts) {
      expect(text).toContain('not paired with a host');
      expect(text).toContain('mimir pair <url>');
    }

    pairWith(hostWith(healthy).origin);
    expect(await session.call('help')).toMatchObject({ isError: false, text: 'done' });
    // The client is told to ask for the tools it could not be given before, once.
    await session.call('help');
    expect(session.written.filter(({ method }) => method !== undefined)).toEqual([
      { jsonrpc: '2.0', method: 'notifications/tools/list_changed' },
    ] as never);
    expect((await session.tools()).map(({ name }) => name)).toEqual(['projects']);
  });

  test('one that is down is named, and nothing is said to be uncertain', async () => {
    const { origin } = hostWith(healthy);
    await servers.pop()?.stop(true);
    pairWith(origin);
    const { called, texts } = await everyAnswer(start());
    for (const text of texts) {
      expect(text).toContain(`cannot reach the host at ${origin}`);
      expect(text).toContain('check that the host is running');
    }
    expect(called.text).not.toContain('may have been carried out');
    expect(called.structured).toMatchObject({
      failure: { code: 'invariant', message: expect.stringContaining('cannot reach') },
    });
  });

  test('one that revoked the pairing is told apart, with the command that pairs again', async () => {
    const { origin } = hostWith(unauthorized);
    pairWith(origin, 'revoked-token');
    const { texts } = await everyAnswer(start());
    for (const text of texts) {
      expect(text).toContain("refused this device's token");
      expect(text).toContain(`mimir pair ${origin}`);
      expect(text).not.toContain('revoked-token');
    }
  });

  test.each([
    // What a 0.34.0 host answers there: Start's refusal of a request for no page.
    [
      'an error that is not MCP',
      () => Response.json({ error: 'Only HTML requests are supported here' }, { status: 406 }),
    ],
    ['the console’s page', () => new Response('<!doctype html>')],
    ['no such path', () => new Response('<!doctype html>', { status: 404 })],
  ])('one without the path, which answers %s, is to be updated first', async (_answer, mcp) => {
    pairWith(hostWith(mcp).origin);
    for (const text of (await everyAnswer(start())).texts) {
      expect(text).toContain('update the host first');
    }
  });

  test('one that redirects gets the token nowhere else', async () => {
    const elsewhere = hostWith(healthy);
    const { origin } = hostWith(() => Response.redirect(`${elsewhere.origin}/device/mcp`, 307));
    pairWith(origin);
    const { text } = await start().call('projects');
    expect(text).toContain(`mimir pair ${elsewhere.origin}`);
    expect(elsewhere.received).toEqual([]);
  });

  test('one that finds a call too large says nothing was written', async () => {
    const { origin } = hostWith(() =>
      Response.json({ error: { code: -32_000, message: 'big' }, id: null }, { status: 413 }),
    );
    pairWith(origin);
    expect((await start().call('artifact')).text).toContain('nothing was written');
  });
});

/** A host that answers its first request, then reads each later one and hangs up. */
async function droppingHost() {
  const bodies: string[] = [];
  const server = createServer((socket) => {
    socket.on('error', () => undefined);
    socket.on('data', (chunk) => {
      bodies.push(chunk.toString('utf8'));
      if (bodies.length === 1) {
        const body = JSON.stringify({ id: 1, jsonrpc: '2.0', result: { content: [] } });
        socket.write(
          `HTTP/1.1 200 OK\r\ncontent-length: ${String(body.length)}\r\nconnection: keep-alive\r\n\r\n${body}`,
        );
      } else {
        socket.destroy();
      }
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  servers.push({
    stop: async () => {
      server.close();
      await once(server, 'close');
    },
  });
  return { bodies, origin: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}` };
}

describe('a call whose answer was lost', () => {
  test('is sent once, and the agent is told to look before it repeats a write', async () => {
    const { bodies, origin } = await droppingHost();
    pairWith(origin);
    const session = start();
    await session.call('projects');
    const lost = await session.call('note', { action: 'annotate', content: 'once', id: 'ONE-1' });
    expect(lost.isError).toBe(true);
    expect(lost.text).toContain('the call may have been carried out');
    expect(bodies.filter((body) => body.includes('annotate'))).toHaveLength(1);
  });

  test.each([500, 502])(
    'is as uncertain when the host answers %i, and is sent once',
    async (status) => {
      const { origin, received } = hostWith(() => new Response('<html>', { status }));
      pairWith(origin);
      const lost = await start().call('note', { action: 'annotate', content: 'x', id: 'ONE-1' });
      expect(lost.text).toContain('the call may have been carried out');
      expect(received).toHaveLength(1);
    },
  );
});

describe('the client’s side', () => {
  test('a cancelled call is dropped at the host and gets no answer', async () => {
    const reached = Promise.withResolvers<HostRequest>();
    const { origin } = hostWith((request) => {
      reached.resolve(request);
      const { promise, resolve } = Promise.withResolvers<Response>();
      request.signal.addEventListener('abort', () => resolve(new Response()));
      return promise;
    });
    pairWith(origin);
    const session = start();
    const { id } = session.start('tools/call', { arguments: {}, name: 'projects' });
    const { signal } = await reached.promise;
    const dropped = Promise.withResolvers<void>();
    signal.addEventListener('abort', () => dropped.resolve());
    session.send(
      JSON.stringify({
        jsonrpc: '2.0',
        method: 'notifications/cancelled',
        params: { requestId: id },
      }),
    );
    await dropped.promise;
    await session.request('ping');
    expect(session.written.map((reply) => reply.id)).not.toContain(id);
  });

  test('a line that is no message is refused, and the next one is served', async () => {
    const session = start();
    session.send('not json');
    session.send('[]');
    await session.request('ping');
    expect(session.written.map(({ error }) => error?.code)).toEqual([-32_700, -32_600, undefined]);
  });

  test('ending its input ends the server cleanly, after the calls under way are answered', async () => {
    pairWith(hostWith(healthy).origin);
    const session = start();
    const { answered } = session.start('tools/call', { arguments: {}, name: 'projects' });
    expect(await session.close()).toBe(0);
    expect(await answered).toMatchObject({ result: { content: [{ text: 'done' }] } });
  });
});

/** A CLI whose every ask for the board fails. */
const app = () => createApp({ git: boundClone(undefined), work: closedWork });

describe('the command', () => {
  // Loom's `mcp()` also offers `--http`, with no authentication.
  test.each([['0'], ['127.0.0.1:0'], ['0.0.0.0:0']])(
    'mcp --http %s is a usage error that serves nothing',
    async (address) => {
      const run = await runArgv(app(), ['mcp', '--http', address]);
      expect(run.exitCode).toBe(2);
      expect(run.stderr).toContain('mimir serves MCP over stdin and stdout only');
      expect(run.stdout).toBe('');
    },
  );

  test('mcp --help and mcp config still print, and serve nothing', async () => {
    expect((await runArgv(app(), ['mcp', '--help'])).stdout).toContain('install');
    expect(JSON.parse((await runArgv(app(), ['mcp', 'config'])).stdout)).toMatchObject({
      mcpServers: { mimir: { args: expect.arrayContaining(['mcp']) } },
    });
  });
});
