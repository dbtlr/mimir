/**
 * Stored text is hostile (MMR-950): a control character an agent wrote into a
 * title, description, annotation, seed, artifact, or brief prints as visible
 * text in the `records` and `table` views, so it cannot drive the operator's
 * terminal. JSON and JSONL print the stored text as JSON escapes it.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { updateProject } from '@mimir/core';

import { parityBoard } from '../testing/fixture';
import type { ParityBoard } from '../testing/fixture';
import { runArgv } from '../testing/run';

/** Clear the screen, ring the bell, and open a C1 CSI. */
const HOSTILE = 'a\u001B[2Jb\u0007c\u009B31md';
/** How `HOSTILE` prints in a styled view. */
const SHOWN = String.raw`a\x1b[2Jb\x07c\u009b31md`;

/** A C0 control but tab and newline, DEL, or a C1 control: what a terminal acts on. */
const isControl = (code: number): boolean =>
  (code < 32 && code !== 9 && code !== 10) || (code >= 127 && code < 160);

/** The controls in `text` but Mimir's own SGR color, as code points. */
function controlsIn(text: string): number[] {
  const own = text
    .split('\u001B')
    .map((part, index) => (index === 0 ? part : part.replace(/^\[[\d;]*m/u, '')));
  const rest = own.join('');
  return Array.from({ length: rest.length }, (_, index) => rest.charCodeAt(index)).filter(
    isControl,
  );
}

type Ids = { task: string; seed: string; artifact: string; brief: string };

let board: ParityBoard;
let ids: Ids;

beforeAll(async () => {
  board = await parityBoard();
  const task = await board.engine.create({
    description: `desc ${HOSTILE}\nsecond line`,
    parent: 'MMR-1',
    title: `Task ${HOSTILE}`,
    type: 'task',
  });
  await board.engine.annotate({ content: `note ${HOSTILE}`, id: task.id });
  const seed = await board.engine.seedCreate({
    description: `seed desc ${HOSTILE}`,
    kind: 'feature',
    project: 'MMR',
    title: `Seed ${HOSTILE}`,
  });
  const artifact = await board.engine.attach({
    content: `# Body ${HOSTILE}`,
    links: [task.id],
    project: 'MMR',
    summary: `sum ${HOSTILE}`,
    title: `Art ${HOSTILE}`,
  });
  await updateProject(board.store, 'MMR', { briefed: true });
  // The engine refuses a control in a piece, so the brief is written as an
  // older row or an import could hold it: straight through the store.
  await board.store.briefs.save({
    model: `model ${HOSTILE}`,
    pageReadAt: '2020-01-01T00:00:00.000Z',
    pieces: [
      {
        action_prompt: `prompt ${HOSTILE}`,
        action_statement: `act ${HOSTILE}`,
        brief: `body ${HOSTILE}`,
        related_records: [task.id],
        theme: 'next_direction',
        title: `Piece ${HOSTILE}`,
      },
    ],
    project: 'MMR',
  });
  ids = { artifact: artifact.id, brief: 'MMR-b1', seed: seed.id, task: task.id };
});

afterAll(async () => {
  await board.close();
});

type Read = [label: string, argv: (ids: Ids) => string[], count: number];

/** The styled reads that print stored text, each with how many times `SHOWN` must appear. */
const READS: Read[] = [
  ['get task', (i) => ['get', i.task], 2],
  ['get task -f table', (i) => ['get', i.task, '-f', 'table'], 1],
  ['get task --col annotations', (i) => ['get', i.task, '--col', 'annotations'], 3],
  ['list -f table', () => ['list', '-s', 'MMR', '-f', 'table'], 1],
  ['list -f records', () => ['list', '-s', 'MMR', '-f', 'records'], 1],
  ['seeds', () => ['seeds', '-s', 'MMR'], 1],
  ['get seed', (i) => ['get', i.seed], 2],
  ['artifacts', () => ['artifacts', '-s', 'MMR'], 2],
  ['get artifact', (i) => ['get', i.artifact], 2],
  ['get artifact --col content', (i) => ['get', i.artifact, '--col', 'content'], 3],
  ['get artifact -f table', (i) => ['get', i.artifact, '-f', 'table'], 1],
  ['get brief', (i) => ['get', i.brief], 5],
];

const CASES = READS.flatMap(([label, argv, count]) => [
  [`${label}, piped`, argv, count, false] as const,
  [`${label}, on a terminal`, argv, count, true] as const,
]);

describe('a styled view shows a stored control as visible text', () => {
  test.each(CASES)('%s', async (_, argv, count, tty) => {
    const run = await runArgv(board.app(), argv(ids), { tty });
    expect(run.exitCode).toBe(0);
    expect(run.stdout.split(SHOWN).length - 1).toBeGreaterThanOrEqual(count);
    // Mimir's own color is SGR; nothing else a terminal acts on reaches it.
    expect(controlsIn(run.stdout)).toEqual([]);
  });
});

test('a newline in a title keeps a table row on one line', async () => {
  const task = await board.engine.create({
    parent: 'MMR-1',
    title: 'First line\nsecond\tline',
    type: 'task',
  });
  const run = await runArgv(board.app(), ['list', '-s', 'MMR', '-f', 'table']);
  const row = run.stdout.split('\n').find((line) => line.startsWith(task.id));
  expect(row).toEndWith('First line second line');
  expect(run.stdout).not.toMatch(/^second/m);
  // `records` keeps the title's own lines.
  const records = await runArgv(board.app(), ['get', task.id]);
  expect(records.stdout).toContain('First line\n');
});

test('json and jsonl print the stored text as JSON escapes it', async () => {
  for (const format of ['json', 'jsonl']) {
    const run = await runArgv(board.app(), ['get', ids.task, '-f', format]);
    const parsed = JSON.parse(run.stdout) as Record<string, unknown>;
    const node = (parsed.node ?? parsed) as { title: string };
    expect(node.title, format).toBe(`Task ${HOSTILE}`);
    expect(run.stdout, format).toContain(String.raw`Task a\u001b[2Jb\u0007c\u009b31md`);
  }
});
