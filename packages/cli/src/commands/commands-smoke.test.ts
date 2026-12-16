import { afterAll, beforeAll, expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { parseJson } from '@mimir/helpers';

import { parityBoard } from '../testing/fixture';
import type { ParityBoard } from '../testing/fixture';
import { runArgv } from '../testing/run';

/**
 * Behavioral boundary tests for CLI commands covering argument parsing,
 * Engine wiring, JSON output shapes, and refusal exit codes.
 */
let readBoard: ParityBoard;
beforeAll(async () => {
  readBoard = await parityBoard();
});
afterAll(async () => {
  await readBoard.close();
});

async function runJson<T = Record<string, unknown>>(
  board: ParityBoard,
  argv: string[],
  bound?: string,
): Promise<T> {
  const res = await runArgv(board.app(bound, argv), [...argv, '-f', 'json']);
  expect(res.exitCode, `argv=${argv.join(' ')}\nstderr=${res.stderr}`).toBe(0);
  return parseJson<T>(res.stdout);
}

test('read commands wire arguments and emit structured JSON', async () => {
  expect(await runJson(readBoard, ['get', 'MMR-3'])).toMatchObject({ id: 'MMR-3', type: 'task' });
  expect(await runJson(readBoard, ['list', '-s', 'MMR'])).toMatchObject({
    tasks: expect.any(Array),
  });
  expect(await runJson(readBoard, ['next', '-s', 'MMR'])).toMatchObject({
    tasks: expect.any(Array),
  });
  expect(await runJson(readBoard, ['projects'])).toMatchObject({
    projects: expect.arrayContaining([expect.objectContaining({ id: 'MMR' })]),
  });
  expect(await runJson(readBoard, ['status', 'MMR'])).toMatchObject({
    id: 'MMR',
  });
  expect(await runJson(readBoard, ['overview', '-s', 'MMR'])).toMatchObject({
    project: expect.objectContaining({ id: 'MMR' }),
  });
  expect(await runJson(readBoard, ['tree', 'MMR'])).toMatchObject({ id: 'MMR', type: 'project' });
  expect(await runJson(readBoard, ['search', 'MMR', '-s', 'MMR'])).toMatchObject({
    results: expect.any(Array),
  });
  expect(await runJson(readBoard, ['artifacts', '-s', 'MMR'])).toMatchObject({
    artifacts: expect.any(Array),
  });
  expect(await runJson(readBoard, ['seeds', '-s', 'MMR'])).toMatchObject({
    seeds: expect.any(Array),
  });
  expect(await runJson(readBoard, ['triage', '-s', 'MMR'])).toMatchObject({
    board: 'MMR',
    untriaged: expect.any(Array),
  });
  expect(await runJson<unknown[]>(readBoard, ['doctor'])).toEqual([]);
  const version = await runArgv(readBoard.app(), ['version']);
  expect(version.exitCode).toBe(0);
  expect(version.stdout.trim().length).toBeGreaterThan(0);
});

test('read commands surface domain and usage refusals with nonzero exit codes', async () => {
  const missing = await runArgv(readBoard.app(), ['get', 'MMR-999']);
  expect(missing.exitCode).toBe(1);
  expect(missing.stderr).toContain('MMR-999');

  const badFormat = await runArgv(readBoard.app(), ['get', 'MMR-3', '-f', 'yaml']);
  expect(badFormat.exitCode).toBe(2);
});

test('write commands create, mutate, tag, depend, groom, attach, annotate, and transition records', async () => {
  const board = await parityBoard(readBoard.image());
  try {
    const proj = await runJson<{ project: { key: string } }>(board, [
      'create',
      'project',
      'Smoke',
      '--key',
      'SMK',
      '--yes',
    ]);
    expect(proj.project.key).toBe('SMK');

    const init = await runJson<{ id: string }>(board, [
      'create',
      'initiative',
      'Init',
      '--parent',
      'SMK',
    ]);
    const task = await runJson<{ id: string }>(board, [
      'create',
      'task',
      'First task',
      '--parent',
      init.id,
    ]);
    const second = await runJson<{ id: string }>(board, [
      'create',
      'task',
      'Second task',
      '--parent',
      init.id,
    ]);

    expect(
      await runJson(board, ['update', task.id, '--title', 'Renamed task', '-p', 'p1']),
    ).toMatchObject({ id: task.id, priority: 'p1', title: 'Renamed task' });

    expect(await runJson(board, ['tag', task.id, 'api'])).toMatchObject({
      tagged: { ids: [task.id], tags: ['api'] },
    });
    expect(await runJson(board, ['depend', second.id, '--on', task.id])).toMatchObject({
      id: second.id,
    });
    expect(await runJson(board, ['groom', task.id, 'groomed'])).toMatchObject({
      groomed: { ids: [task.id], state: 'groomed' },
    });
    expect(await runJson(board, ['annotate', task.id, 'checked'])).toMatchObject({
      id: task.id,
    });

    const artifactFile = join(board.dir, 'spec.md');
    writeFileSync(artifactFile, '# Spec\n');
    expect(
      await runJson(board, [
        'attach',
        '--file',
        artifactFile,
        '--title',
        'Spec',
        '--link',
        task.id,
      ]),
    ).toMatchObject({ artifact: { id: 'SMK-a1' } });

    expect(await runJson(board, ['start', task.id])).toMatchObject({ lifecycle: 'in_progress' });
    expect(await runJson(board, ['submit', task.id])).toMatchObject({ lifecycle: 'under_review' });
    expect(await runJson(board, ['done', task.id])).toMatchObject({ lifecycle: 'done' });
    expect(await runJson(board, ['reopen', task.id])).toMatchObject({ lifecycle: 'in_progress' });
    expect(await runJson(board, ['block', task.id, 'waiting'])).toMatchObject({ hold: 'blocked' });
    expect(await runJson(board, ['unblock', task.id])).toMatchObject({ hold: 'none' });
    expect(await runJson(board, ['archive', 'SMK'])).toMatchObject({ project: { key: 'SMK' } });
  } finally {
    await board.close();
  }
});

test('seed, scratchpad, checklist item, and bind commands wire cleanly', async () => {
  const board = await parityBoard(readBoard.image());
  try {
    const seed = await runJson<{ id: string }>(board, [
      'seed',
      'New idea',
      '-k',
      'idea',
      '-s',
      'MMR',
    ]);
    expect(seed.id).toMatch(/^MMR-s\d+$/);
    expect(await runJson(board, ['park', seed.id])).toMatchObject({ id: seed.id });
    expect(await runJson(board, ['unpark', seed.id])).toMatchObject({ id: seed.id });

    const pad = await runJson<{ id: string; updated_at: string }>(board, [
      'scratch',
      'create',
      'Notes',
      '-s',
      'MMR',
    ]);
    expect(await runJson(board, ['scratch', 'list', '-s', 'MMR'])).toMatchObject({
      scratchpads: expect.arrayContaining([expect.objectContaining({ id: pad.id })]),
    });
    expect(
      await runJson(board, [
        'scratch',
        'checkpoint',
        pad.id,
        'Progress',
        '--expected-updated-at',
        pad.updated_at,
      ]),
    ).toMatchObject({ id: pad.id });

    expect(await runJson(board, ['item', 'add', 'MMR-3', 'Verify boundary'])).toMatchObject({
      items: expect.arrayContaining([expect.objectContaining({ number: 1 })]),
    });
    expect(await runJson(board, ['item', 'check', 'MMR-3', '1'])).toMatchObject({
      items: expect.arrayContaining([expect.objectContaining({ number: 1, state: 'checked' })]),
    });

    const bound = await runJson(board, ['bind', 'MMR']);
    expect(bound).toMatchObject({ bound: { project: 'MMR' } });
  } finally {
    await board.close();
  }
});
