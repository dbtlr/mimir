import { afterAll, beforeAll, expect, test } from 'bun:test';

import { frozenBoard } from '../testing/fixture';
import type { FrozenBoard, ParityBoard } from '../testing/fixture';
import { runArgv } from '../testing/run';

/**
 * `mimir inbox` wiring: the Engine proves ordering and membership, so this
 * proves one render in kind order, its structured formats, the project scope,
 * and that a stray word is refused before anything is written.
 */
let frozen: FrozenBoard<undefined>;
let board: ParityBoard;
let blocked: string;
let answers: string;

beforeAll(async () => {
  frozen = await frozenBoard(() => Promise.resolve(undefined));
  board = frozen.board;
  const initiative = await board.engine.create({
    parent: 'MMR',
    title: 'Inbox',
    type: 'initiative',
  });
  const phase = await board.engine.create({ parent: initiative.id, title: 'Phase', type: 'phase' });
  answers = (await board.engine.create({ parent: phase.id, title: 'Which API', type: 'task' })).id;
  blocked = (await board.engine.create({ parent: phase.id, title: 'Needs a key', type: 'task' }))
    .id;
  await board.engine.groom({ ids: [answers], note: 'Which one?', state: 'needs_answers' });
  await board.engine.block({ id: blocked, on: 'you', reason: 'need a key' });
});
afterAll(async () => {
  await frozen.close();
});

test('lists the bound project in kind order', async () => {
  const run = await runArgv(board.app('MMR'), ['inbox', '--ascii'], { tty: true });
  expect(run.exitCode).toBe(0);
  const lines = run.stdout.trimEnd().split('\n');
  const mine = lines.filter((line) => line.includes(blocked) || line.includes(answers));
  expect(mine).toHaveLength(2);
  expect(mine[0]).toMatch(
    new RegExp(String.raw`^#\d+  blocked  ${blocked}  Needs a key \(unread, since `),
  );
  expect(mine[1]).toMatch(
    new RegExp(String.raw`^#\d+  needs_answers  ${answers}  Which API \(unread, since `),
  );
  // Kind order holds across the whole listing: no needs_answers line precedes a blocked one.
  const kinds = lines.map((line) => line.split('  ')[1]);
  expect(kinds).toEqual(
    kinds.toSorted((a, b) => Number(a === 'needs_answers') - Number(b === 'needs_answers')),
  );
});

test('json carries the rows and a total; ids prints the entry ids; -s names another project', async () => {
  const json = await runArgv(board.app('MMR'), ['inbox', '-f', 'json']);
  const parsed = JSON.parse(json.stdout) as {
    entries: { kind: string; subject: string }[];
    total: number;
  };
  expect(parsed.entries.map((e) => e.subject)).toEqual(expect.arrayContaining([blocked, answers]));
  expect(parsed.total).toBe(parsed.entries.length);
  const ids = await runArgv(board.app('MMR'), ['inbox', '-f', 'ids']);
  expect(ids.stdout.trim().split('\n')).toHaveLength(parsed.total);
  const other = await runArgv(board.app(undefined), ['inbox', '-s', 'XX', '-f', 'json']);
  expect(other.exitCode).toBe(0);
  expect(
    (JSON.parse(other.stdout) as { entries: { project: string }[] }).entries.every(
      (e) => e.project === 'XX',
    ),
  ).toBe(true);
});

test('a word no argument takes exits 2 and writes nothing', async () => {
  const before = (await board.store.inbox.listOpen()).length;
  const run = await runArgv(board.app('MMR'), ['inbox', 'extra']);
  expect(run.exitCode).toBe(2);
  expect(run.stderr).toContain('accepts no arguments');
  expect((await board.store.inbox.listOpen()).length).toBe(before);
});
