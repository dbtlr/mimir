import { afterAll, beforeAll, expect, test } from 'bun:test';

import { createApp } from './app';
import { boundClone, parityBoard } from './testing/fixture';
import type { ParityBoard } from './testing/fixture';
import { runArgv } from './testing/run';

let board: ParityBoard;
beforeAll(async () => {
  board = await parityBoard();
});
afterAll(async () => {
  await board.close();
});

test('root --help lists core commands and exits 0', async () => {
  const run = await runArgv(board.app(), ['--help']);
  expect(run.exitCode).toBe(0);
  for (const name of ['get', 'list', 'next', 'create', 'update', 'start', 'done', 'doctor']) {
    expect(run.stdout).toContain(name);
  }
});

test('subcommand --help and compact -h render usage and exit 0', async () => {
  const full = await runArgv(board.app(), ['next', '--help']);
  expect(full.exitCode).toBe(0);
  expect(full.stdout).toContain('--format');

  const compact = await runArgv(board.app(), ['next', '-h']);
  expect(compact.exitCode).toBe(0);
  expect(compact.stdout.length).toBeGreaterThan(0);
  expect(compact.stdout.length).toBeLessThanOrEqual(full.stdout.length);
});

test.each([
  ['annotate', 'mimir annotate MMR-16 < note.txt'],
  ['attach', 'mimir attach --project MMR --title "Notes" < notes.md'],
])('%s --help shows a runnable stdin example', async (command, example) => {
  const run = await runArgv(board.app(), [command, '--help']);
  expect(run.exitCode).toBe(0);
  expect(run.stdout.split('\n').map((line) => line.trim())).toContain(`$ ${example}`);
});

test('help never opens the store', async () => {
  let opened = false;
  const app = createApp({
    git: boundClone('MMR'),
    store: () => {
      opened = true;
      return Promise.resolve(board.store);
    },
  });
  const run = await runArgv(app, ['get', '--help']);
  expect(run.exitCode).toBe(0);
  expect(opened).toBe(false);
});
