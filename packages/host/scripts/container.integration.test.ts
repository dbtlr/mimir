/// <reference types="bun" />

import { expect, test } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { VERSION } from '@mimir/cli/src/version';
import { MIN_CLIENT } from '@mimir/contract';
import { SCHEMA_VERSION } from '@mimir/core';
import type { StoreExport } from '@mimir/core';
import { withoutStamp } from '@mimir/core/testing';
import { RemoteEngine } from '@mimir/wire/client';
import { z } from 'zod';

import { MIGRATIONS } from '../../core/src/store-sql/migrations';
import { startBoardHost } from '../../sandbox/src/board-host';
import { POSTGRES_IMAGE } from '../../sandbox/src/workflow';
import {
  docker,
  FIRST_RUN_AFTER_BUILD,
  hostCli,
  ready,
  resolveHostImage,
  runContainerWithImage,
} from './docker';
import { createInstallation } from './loom-cli';
import type { Installation } from './loom-cli';
import { pairFixtureDevice } from './pairing-client';

// The images build without MIMIR_BUILD_VERSION, so the host reports the CLI's
// development version, and a source client sends the same.
const clientVersion = VERSION;

// A fresh store applies every migration in order, so the log of either dialect
// ends by naming the registry's last entry. Reading it keeps this list from
// needing an edit with each migration.
const appliedLatestMigration = `applied migration ${MIGRATIONS.at(-1)?.name ?? 'none'}`;

/**
 * Pair a fixture device: the client files the request over HTTP, and the operator
 * approves it with the image's own mimir-host, which must first list it as pending.
 */
const pair = (container: string, base: string, device: string) =>
  pairFixtureDevice(base, device, async (code) => {
    expect(JSON.parse(await hostCli(container, ['pending', '-f', 'json']))).toEqual([
      { created_at: expect.any(String), device, expires_at: expect.any(String) },
    ]);
    return hostCli(container, ['approve', code]);
  });

/** GET a JSON route of the running host. */
async function getJson(base: string, path: string): Promise<unknown> {
  const response = await fetch(`${base}${path}`, { signal: AbortSignal.timeout(5000) });
  expect(response.status, `GET ${path}`).toBe(200);
  expect(response.headers.get('content-type')).toContain('application/json');
  return response.json();
}

/** Require Docker's own probe result, since an HTTP listener alone is insufficient. */
async function healthy(container: string) {
  for (let attempt = 0; attempt < 80; attempt++) {
    const status = await docker([
      'inspect',
      '--format',
      '{{if .State.Health}}{{.State.Health.Status}}{{else}}missing{{end}}',
      container,
    ]);
    if (status !== 'starting') {
      expect(status, `Docker health for ${container}`).toBe('healthy');
      return;
    }
    await Bun.sleep(250);
  }
  throw new Error(`Docker health stayed starting: ${await docker(['logs', container])}`);
}

async function importBoard(container: string, board: string) {
  const snapshot = async () =>
    withoutStamp(JSON.parse(await hostCli(container, ['store', 'export', '-'])) as StoreExport);
  const apply = (input: string) => hostCli(container, ['store', 'import', '-', '--apply'], input);
  const empty = await snapshot();
  expect(empty.projects).toEqual([]);
  const preview = await hostCli(container, ['store', 'import', '-'], board);
  expect(JSON.parse(preview)).toMatchObject({ applied: false, mode: 'fresh' });
  expect(await snapshot()).toEqual(empty);

  const interrupted = board.trimEnd().slice(0, -1);
  expect(await apply(interrupted).catch(String)).toContain("isn't valid JSON");
  expect(await snapshot()).toEqual(empty);
  expect(JSON.parse(await apply(board))).toMatchObject({ applied: true, mode: 'fresh' });
  const expected = withoutStamp(JSON.parse(board) as StoreExport);
  expect(await snapshot()).toEqual(expected);
  const conflict = board.replace('Retain the source.', 'Different plan.');
  expect(conflict).not.toBe(board);
  expect(await apply(conflict).catch(String)).toContain('already holds an imported project: MIG');
  expect(await snapshot()).toEqual(expected);
}

async function cli(installation: Installation, ...args: string[]): Promise<string> {
  const result = await installation.run(args);
  expect(result.exit, result.stderr).toBe(0);
  return result.stdout.trim();
}

/**
 * Move a board onto the container's host. One installation writes the board on
 * a source host. Another, which holds an old local store file and no pairing,
 * then pairs with the container and finds the board there.
 */
async function moveToHost(container: string, base: string): Promise<string> {
  const source = await startBoardHost(clientVersion);
  const author = createInstallation('');
  const moving = createInstallation('');
  try {
    await cli(author, ...source.pairArgs);
    const ids = (...args: string[]) => cli(author, ...args, '-f', 'ids');
    await ids('create', 'project', 'Migration', '--key', 'MIG', '--yes');
    const initiative = await ids('create', 'initiative', 'Move', '--parent', 'MIG');
    const phase = await ids('create', 'phase', 'Transfer', '--parent', initiative);
    const create = (title: string) => ids('create', 'task', title, '--parent', phase);
    const backup = await create('Export');
    const stop = await create('Stop writers');
    const restore = await create('Import');
    await ids('depend', restore, '--on', backup);
    await ids('reorder', stop, '--before', backup);
    await ids(
      'attach',
      backup,
      '--link',
      restore,
      '--title',
      'Plan',
      '--content',
      'Retain the source.',
    );
    const decision = await ids(
      'decide',
      'Target?',
      '-p',
      'MIG',
      '--task',
      backup,
      '--task',
      restore,
      '--option',
      'Local',
      '--option',
      'Host',
      '--recommend',
      '1',
      '--class',
      'architecture',
    );
    await ids('overturn', decision, '--option', '2', 'Move to the host');
    const delivery = await ids(
      'create',
      'delivery',
      'Cutover',
      '--phase',
      phase,
      '--agreement',
      'Verify order',
    );
    await ids('start', delivery);
    const nextIn = ['next', '-s', 'MIG', '--delivery', delivery, '-f', 'ids'];
    const ranked = `${stop}\n${backup}`;
    expect(await cli(author, ...nextIn)).toBe(ranked);
    const exported = await source.export();
    const board = JSON.stringify(exported);
    expect(exported.artifacts[0]?.links).toEqual([backup, restore]);
    expect(exported.decisions[0]?.tasks).toEqual([backup, restore]);
    expect(exported.decisions[0]?.history.length).toBeGreaterThan(0);
    expect(exported.deliveries[0]?.history.length).toBeGreaterThan(0);
    await importBoard(container, board);

    const oldBoard = 'an old local board';
    await writeFile(moving.storeFile, oldBoard);
    const refused = await moving.run(nextIn);
    expect(refused.exit).not.toBe(0);
    expect(refused.stderr).toContain(moving.storeFile);

    const pairing = moving.spawn(['pair', base, '--device', 'moving']);
    const [, code] = await pairing.stderrMatch(/pairing code ([0-9A-Z]{4}-[0-9A-Z]{4})/);
    await hostCli(container, ['approve', code ?? '']);
    const paired = await pairing.completed();
    expect(paired.exit, paired.stderr).toBe(0);
    expect(paired.stderr).toContain(`${moving.storeFile} is left as it is`);
    await cli(moving, 'doctor');
    expect(await cli(moving, ...nextIn)).toBe(ranked);
    const added = ['create', 'task', 'Check the host', '--parent', phase, '-f', 'ids'];
    expect(await cli(moving, ...added)).toBe('MIG-6');
    expect(await cli(moving, 'get', 'MIG-6', '-f', 'ids')).toBe('MIG-6');
    const remote = JSON.parse(await hostCli(container, ['store', 'export', '-'])) as StoreExport;
    expect(remote.nodes.map((node) => node.id)).toContain('MIG-6');

    expect(await readFile(moving.storeFile, 'utf8')).toBe(oldBoard);
    expect(withoutStamp(await source.export())).toEqual(withoutStamp(exported));
    return board;
  } finally {
    author.dispose();
    moving.dispose();
    await source.close();
  }
}

test('the host image takes a moved board on SQLite and Postgres and persists SQLite', async () => {
  const name = `mimir-host-test-${randomUUID()}`;
  let image = `${name}:test`;
  let ownsImage = false;
  const volume = `${name}-data`;
  const rootContainer = `${name}-root`;
  const postgres = `${name}-postgres`;
  const network = `${name}-network`;
  const postgresHost = `${name}-pg-host`;
  const secretDirectory = await mkdtemp(join(tmpdir(), 'mimir-host-secret-'));
  const password = randomUUID();
  const refusedContainers = [`${name}-unwritable`, `${name}-invalid`];
  try {
    const resolved = await resolveHostImage(image);
    image = resolved.image;
    ownsImage = resolved.owned;
    await docker(['volume', 'create', volume]);
    const run = async (container: string, user: string[] = [], bound?: number) => {
      await docker(
        [
          'run',
          '--detach',
          '--read-only',
          '--health-interval=1s',
          '--health-start-interval=1s',
          '--name',
          container,
          '--publish',
          '127.0.0.1::64647',
          '--volume',
          `${volume}:/data`,
          '--env',
          'MIMIR_HOSTS=allowed.example',
          '--env',
          'MIMIR_URL=https://public.example',
          '--env',
          'TSS_PRERENDERING=true',
          ...user,
          image,
        ],
        bound,
      );
      return ready(container);
    };
    let base = await run(name, [], FIRST_RUN_AFTER_BUILD);
    expect(await docker(['logs', name])).toContain(appliedLatestMigration);
    // The host syncs project clones with the image's own git.
    expect(await docker(['exec', name, 'git', '--version'])).toMatch(/^git version \d/);
    for (const path of [
      '/',
      '/_shell.html',
      '/icons/mimir.svg',
      '/assets/missing.js',
      '/api/projects',
      '/trpc',
      '/trpc/getNode',
      '/trpc/done',
      '/auth/pairing/requests',
      '/auth/pairing/poll',
      '/auth/t3/callback',
      '/mcp',
      '/device/mcp',
      '/.well-known/oauth-protected-resource',
      '/_serverFn/missing',
      '/health',
    ]) {
      const refused = await fetch(`${base}${path}`, { headers: { host: 'unlisted.example' } });
      expect(refused.status, path).toBe(403);
      expect(await refused.json(), path).toMatchObject({ error: { code: 'forbidden_host' } });
      const crossOrigin = await fetch(`${base}${path}`, {
        headers: { origin: 'https://evil.example' },
        method: 'POST',
      });
      expect(crossOrigin.status, path).toBe(403);
      expect(await crossOrigin.json(), path).toMatchObject({ error: { code: 'forbidden_origin' } });
    }
    const version = clientVersion;
    expect(await getJson(base, '/health')).toEqual({
      minClient: MIN_CLIENT,
      schema: SCHEMA_VERSION,
      status: 'ok',
      version,
    });
    const healthHead = await fetch(`${base}/health`, { method: 'HEAD' });
    expect(healthHead.status).toBe(200);
    expect(await healthHead.text()).toBe('');
    expect(healthHead.headers.get('cache-control')).toBe('no-store');
    await healthy(name);
    const [, ...healthCommand] = z
      .tuple([z.literal('CMD'), z.literal('bun'), z.literal('-e'), z.string()])
      .parse(
        JSON.parse(
          await docker(['inspect', '--format', '{{json .Config.Healthcheck.Test}}', name]),
        ),
      );
    const invalidHealth = await docker([
      'exec',
      name,
      'bun',
      '-e',
      `
      const exits = [];
      for (const body of ['<!doctype html><title>SPA fallback</title>', '{"status":"failed"}']) {
        const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response(body) });
        try {
          const child = Bun.spawn(${JSON.stringify(healthCommand)}, {
            env: { ...process.env, MIMIR_PORT: String(server.port) },
            stdout: 'ignore', stderr: 'ignore',
          });
          exits.push(await child.exited);
        } finally {
          await server.stop(true);
        }
      }
      console.log(JSON.stringify(exits));
    `,
    ]);
    expect(invalidHealth).toBe('[1,1]');
    for (const host of ['allowed.example', 'public.example']) {
      const response = await fetch(`${base}/health`, { headers: { host } });
      expect(response.status, host).toBe(200);
    }
    const token = await pair(name, base, 'container fixture');
    expect(JSON.parse(await hostCli(name, ['tokens', '-f', 'json']))).toEqual([
      expect.objectContaining({ device: 'container fixture', revoked_at: null, user: 'owner' }),
    ]);
    expect(JSON.parse(await hostCli(name, ['doctor', '-f', 'json']))).toMatchObject({
      finding_total: 0,
      groups: [],
    });
    const unauthorized = await fetch(`${base}/trpc/projects`, {
      headers: { 'x-mimir-version': clientVersion },
    });
    expect(unauthorized.status).toBe(401);
    expect(await unauthorized.json()).toMatchObject({
      error: { json: { data: { code: 'UNAUTHORIZED' }, message: 'unauthorized' } },
    });
    const board = await moveToHost(name, base);
    // Paired clients can send no Origin or their own origin: both writes land.
    const engineWith = (headers: Record<string, string>) =>
      new RemoteEngine({
        fetch: (input, init) =>
          fetch(input, {
            ...init,
            headers: { ...Object.fromEntries(new Headers(init?.headers)), ...headers },
          }),
        headers: { authorization: `Bearer ${token}` },
        url: `${base}/trpc`,
        version: clientVersion,
      });
    for (const [key, headers] of [
      ['CLI', {}],
      ['WEB', { origin: base, 'sec-fetch-site': 'same-origin' }],
    ] satisfies [string, Record<string, string>][]) {
      await engineWith(headers).create({ key, name: key, type: 'project' });
    }

    const remote = new RemoteEngine({
      headers: { authorization: `Bearer ${token}` },
      url: `${base}/trpc`,
      version: clientVersion,
    });
    expect(
      await remote.create({ key: 'TST', name: 'Container integration project', type: 'project' }),
    ).toMatchObject({ id: 'TST', title: 'Container integration project' });
    const initiative = await remote.create({
      parent: 'TST',
      title: 'Container integration initiative',
      type: 'initiative',
    });
    const task = await remote.create({
      parent: initiative.id,
      title: 'Complete through the container Engine',
      type: 'task',
    });
    const review = await remote.console.review({ timeZone: 'UTC' });
    expect(review.projects).toContainEqual(expect.objectContaining({ key: 'TST' }));
    const read = await remote.getNode({ id: task.id });
    expect(read).toMatchObject({ lifecycle: 'todo', title: task.title });
    expect(read.createdAt).toBeInstanceOf(Date);
    const completed = await remote.done({ id: task.id });
    expect(completed.lifecycle).toBe('done');
    expect(completed.completedAt).toBeInstanceOf(Date);
    expect(await remote.getNode({ id: task.id })).toMatchObject({ lifecycle: 'done' });
    // Nitro plugins and Start's server bundle must share the same store handle.
    const descriptors = await docker([
      'exec',
      name,
      'sh',
      '-c',
      'for fd in /proc/1/fd/*; do readlink "$fd"; done',
    ]);
    expect(descriptors.split('\n').filter((file) => file === '/data/store.sqlite')).toHaveLength(1);

    for (const path of ['/', `/p/TST/${task.id.split('-')[1]}`]) {
      const response = await fetch(`${base}${path}`);
      expect(response.status, path).toBe(200);
      expect(response.headers.get('content-type'), path).toContain('text/html');
      expect(await response.text(), path).toMatch(/<!doctype html>/i);
    }
    for (const path of ['/assets/missing-abc123.js', '/assets/missing-abc123.css']) {
      const response = await fetch(`${base}${path}`);
      expect(response.status, path).toBe(404);
      expect(response.headers.get('cache-control') ?? '', path).not.toContain('immutable');
    }
    const manifest = await fetch(`${base}/manifest.webmanifest`);
    expect(manifest.status).toBe(200);
    expect(manifest.headers.get('content-type')).toMatch(/application\/(?:manifest\+)?json/);
    expect(await manifest.json()).toMatchObject({ name: 'Mimir' });
    const worker = await fetch(`${base}/sw.js`);
    expect(worker.status).toBe(200);
    expect(worker.headers.get('content-type')).toMatch(/(?:application|text)\/javascript/);
    const source = await worker.text();
    expect(source).toContain('url:"_shell.html"');
    expect(source).toContain('createHandlerBoundToURL("/_shell.html")');
    const workbox = /define\(\["\.\/([^"']*workbox[^"']*)"\]/.exec(source)?.[1];
    if (workbox === undefined) {
      throw new Error('the served service worker does not name its Workbox runtime');
    }
    const runtime = await fetch(`${base}/${workbox}.js`);
    expect(runtime.status).toBe(200);
    expect(runtime.headers.get('content-type')).toMatch(/(?:application|text)\/javascript/);
    expect(await runtime.text()).toContain('precacheAndRoute');
    // The retired /api envelope answers every method with a 410 tombstone, never
    // the console's HTML shell and never the store.
    for (const method of ['GET', 'POST', 'DELETE']) {
      for (const path of ['/api', '/api/health', '/api/projects', '/api/missing']) {
        const gone = await fetch(`${base}${path}`, { method });
        expect(gone.status, `${method} ${path}`).toBe(410);
        expect(gone.headers.get('content-type'), `${method} ${path}`).toContain('application/json');
        expect(gone.headers.get('cache-control'), `${method} ${path}`).toBe('no-store');
        expect(await gone.json(), `${method} ${path}`).toMatchObject({
          error: {
            code: 'gone',
            hint: expect.stringContaining('/trpc'),
            message: expect.stringContaining('/api was retired'),
          },
        });
      }
    }
    const refused = await fetch(`${base}/trpc/create`, {
      body: JSON.stringify({ json: { key: 'EVL', name: 'Cross-origin write', type: 'project' } }),
      headers: { 'content-type': 'text/plain', origin: 'https://evil.example' },
      method: 'POST',
    });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ error: { code: 'forbidden_origin' } });
    // oxlint-disable-next-line typescript/await-thenable -- Bun awaits async matchers at runtime.
    await expect(remote.getNode({ id: 'EVL' })).rejects.toMatchObject({ code: 'not_found' });

    await docker(['stop', '--time', '5', name]);
    await docker(['start', name]);
    base = await ready(name);
    expect(
      await new RemoteEngine({
        headers: { authorization: `Bearer ${token}` },
        url: `${base}/trpc`,
        version: clientVersion,
      }).getNode({
        id: task.id,
      }),
    ).toMatchObject({
      id: task.id,
      lifecycle: 'done',
    });

    await docker(['rm', '--force', '--volumes', name]);
    base = await run(rootContainer, ['--user', '0:0']);
    const rooted = new RemoteEngine({
      headers: { authorization: `Bearer ${token}` },
      url: `${base}/trpc`,
      version: clientVersion,
    });
    expect(await rooted.getNode({ id: task.id })).toMatchObject({ id: task.id, lifecycle: 'done' });
    expect(
      await rooted.reopen({
        id: task.id,
        reason: 'Verify the rootless fleet user override can write',
      }),
    ).toMatchObject({ lifecycle: 'in_progress' });
    await docker(['rm', '--force', '--volumes', rootContainer]);

    // This lane owns its database and network; no external URL is accepted.
    await docker(['network', 'create', network]);
    await runContainerWithImage(POSTGRES_IMAGE, [
      '--detach',
      '--name',
      postgres,
      '--network',
      network,
      '--label',
      `dev.mimir.host-test=${name}`,
      '--env',
      `POSTGRES_PASSWORD=${password}`,
      '--env',
      'POSTGRES_USER=mimir_sandbox',
      '--env',
      'POSTGRES_DB=mimir_sandbox',
    ]);
    for (let attempt = 0; attempt < 100; attempt++) {
      if (
        await docker(['exec', postgres, 'pg_isready', '-h', '127.0.0.1', '-U', 'mimir_sandbox'])
          .then(() => true)
          .catch(() => false)
      ) {
        break;
      }
      if (attempt === 99) {
        throw new Error(
          `Postgres container did not become ready: ${await docker(['logs', postgres])}`,
        );
      }
      await Bun.sleep(100);
    }
    const secret = join(secretDirectory, 'database-url');
    await writeFile(
      secret,
      `postgres://mimir_sandbox:${password}@${postgres}:5432/mimir_sandbox\n`,
      { mode: 0o644 },
    );
    const runPostgresHost = async () => {
      await docker([
        'run',
        '--detach',
        '--read-only',
        '--health-interval=1s',
        '--health-start-interval=1s',
        '--name',
        postgresHost,
        '--network',
        network,
        '--publish',
        '127.0.0.1::12345',
        '--env',
        'MIMIR_PORT=12345',
        '--env',
        'MIMIR_URL=https://public.example',
        '--env',
        'MIMIR_DATABASE_URL_FILE=/run/secrets/database-url',
        '--mount',
        `type=bind,src=${secret},dst=/run/secrets/database-url,readonly`,
        image,
      ]);
    };
    await runPostgresHost();
    base = await ready(postgresHost, 12345);
    await healthy(postgresHost);
    const arbitraryHost = await fetch(`${base}/health`, { headers: { host: 'unlisted.example' } });
    expect(arbitraryHost.status).toBe(200);
    const crossOriginWithoutAllowlist = await fetch(`${base}/`, {
      headers: { origin: 'https://evil.example' },
      method: 'POST',
    });
    expect(crossOriginWithoutAllowlist.status).toBe(403);
    expect(await crossOriginWithoutAllowlist.json()).toMatchObject({
      error: { code: 'forbidden_origin' },
    });
    const postgresToken = await pair(postgresHost, base, 'postgres fixture');
    expect(JSON.parse(await hostCli(postgresHost, ['tokens', '-f', 'json']))).toEqual([
      expect.objectContaining({ device: 'postgres fixture', revoked_at: null }),
    ]);
    expect(
      await new RemoteEngine({
        headers: { authorization: `Bearer ${postgresToken}` },
        url: `${base}/trpc`,
        version: clientVersion,
      }).projects({}),
    ).toEqual([]);
    await importBoard(postgresHost, board);
    expect(await docker(['logs', postgresHost])).toContain(appliedLatestMigration);
    await docker(['rm', '--force', '--volumes', postgresHost]);
    const sql = async (statement: string) =>
      docker([
        'exec',
        postgres,
        'psql',
        '-U',
        'mimir_sandbox',
        '-d',
        'mimir_sandbox',
        '-v',
        'ON_ERROR_STOP=1',
        '-c',
        statement,
      ]);
    // A schema one past this image's, as a newer host would leave it.
    await sql(
      `INSERT INTO schema_version (version, applied_at) VALUES (${String(SCHEMA_VERSION + 1)}, now());`,
    );
    await runPostgresHost();
    expect(await docker(['wait', postgresHost], 10_000)).not.toBe('0');
    expect(await docker(['logs', postgresHost])).toContain('update the image');
    for (const [index, container] of refusedContainers.entries()) {
      await docker([
        'run',
        '--detach',
        '--read-only',
        '--name',
        container,
        '--user',
        index === 0 ? '12345:12345' : '0:0',
        '--volume',
        `${volume}:/data`,
        '--env',
        `MIMIR_DATA_DIR=${index === 0 ? '/data' : '/app/unwritable'}`,
        image,
      ]);
      expect(await docker(['wait', container], 10_000)).not.toBe('0');
      expect(await docker(['logs', container])).toContain('MIMIR_DATA_DIR');
    }
  } finally {
    await Promise.all(
      [name, rootContainer, postgresHost, postgres, ...refusedContainers].map(async (container) => {
        await docker(['rm', '--force', '--volumes', container]).catch(() => undefined);
      }),
    );
    await docker(['network', 'rm', network]).catch(() => undefined);
    await rm(secretDirectory, { force: true, recursive: true });
    await docker(['volume', 'rm', volume]).catch(() => undefined);
    if (ownsImage) {
      await docker(['image', 'rm', '--force', image]).catch(() => undefined);
    }
  }
  // Allow for the 120 s build, 20 s volume step, 90 s first run, 20 s port
  // lookup, and the Postgres image check and pull (20 s and 120 s). Leave
  // room for the other steps so a timed-out Docker command reports its own bound.
}, 440_000);
