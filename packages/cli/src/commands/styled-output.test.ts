import { afterAll, beforeAll, expect, test } from 'bun:test';

import { parseJson } from '@mimir/helpers';

import { parityBoard } from '../testing/fixture';
import type { ParityBoard } from '../testing/fixture';
import { runArgv } from '../testing/run';

let board: ParityBoard;
let taskId: string;
let scratchpadId: string;
let seedId: string;
let artifactId: string;

const TITLE = 'مراجعة\u202E ملف\u2028الفصل\u2029النهاية\n      MMR-99 · done · forged row';
// oxlint-disable-next-line unicorn/prefer-string-raw -- Bun transpiles the Unicode text in a raw template into literal escapes.
const TITLE_ROW = 'مراجعة\\u202e ملف\\u2028الفصل\\u2029النهاية MMR-99 · done · forged row';
const DESCRIPTION = 'פתיחה\u200F\nMore\u2067 text\u2069\n\nFinal paragraph.';

beforeAll(async () => {
  board = await parityBoard();
  const task = await board.engine.create({
    description: DESCRIPTION,
    parent: 'MMR-2',
    title: TITLE,
    type: 'task',
  });
  taskId = task.id;
  await board.engine.update({
    id: 'MMR-2',
    next: 'Read the notes.\nBring a sketch.',
    title: 'Phase\nplan',
  });
  const scratchpad = await board.engine.scratchCreate({ project: 'MMR', title: 'Session\nnotes' });
  scratchpadId = scratchpad.id;
  // Current seed writes require a one-line title. Reproduce a stored multiline title.
  const seed = await board.store.seeds.create({
    description: 'Ask for a review.',
    key: 'MMR',
    kind: 'feature',
    requester: null,
    title: 'Seed\nidea',
  });
  seedId = `${seed.key}-s${String(seed.seq)}`;
  const artifact = await board.engine.attach({
    content: 'Notes from a previous session.',
    links: [],
    project: 'MMR',
    tags: ['session_summary'],
    title: 'Session\nrecap',
  });
  artifactId = artifact.id;
  await board.engine.block({ id: taskId, reason: 'Waiting for\nreview' });
});
afterAll(async () => {
  await board.close();
});

test('tree keeps a multiline task title on one row and shows Unicode controls', async () => {
  const run = await runArgv(board.app(), ['tree', 'MMR-2', '-f', 'table'], { tty: true });
  expect(run.exitCode, run.stderr).toBe(0);
  const lines = run.stdout.split('\n');
  expect(lines.find((line) => line.includes(taskId))).toEndWith(TITLE_ROW);
  expect(lines.some((line) => line.trimStart().startsWith('MMR-99'))).toBe(false);
});

test('overview keeps compact entries on one line and preserves direction prose', async () => {
  const run = await runArgv(board.app('MMR'), ['overview', '-f', 'records']);
  expect(run.exitCode, run.stderr).toBe(0);
  expect(run.stdout).toContain('  MMR-2 · Phase plan\n    Read the notes.\n    Bring a sketch.\n');
  expect(run.stdout).toContain(`${scratchpadId} · MMR · Session notes · 0 open Agenda`);
  expect(run.stdout).toContain(`${seedId}   Seed idea · Ask for a review.\n`);
  expect(run.stdout).toContain(`${artifactId} · Session recap\n`);
  expect(run.stdout).toContain(`${TITLE_ROW} · Waiting for review\n`);
});

test('the table keeps Unicode separators visible inside one row', async () => {
  const run = await runArgv(board.app(), ['get', taskId, '-f', 'table'], { tty: true });
  expect(run.exitCode, run.stderr).toBe(0);
  expect(run.stdout.split('\n').find((line) => line.includes(taskId))).toEndWith(TITLE_ROW);
});

test('records show Unicode controls and preserve multiline prose', async () => {
  const run = await runArgv(board.app(), ['get', taskId, '-f', 'records']);
  expect(run.exitCode, run.stderr).toBe(0);
  expect(run.stdout).toMatch(
    /مراجعة\\u202e ملف\\u2028الفصل\\u2029النهاية\n +MMR-99 · done · forged row/u,
  );
  expect(run.stdout).toMatch(/פתיחה\\u200f\n +More\\u2067 text\\u2069\n *\n +Final paragraph\./u);
});

test('JSON and JSONL return the original title and description', async () => {
  for (const format of ['json', 'jsonl']) {
    const run = await runArgv(board.app(), ['get', taskId, '-f', format], { tty: true });
    expect(run.exitCode, run.stderr).toBe(0);
    expect(parseJson(run.stdout)).toMatchObject({ description: DESCRIPTION, title: TITLE });
  }
});
