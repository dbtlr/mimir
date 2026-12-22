/// <reference types="bun" />

import { expect, test } from 'bun:test';
import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { MIN_CLIENT } from '@mimir/contract';
import { RemoteEngine } from '@mimir/wire/client';
import { z } from 'zod';

import { hostFaultAdapter, mimirErrorAdapter } from '../src/start';
import { runHostCli } from './host-cli';
import { createInstallation } from './loom-cli';

const clientVersion = MIN_CLIENT;

const hostRoot = fileURLToPath(new URL('..', import.meta.url));
const viteEntry = fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url));
const generatedRoutes = new URL('../src/routeTree.gen.ts', import.meta.url);
const scratch = fileURLToPath(new URL('../../../.scratch/', import.meta.url));

/** The id of a server function the console calls, from the module that declares it. */
async function serverFunctionId(base: string, file: string, name: string): Promise<string> {
  const source = await (await fetch(`${base}/src/api/fns/${file}.ts`)).text();
  // The development build's function id is its file and export name in base64url.
  const id = [...source.matchAll(/createClientRpc\("([^"]+)"\)/g)]
    .map((match) => match[1] ?? '')
    .find((candidate) => Buffer.from(candidate, 'base64url').toString().includes(`"${name}_`));
  if (id === undefined) {
    throw new Error(`${file}.ts names no server function ${name}`);
  }
  return id;
}

async function withDevHost(
  run: (host: {
    base: string;
    directory: string;
    /** How many requests the development server has logged that it dropped. */
    drops: () => number;
  }) => Promise<void>,
): Promise<void> {
  const routesBefore = await Bun.file(generatedRoutes).text();
  await mkdir(scratch, { recursive: true });
  const directory = await mkdtemp(join(scratch, 'mimir-dev-test-'));
  try {
    // Vite treats port 0 as its default. Reserve an OS-assigned port first.
    const reservation = Bun.serve({
      fetch: () => new Response(null, { status: 503 }),
      hostname: '127.0.0.1',
      port: 0,
    });
    const port = reservation.port;
    await reservation.stop(true);
    const base = `http://127.0.0.1:${String(port)}`;
    const child = Bun.spawn(
      ['bun', viteEntry, '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
      {
        cwd: hostRoot,
        env: {
          ...process.env,
          FORCE_COLOR: undefined,
          MIMIR_DATABASE_URL: undefined,
          MIMIR_DATABASE_URL_FILE: undefined,
          MIMIR_DATA_DIR: directory,
          MIMIR_HOSTS: '',
          MIMIR_URL: undefined,
          NODE_ENV: 'development',
          NO_COLOR: '1',
          VITEST: undefined,
        },
        stderr: 'pipe',
        stdin: 'ignore',
        stdout: 'pipe',
      },
    );
    let diagnostics = '';
    let drops = 0;
    const capture = async (stream: ReadableStream<Uint8Array>) => {
      const decoder = new TextDecoder();
      for await (const chunk of stream) {
        const text = decoder.decode(chunk, { stream: true });
        drops += text.split('socket hang up').length - 1;
        diagnostics = `${diagnostics}${text}`.slice(-16_000);
      }
    };
    const output = [capture(child.stdout), capture(child.stderr)];
    try {
      let readiness = 'no listener';
      let ready = false;
      for (let attempt = 0; attempt < 150; attempt++) {
        if (child.exitCode !== null) {
          throw new Error(`Vite exited before readiness (${child.exitCode}): ${diagnostics}`);
        }
        try {
          const health = await fetch(`${base}/health`, { signal: AbortSignal.timeout(1000) });
          readiness = `${health.status} ${health.headers.get('content-type') ?? 'no content type'}`;
          if (health.ok && health.headers.get('content-type')?.includes('application/json')) {
            expect(await health.json()).toMatchObject({ status: 'ok' });
            ready = true;
            break;
          }
        } catch {
          // The listener can open before Start has loaded the server route.
        }
        await Bun.sleep(100);
      }
      if (!ready) {
        throw new Error(`development host did not become ready (${readiness}): ${diagnostics}`);
      }
      await run({ base, directory, drops: () => drops });
    } finally {
      const deadline = setTimeout(() => child.kill('SIGKILL'), 5000);
      try {
        child.kill('SIGTERM');
        await child.exited;
        await Promise.all(output);
      } finally {
        clearTimeout(deadline);
      }
      expect(await Bun.file(generatedRoutes).text()).toBe(routesBefore);
    }
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
}

test('the development host serves and renders the kit with an isolated store', async () => {
  await withDevHost(async ({ base, directory }) => {
    const unauthorized = await fetch(`${base}/trpc/projects`, {
      headers: { 'x-mimir-version': clientVersion },
    });
    expect(unauthorized.status).toBe(401);
    expect(await unauthorized.json()).toMatchObject({
      error: { json: { data: { code: 'UNAUTHORIZED' }, message: 'unauthorized' } },
    });
    for (const path of ['/auth/pairing/requests', '/auth/pairing/poll']) {
      for (const method of ['GET', 'HEAD', 'PUT', 'DELETE', 'OPTIONS']) {
        const unsupported = await fetch(`${base}${path}`, { method });
        expect(unsupported.status, `${method} ${path}`).toBe(405);
        expect(unsupported.headers.get('allow'), `${method} ${path}`).toBe('POST');
        expect(unsupported.headers.get('cache-control'), `${method} ${path}`).toBe('no-store');
      }
    }
    // T3's OAuth callback is a GET host route: no client version, and every other method a 405.
    const callback = `${base}/auth/t3/callback?state=x&code=y`;
    const settled = await fetch(callback, { redirect: 'manual' });
    expect(settled.status).toBe(303);
    expect(settled.headers.get('location')).toBe('/settings/connections?t3=misconfigured');
    for (const method of ['HEAD', 'POST', 'PUT', 'DELETE', 'OPTIONS']) {
      const unsupported = await fetch(callback, { method, redirect: 'manual' });
      expect(unsupported.status, `${method} /auth/t3/callback`).toBe(405);
      expect(unsupported.headers.get('allow'), `${method} /auth/t3/callback`).toBe('GET');
    }
    // The host-minted code exchange is gone; unknown /auth paths answer a JSON 404, never the shell.
    for (const [path, method] of [
      ['/auth/pairing/redeem', 'POST'],
      ['/auth/pairing/redeem', 'GET'],
      ['/auth', 'GET'],
    ] as const) {
      const unknown = await fetch(`${base}${path}`, { method });
      expect(unknown.status, `${method} ${path}`).toBe(404);
      expect(unknown.headers.get('cache-control'), `${method} ${path}`).toBe('no-store');
      expect(await unknown.json(), `${method} ${path}`).toMatchObject({
        error: { code: 'not_found' },
      });
    }
    // The host has no sign-in to discover, so a probe for one gets a JSON 404, never the shell.
    for (const path of [
      '/.well-known/oauth-protected-resource',
      '/.well-known/oauth-protected-resource/mcp',
      '/.well-known/oauth-protected-resource/device/mcp',
      '/.well-known/oauth-authorization-server',
    ]) {
      for (const method of ['GET', 'POST']) {
        const probe = await fetch(`${base}${path}`, { method });
        expect(probe.status, `${method} ${path}`).toBe(404);
        expect(probe.headers.get('cache-control'), `${method} ${path}`).toBe('no-store');
        expect(await probe.json(), `${method} ${path}`).toMatchObject({
          error: { code: 'not_found' },
        });
      }
    }
    // Pairing is a host route: neither a client version nor an existing token is needed.
    const post = (path: string, body: unknown) =>
      fetch(`${base}/auth/pairing/${path}`, {
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json' },
        method: 'POST',
      });
    const filed = await post('requests', { device: 'development fixture' });
    expect(filed.status).toBe(200);
    expect(filed.headers.get('cache-control')).toBe('no-store');
    const request = z
      .object({ interval: z.number(), poll_secret: z.string(), user_code: z.string() })
      .parse(await filed.json());
    const pollOnce = async () => (await post('poll', { poll_secret: request.poll_secret })).json();
    expect(await pollOnce()).toEqual({ status: 'pending' });
    expect(
      JSON.parse(await runHostCli(['approve', request.user_code], { MIMIR_DATA_DIR: directory })),
    ).toEqual({ device: 'development fixture', rotates: false });
    const paired = z
      .object({ device: z.string(), status: z.literal('approved'), token: z.string() })
      .parse(await pollOnce());
    expect(paired.device).toBe('development fixture');
    expect(paired.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await pollOnce()).toEqual({ status: 'expired' });
    const remote = new RemoteEngine({
      headers: { authorization: `Bearer ${paired.token}` },
      url: `${base}/trpc`,
      version: clientVersion,
    });
    expect(await remote.projects({})).toEqual([]);
    expect(await Bun.file(join(directory, 'store.sqlite')).exists()).toBe(true);

    await remote.create({ key: 'TST', name: 'Start Engine fixture', type: 'project' });
    await remote.create({ parent: 'TST', title: 'Start Engine', type: 'initiative' });
    await remote.create({ parent: 'TST-1', title: 'Complete through Start', type: 'task' });
    const task = await remote.getNode({ id: 'TST-2' });
    expect(task).toMatchObject({ lifecycle: 'todo', title: 'Complete through Start' });
    expect(task.createdAt).toBeInstanceOf(Date);
    for (const path of ['/trpc/getNode', '/trpc/done']) {
      const crossOrigin = await fetch(`${base}${path}`, {
        headers: { origin: 'https://other.example' },
        method: 'POST',
      });
      expect(crossOrigin.status, path).toBe(403);
      expect(await crossOrigin.json()).toMatchObject({ error: { code: 'forbidden_origin' } });
    }
    expect((await remote.getNode({ id: 'TST-2' })).lifecycle).toBe('todo');
    const completed = await remote.done({ id: 'TST-2' });
    expect(completed.lifecycle).toBe('done');
    expect(completed.completedAt).toBeInstanceOf(Date);
    expect(await remote.getNode({ id: 'TST-2' })).toMatchObject({
      id: 'TST-2',
      lifecycle: 'done',
    });

    // The same call that answers at its own path reaches nothing under an MCP endpoint.
    for (const [path, headers, answer] of [
      [
        '/trpc/projects?input=%7B%22json%22%3A%7B%7D%7D',
        { authorization: `Bearer ${paired.token}`, 'x-mimir-version': clientVersion },
        'Start Engine fixture',
      ],
      [
        `/_serverFn/${await serverFunctionId(base, 'devices', 'pairedDevices')}`,
        { 'sec-fetch-site': 'same-origin', 'x-tsr-serverFn': 'true' },
        'development fixture',
      ],
    ] satisfies [string, Record<string, string>, string][]) {
      const direct = await fetch(`${base}${path}`, { headers });
      expect(await direct.text(), path).toContain(answer);
      for (const under of [`/mcp${path}`, `/device/mcp${path}`]) {
        for (const accept of ['*/*', 'application/json']) {
          const nested = await fetch(`${base}${under}`, { headers: { ...headers, accept } });
          expect(await nested.text(), under).not.toContain(answer);
        }
      }
    }

    const document = await fetch(`${base}/kit`);
    expect(document.status).toBe(200);
    expect(document.headers.get('content-type')).toContain('text/html');
    const html = await document.text();
    expect(html).toMatch(/<script[^>]*type="module"/);
    const entry = /<script[^>]*type="module"[^>]*src="([^"]+)"/.exec(html)?.[1];
    if (entry === undefined) {
      throw new Error('the development document has no module entry');
    }
    const module = await fetch(new URL(entry, base));
    expect(module.status).toBe(200);
    expect(module.headers.get('content-type')).toMatch(/(?:application|text)\/javascript/);
    const kit = await fetch(`${base}/src/routes/kit.tsx`);
    expect(kit.status).toBe(200);
    expect(kit.headers.get('content-type')).toMatch(/(?:application|text)\/javascript/);
    expect(await kit.text()).toContain('Meridian kit');
  });
}, 90_000);

/** How the console's client reads a refusal back. */
const startOptions = { serializationAdapters: [mimirErrorAdapter, hostFaultAdapter] };

/** What one client's calls resolve to: the id a create names, or the words of a refusal. */
type Steps = {
  create: () => Promise<string>;
  write: ((task: string) => Promise<unknown>)[];
  /** Start a finished task, which every client is refused. */
  refused: (task: string) => Promise<string>;
};

const TASK = { description: 'What to do.', priority: 'p1', title: 'Same work' } as const;
const RUN = { branch: 'feat/same', harness: 'codex', host: 'workstation', session: 's-1' } as const;
const NOTE = 'Only expired links reproduce it.';
const STOP = { on: 'others', reason: 'CI outage' } as const;
const FLAGS = Object.entries(RUN).flatMap(([name, value]) => [`--${name}`, value]);

test('the CLI, mimir mcp, and the console leave the same records and get the same refusal', async () => {
  await withDevHost(async ({ base, directory, drops }) => {
    const install = createInstallation('');
    try {
      const pairing = install.spawn(['pair', base, '--device', 'laptop']);
      const [, code = ''] = await pairing.stderrMatch(/\b([0-9A-Z]{4}-[0-9A-Z]{4})\b/);
      await runHostCli(['approve', code], { MIMIR_DATA_DIR: directory });
      expect((await pairing.completed()).exit).toBe(0);

      const cli = async (...args: string[]) => {
        const { exit, stderr, stdout } = await install.run(args);
        expect(exit, stderr).toBe(0);
        return stdout.trim();
      };
      await cli('create', 'project', 'Same', '--key', 'SAME', '-y');
      await cli('create', 'initiative', 'Plan', '--parent', 'SAME');

      const bridge = install.mcp();
      await bridge.initialize();
      const tool = async (name: string, input: Record<string, unknown>) => {
        const { isError, text } = await bridge.call(name, input);
        expect(isError, text).toBe(false);
        return text;
      };

      // The console's own client for its server functions, which reads its base when called.
      process.env.TSS_SERVER_FN_BASE = `${base}/_serverFn/`;
      const { createClientRpc } = await import('@tanstack/react-start/client-rpc');
      const answered = z.object({ error: z.unknown(), result: z.unknown() }).partial();
      const consoleCall = async (file: string, name: string, data: object) => {
        const call = createClientRpc(await serverFunctionId(base, file, name));
        const headers = { 'sec-fetch-site': 'same-origin' };
        // In a browser the client reads these options from the page; here, from Start's context.
        const context: unknown = Reflect.get(
          globalThis,
          Symbol.for('tanstack-start:start-storage-context'),
        );
        if (!(context instanceof AsyncLocalStorage)) {
          throw new Error('Start keeps its context somewhere else now');
        }
        const reply: unknown = await context.run({ startOptions }, () =>
          call({ data, headers, method: 'POST' }),
        );
        const { error, result } = answered.parse(reply);
        if (error !== undefined) {
          throw error;
        }
        return result;
      };

      const parent = 'SAME-1';
      const clients: Record<string, Steps> = {
        cli: {
          create: () =>
            cli(
              'create',
              'task',
              TASK.title,
              '--parent',
              parent,
              '-f',
              'ids',
              '--desc',
              TASK.description,
              '--priority',
              TASK.priority,
            ),
          refused: async (task) => (await install.run(['start', task])).stderr,
          write: [
            (task) => cli('start', task, ...FLAGS),
            (task) => cli('annotate', task, NOTE),
            (task) => cli('tag', task, 'same'),
            (task) => cli('block', task, STOP.reason, '--on', STOP.on),
            (task) => cli('unblock', task),
            (task) => cli('submit', task),
            (task) => cli('done', task),
          ],
        },
        console: {
          create: async () =>
            z
              .object({ id: z.string() })
              .parse(await consoleCall('shell', 'create', { ...TASK, parent, type: 'task' })).id,
          refused: async (id) => String(await consoleCall('nodes', 'start', { id }).catch(String)),
          write: [
            (id) => consoleCall('nodes', 'start', { ...RUN, id }),
            (id) => consoleCall('nodes', 'annotate', { content: NOTE, id }),
            (id) => consoleCall('nodes', 'tag', { ids: [id], tags: ['same'] }),
            (id) => consoleCall('nodes', 'block', { ...STOP, id }),
            (id) => consoleCall('nodes', 'unblock', { id }),
            (id) => consoleCall('nodes', 'submit', { id }),
            (id) => consoleCall('nodes', 'done', { id }),
          ],
        },
        mcp: {
          create: async () =>
            /created (\S+)/.exec(await tool('create', { ...TASK, parent, type: 'task' }))?.[1] ??
            '',
          refused: async (id) => (await bridge.call('task_status', { action: 'start', id })).text,
          write: [
            (id) => tool('task_status', { ...RUN, action: 'start', id }),
            (id) => tool('note', { action: 'annotate', content: NOTE, id }),
            (id) => tool('note', { action: 'tag', ids: [id], tags: ['same'] }),
            (id) => tool('task_status', { ...STOP, action: 'block', id }),
            (id) => tool('task_status', { action: 'unblock', id }),
            (id) => tool('task_status', { action: 'submit', id }),
            (id) => tool('task_status', { action: 'done', id }),
          ],
        },
      };

      const facets = ['annotations', 'description', 'history', 'tags'];
      const records: unknown[] = [];
      const callers: Record<string, unknown> = {};
      const work = async (name: string, { create, refused, write }: Steps) => {
        const id = await create();
        for (const step of write) {
          await step(id);
        }
        expect(await refused(id), name).toContain('done');
        return id;
      };
      // Vite's server hands each request to a worker process, and under load it can drop one.
      // When its log says so, the client starts over on a new task; any other failure stands.
      const undropped = async (name: string, steps: Steps, tries = 3): Promise<string> => {
        const before = drops();
        try {
          return await work(name, steps);
        } catch (error) {
          await Bun.sleep(250);
          if (tries === 1 || drops() === before) {
            throw error;
          }
          return undropped(name, steps, tries - 1);
        }
      };
      for (const [name, steps] of Object.entries(clients)) {
        const id = await undropped(name, steps);
        const record = JSON.parse(
          await cli('get', id, '-f', 'json', ...facets.flatMap((facet) => ['--col', facet])),
        ) as { history: { caller: string }[] };
        callers[name] = [...new Set(record.history.map(({ caller }) => caller))];
        records.push(withoutIdentity(record));
      }
      expect(callers).toEqual({
        cli: ['device:laptop'],
        console: ['console'],
        mcp: ['device:laptop'],
      });
      const [first, ...others] = records;
      expect(first).toMatchObject({ lifecycle: 'done', priority: 'p1', tags: [{ tag: 'same' }] });
      expect(others).toEqual([first, first]);

      // An open session learns that the operator unpaired its device, and how to go on.
      await consoleCall('devices', 'unpairDevice', { device: 'laptop' });
      const unpaired = await bridge.call('projects');
      expect(unpaired.isError).toBe(true);
      expect(unpaired.text).toContain(`mimir pair ${base}`);
      bridge.end();
    } finally {
      install.dispose();
    }
  });
  // 90 s: the case starts a development host and about thirty CLI processes from source.
}, 90_000);

/** A record without what tells one of three alike apart: its id, its times, and who wrote it. */
function withoutIdentity(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(withoutIdentity);
  }
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !/^(?:id|rank|caller|at|.*_at)$/.test(key))
      .map(([key, inner]) => [key, withoutIdentity(inner)]),
  );
}

test('the development host refuses an occupied MIMIR_PORT instead of choosing another port', async () => {
  const reservation = Bun.serve({
    fetch: () => new Response('reserved'),
    hostname: '127.0.0.1',
    port: 0,
  });
  const directory = await mkdtemp(join(tmpdir(), 'mimir-dev-port-'));
  const child = Bun.spawn(
    [process.execPath, fileURLToPath(new URL('dev.ts', import.meta.url)), '--host', '127.0.0.1'],
    {
      cwd: hostRoot,
      detached: true,
      env: {
        ...process.env,
        MIMIR_DATABASE_URL: undefined,
        MIMIR_DATABASE_URL_FILE: undefined,
        MIMIR_DATA_DIR: directory,
        MIMIR_PORT: String(reservation.port),
        VITEST: undefined,
      },
      stderr: 'pipe',
      stdin: 'ignore',
      stdout: 'pipe',
    },
  );
  let timedOut = false;
  const stop = () => {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
  };
  const timer = setTimeout(() => {
    timedOut = true;
    stop();
  }, 8000);
  try {
    const [exit, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    expect(timedOut, `${stdout}\n${stderr}`).toBe(false);
    expect(exit).not.toBe(0);
    expect(`${stdout}\n${stderr}`).toContain('already in use');
  } finally {
    clearTimeout(timer);
    stop();
    await child.exited;
    await reservation.stop(true);
    await rm(directory, { force: true, recursive: true });
  }
}, 15_000);

test('the development launcher exits when Postgres authority is missing', async () => {
  const child = Bun.spawn([process.execPath, fileURLToPath(new URL('dev.ts', import.meta.url))], {
    cwd: hostRoot,
    detached: true,
    env: {
      ...process.env,
      MIMIR_DATABASE_URL: 'postgres://live:secret@production.invalid/live',
      MIMIR_DATABASE_URL_FILE: undefined,
      MIMIR_SANDBOX_AUTHORITY: undefined,
      VITEST: undefined,
    },
    stderr: 'pipe',
    stdin: 'ignore',
    stdout: 'pipe',
  });
  const stop = () => {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
  };
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    stop();
  }, 5000);
  try {
    const [exit, stderr] = await Promise.all([
      child.exited,
      new Response(child.stderr).text(),
      new Response(child.stdout).text(),
    ]);
    expect(timedOut).toBe(false);
    expect(exit).not.toBe(0);
    expect(stderr).toContain('registered live installation');
  } finally {
    clearTimeout(timer);
    stop();
    await child.exited;
  }
}, 10_000);
