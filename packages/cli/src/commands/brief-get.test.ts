import { expect, test } from 'bun:test';

import { updateProject } from '@mimir/core';

import { parityBoard } from '../testing/fixture';
import type { ParityBoard } from '../testing/fixture';
import { runArgv } from '../testing/run';

/** A board whose project MMR has one saved brief, `MMR-b1`, citing MMR-4. */
async function briefedBoard(): Promise<ParityBoard> {
  const board = await parityBoard();
  await updateProject(board.store, 'MMR', { briefed: true });
  await board.engine.saveBrief({
    brief: {
      pieces: [
        {
          action_prompt: 'Start the work.',
          action_statement: 'Start it',
          brief: 'The task is ready.',
          related_records: ['MMR-4'],
          theme: 'next_direction',
          title: 'A task is ready',
        },
      ],
      project: 'MMR',
    },
    model: 'writer-1',
    page_read_at: new Date('2020-01-01T00:00:00.000Z'),
    project: 'MMR',
  });
  return board;
}

test('get KEY-bN prints the brief as records, json, and ids', async () => {
  const board = await briefedBoard();
  try {
    const records = await runArgv(board.app(), ['get', 'MMR-b1']);
    expect(records.exitCode).toBe(0);
    expect(records.stdout).toContain('id: MMR-b1');
    expect(records.stdout).toContain('1. A task is ready (next_direction)');
    expect(records.stdout).toContain('cites: MMR-4');
    expect(records.stdout).not.toMatch(/^read_at:/m);

    const json = await runArgv(board.app(), ['get', 'MMR-b1', '--format', 'json']);
    expect(json.exitCode).toBe(0);
    expect(JSON.parse(json.stdout)).toMatchObject({
      id: 'MMR-b1',
      model: 'writer-1',
      page_read_at: '2020-01-01T00:00:00.000Z',
      project_key: 'MMR',
      read_at: null,
      seq: 1,
    });

    const ids = await runArgv(board.app(), ['get', 'MMR-b1', '--format', 'ids']);
    expect(ids.stdout.trim()).toBe('MMR-b1');

    const missing = await runArgv(board.app(), ['get', 'MMR-b2']);
    expect(missing.exitCode).toBe(1);
    expect(missing.stderr).toContain("MMR-b2 doesn't exist");
  } finally {
    await board.close();
  }
});

test('verbs that cannot act on a brief refuse its id as a behavioral error', async () => {
  const board = await briefedBoard();
  try {
    for (const argv of [
      ['done', 'MMR-b1'],
      ['update', 'MMR-b1', '--title', 'x'],
      ['archive', 'MMR-b1'],
      ['promote', 'MMR-b1'],
      ['annotate', 'MMR-b1', 'note'],
    ]) {
      const run = await runArgv(board.app(), argv);
      expect(run.exitCode, argv.join(' ')).toBe(1);
      expect(run.stderr, argv.join(' ')).toContain('brief');
      expect(run.stderr, argv.join(' ')).toContain('get');
    }
  } finally {
    await board.close();
  }
});
