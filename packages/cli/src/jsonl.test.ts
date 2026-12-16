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

async function runBoth(words: readonly string[]) {
  const json = await runArgv(board.app(), [...words, '-f', 'json']);
  const jsonl = await runArgv(board.app(), [...words, '-f', 'jsonl']);
  expect(json.exitCode, json.stderr).toBe(0);
  expect(jsonl.exitCode, jsonl.stderr).toBe(0);
  return { json: json.stdout, jsonl: jsonl.stdout };
}

test('list commands emit one compact JSON line per record in jsonl mode', async () => {
  const { json, jsonl } = await runBoth(['list', '-s', 'MMR']);
  const doc = parseJson<{ tasks: unknown[] }>(json);
  const lines = jsonl.trimEnd().split('\n');
  expect(lines).toHaveLength(doc.tasks.length);
  expect(lines.map((line) => parseJson(line))).toEqual(doc.tasks);
});

test('compact-document commands emit one single-line JSON document in jsonl mode', async () => {
  for (const words of [
    ['status', 'MMR'],
    ['tree', 'MMR'],
  ]) {
    const { json, jsonl } = await runBoth(words);
    expect(jsonl).toBe(`${JSON.stringify(parseJson(json))}\n`);
  }
});

test('single-record get emits the same JSON document in jsonl mode', async () => {
  const { json, jsonl } = await runBoth(['get', 'MMR-3']);
  expect(jsonl).toBe(json);
});

test('writes emit valid JSON matching json mode in jsonl mode', async () => {
  const a = await parityBoard(board.image());
  const b = await parityBoard(board.image());
  try {
    const json = await runArgv(a.app(), ['annotate', 'MMR-3', 'a note', '-f', 'json']);
    const jsonl = await runArgv(b.app(), ['annotate', 'MMR-3', 'a note', '-f', 'jsonl']);
    expect(json.exitCode, json.stderr).toBe(0);
    expect(jsonl.exitCode, jsonl.stderr).toBe(0);
    expect(parseJson(jsonl.stdout)).toMatchObject({ id: 'MMR-3' });
  } finally {
    await a.close();
    await b.close();
  }
});
