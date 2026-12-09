import { afterAll, beforeAll, expect, spyOn, test } from 'bun:test';

import { documentSource } from '@mimir/core';
import { createTestStore } from '@mimir/core/testing';

import { createApp } from '../app';
import { boundClone, parityBoard } from '../testing/fixture';
import type { ParityBoard } from '../testing/fixture';
import { loomMcpSession } from '../testing/mcp';
import { runArgv } from '../testing/run';

let board: ParityBoard;
beforeAll(async () => {
  board = await parityBoard();
});
afterAll(async () => {
  await board.close();
});

const HINT = [
  '',
  '  hint  mimir tree MMR-2   — full subtree',
  '        mimir list --status ready -s MMR   — leaf-actionable tasks',
  '',
].join('\n');

test("a container's records end with its onward hint on a terminal alone", async () => {
  const tty = await runArgv(board.app(), ['get', 'MMR-2'], { tty: true });
  expect(tty.stdout.endsWith(HINT)).toBe(true);
  expect(tty.stdout).toContain('▶ in_progress');
  const piped = await runArgv(board.app(), ['get', 'MMR-2']);
  expect(piped.stdout).not.toContain('hint');
  expect(piped.stdout).toContain('> in_progress');
});

test('get opens no store for a refused column', async () => {
  let opened = false;
  const app = createApp({
    git: boundClone(undefined),
    store: () => {
      opened = true;
      return Promise.resolve(board.store);
    },
  });
  const outcome = await app.invoke(['get'], { args: { id: 'MMR-3' }, options: { col: ['bogus'] } });
  expect(outcome.status).toBe('failed');
  expect(opened).toBe(false);
});

test('a refusal prints its sentence and its hint on stderr', async () => {
  const run = await runArgv(board.app(), ['get', 'MMR-3', '--col', 'status']);
  expect(run.exitCode).toBe(2);
  expect(run.stderr).toBe(
    [
      "mimir: --col adds optional columns; 'status' is always shown",
      'optional columns: deps, description, next, annotations, artifacts, history, lastRun, tags, children, distribution, leafCounts, artifactCount, seedCounts, verdicts, home, lede, content',
      'Run "mimir get --help" to see the usage.',
      '',
    ].join('\n'),
  );
});

test('an artifact reads its body when content is one of several comma-separated columns', async () => {
  const run = await runArgv(board.app(), ['get', 'MMR-a1', '--col', 'tags,content']);
  expect(run.exitCode).toBe(0);
  expect(run.stdout).toContain('The body.');
});

test('CLI and MCP get a seed without loading its imported history', async () => {
  const source = await parityBoard(board.image());
  const target = await createTestStore();
  try {
    const id = 'MMR-s1';
    await source.engine.seedPark({ id, reason: 'Wait for planning' });
    const exported = await source.store.export();
    const seeds = exported.seeds.map((seed) => ({
      ...seed,
      history: seed.history.map((entry) => ({ ...entry, at: '' })),
    }));
    await target.store.import(documentSource({ ...exported, seeds }), {
      dryRun: false,
      mode: 'fresh',
    });
    const app = createApp({ git: boundClone('MMR'), store: () => Promise.resolve(target.store) });
    const loadDetail = spyOn(target.store.seeds, 'loadDetail');
    const mcp = loomMcpSession(app);
    try {
      const cli = await runArgv(app, ['get', id, '-f', 'json']);
      expect(cli.exitCode, cli.stderr).toBe(0);
      const output: unknown = JSON.parse(cli.stdout);
      expect(output).toMatchObject({ id, lifecycle: 'parked', title: 'A hook' });
      expect(output).not.toHaveProperty('history');
      const response = await mcp.call('get', { id });
      expect(response.isError, response.text).toBe(false);
      expect(response.structured).toEqual(output);
      expect(loadDetail).not.toHaveBeenCalled();
    } finally {
      loadDetail.mockRestore();
      await mcp.close();
    }
  } finally {
    await target.close();
    await source.close();
  }
});

/** Run `get` against an app whose store opens only if the command asks for it. */
async function getWithoutStore(argv: string[]) {
  let opened = false;
  const app = createApp({
    git: boundClone(undefined),
    store: () => {
      opened = true;
      return Promise.resolve(board.store);
    },
  });
  const run = await runArgv(app, argv);
  return { opened, run };
}

test('--since on an id that is not a delivery is a usage error naming the list reads, before the store opens', async () => {
  for (const id of ['MMR-3', 'MMR', 'MMR-a1', 'MMR-s1', 'MMR-q1']) {
    const { opened, run } = await getWithoutStore(['get', id, '--since', '2026-10-01T00:00:00Z']);
    expect(run.exitCode).toBe(2);
    expect(run.stderr).toContain(
      "--since reads a delivery's change feed, so it takes only a delivery id (KEY-dN)",
    );
    expect(run.stderr).toContain(
      'to window a list by date, use --at-or-after with list, next, artifacts, or seeds',
    );
    expect(opened).toBe(false);
  }
});

test('an unparseable --since is a usage error before the store opens', async () => {
  for (const value of ['yesterday', '2026-10-01', '2026-10-01T00:00:00']) {
    const { opened, run } = await getWithoutStore(['get', 'MMR-d1', '--since', value]);
    expect(run.exitCode).toBe(2);
    expect(run.stderr).toContain(`invalid --since: ${value}`);
    expect(run.stderr).toContain('explicit zone');
    expect(opened).toBe(false);
  }
});
