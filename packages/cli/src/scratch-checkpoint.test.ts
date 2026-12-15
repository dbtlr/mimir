import { afterAll, beforeAll, expect, test } from 'bun:test';

import { parseJson } from '@mimir/helpers';

import { parityBoard } from './testing/fixture';
import type { ParityBoard } from './testing/fixture';
import { runArgv } from './testing/run';

let board: ParityBoard;
beforeAll(async () => {
  board = await parityBoard();
});
afterAll(async () => {
  await board.close();
});

async function readPad(id: string) {
  const run = await runArgv(board.app(), ['scratch', 'get', id, '-f', 'json']);
  expect(run.exitCode, run.stderr).toBe(0);
  return parseJson<{
    journal: { content: string; number: number }[];
    updated_at: string;
  }>(run.stdout);
}

test('scratch checkpoint help shows how to read stdin with a positional dash', async () => {
  const run = await runArgv(board.app(), ['scratch', 'checkpoint', '--help']);
  expect(run.exitCode, run.stderr).toBe(0);
  expect(run.stdout).toContain('A lone - selects piped stdin.');
  expect(run.stdout).toContain('scratch checkpoint "$id" - --expected-updated-at "$stamp"');
});

test('scratch checkpoint appends piped text as one journal entry with a positional dash', async () => {
  const pad = await board.engine.scratchCreate({ project: 'MMR', title: 'Pipe input' });
  const run = await runArgv(
    board.app(),
    ['scratch', 'checkpoint', pad.id, '-', '--expected-updated-at', pad.updatedAt.toISOString()],
    { stdin: 'First line\n\nSecond paragraph.\n' },
  );
  expect(run.exitCode, run.stderr).toBe(0);
  expect((await readPad(pad.id)).journal).toEqual([
    expect.objectContaining({ content: 'First line\n\nSecond paragraph.', number: 1 }),
  ]);
});

test.each([
  ['bare stdin', [], 'piped text'],
  ['--file -', ['--file', '-'], 'piped text'],
  ['multiword inline text that starts with a dash', ['-', 'inline', 'text'], '- inline text'],
] as const)('scratch checkpoint still accepts %s', async (_source, words, content) => {
  const pad = await board.engine.scratchCreate({ project: 'MMR', title: 'Checkpoint sources' });
  const run = await runArgv(
    board.app(),
    [
      'scratch',
      'checkpoint',
      pad.id,
      ...words,
      '--expected-updated-at',
      pad.updatedAt.toISOString(),
    ],
    { stdin: 'piped text\n' },
  );
  expect(run.exitCode, run.stderr).toBe(0);
  expect((await readPad(pad.id)).journal).toEqual([
    expect.objectContaining({ content, number: 1 }),
  ]);
});

test.each([
  ['empty stdin', [], '', 2, 'requires content or --file', 'current'],
  [
    'an explicit --file -',
    ['--file', '-'],
    'piped text',
    2,
    'either inline content or --file',
    'current',
  ],
  ['a missing token', [], 'piped text', 2, 'requires --expected-updated-at', 'missing'],
  ['a stale token', [], 'piped text', 1, 'changed concurrently', 'stale'],
] as const)(
  'scratch checkpoint with a positional dash refuses %s and leaves the journal unchanged',
  async (_case, options, stdin, exitCode, message, token) => {
    const pad = await board.engine.scratchCreate({ project: 'MMR', title: 'Guarded checkpoint' });
    const before = await readPad(pad.id);
    const guard = token === 'current' ? before.updated_at : '2020-01-01T00:00:00.000Z';
    const guardArgs = token === 'missing' ? [] : ['--expected-updated-at', guard];
    const run = await runArgv(
      board.app(),
      ['scratch', 'checkpoint', pad.id, '-', ...options, ...guardArgs],
      { stdin },
    );
    expect(run.exitCode, run.stderr).toBe(exitCode);
    expect(run.stderr).toContain(message);
    expect(await readPad(pad.id)).toEqual(before);
  },
);
