import { afterAll, beforeAll, expect, test } from 'bun:test';

import { createApp } from './app';
import { boundClone, parityBoard } from './testing/fixture';
import type { ParityBoard } from './testing/fixture';
import { runArgv } from './testing/run';
import { engineWork } from './testing/work';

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
    work: engineWork(() => {
      opened = true;
      return Promise.resolve(board.engine);
    }),
  });
  const run = await runArgv(app, ['get', '--help']);
  expect(run.exitCode).toBe(0);
  expect(opened).toBe(false);
});

test('store --help sends the reader to the host, since the CLI has no store', async () => {
  const run = await runArgv(board.app(), ['store', '--help']);
  expect(run.exitCode).toBe(0);
  expect(run.stdout.replaceAll(/\s+/g, ' ')).toContain('mimir-host store');
});

// Loom's piped view picks these commands' output by destination, and its
// --format help names both defaults (MMR-826).
test.each(['overview', 'triage', 'doctor', 'store export', 'store import'])(
  '%s --help names records on a terminal and json otherwise',
  async (command) => {
    const run = await runArgv(board.app(), [...command.split(' '), '--help']);
    expect(run.exitCode).toBe(0);
    expect(run.stdout.replaceAll(/\s+/g, ' ')).toContain(
      'Select the output format, records on a terminal and json otherwise.',
    );
  },
);

test('overview prints records on a terminal, json in a pipe, and --format wins on either', async () => {
  const terminal = await runArgv(board.app(), ['overview', '-s', 'MMR'], { tty: true });
  const piped = await runArgv(board.app(), ['overview', '-s', 'MMR']);
  const pipedRecords = await runArgv(board.app(), ['overview', '-s', 'MMR', '-f', 'records']);
  const terminalJson = await runArgv(board.app(), ['overview', '-s', 'MMR', '-f', 'json'], {
    tty: true,
  });
  expect(terminal.stdout.trimStart().startsWith('{')).toBe(false);
  expect(pipedRecords.stdout.trimStart().startsWith('{')).toBe(false);
  expect(() => JSON.parse(piped.stdout) as unknown).not.toThrow();
  expect(() => JSON.parse(terminalJson.stdout) as unknown).not.toThrow();
});
