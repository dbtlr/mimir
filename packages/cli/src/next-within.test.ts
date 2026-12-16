import { afterAll, beforeAll, expect, test } from 'bun:test';

import { textSource } from '@mimir/core';

import { createApp } from './app';
import { parityBoard, writableClone } from './testing/fixture';
import type { ParityBoard } from './testing/fixture';
import { loomMcpSession } from './testing/mcp';
import type { McpSession } from './testing/mcp';
import { runArgv } from './testing/run';

/**
 * `next --delivery KEY-dN --within` (ADR 0042, MMR-755): the flag reaches the
 * CLI views and the MCP tool, and refuses without a delivery before the store opens.
 */
let board: ParityBoard;
let server: McpSession;
let delivery: string;
let outside: string;
let members: string[];

beforeAll(async () => {
  board = await parityBoard();
  server = loomMcpSession(board.app('MMR'));
  const { engine } = board;
  const first = await engine.create({ parent: 'MMR', title: 'Within plan', type: 'initiative' });
  const other = await engine.create({
    parent: 'MMR',
    title: 'Within elsewhere',
    type: 'initiative',
  });
  const phase = await engine.create({ parent: first.id, title: 'Within phase', type: 'phase' });
  const blocker = await engine.create({ parent: other.id, title: 'Outside work', type: 'task' });
  const a = await engine.create({ parent: phase.id, title: 'Within first', type: 'task' });
  const b = await engine.create({ parent: phase.id, title: 'Within second', type: 'task' });
  await engine.depend({ id: first.id, on: [blocker.id] });
  const created = await engine.deliveryCreate({ agreement: 'Ship', phase: phase.id, title: 'Run' });
  delivery = created.id;
  outside = blocker.id;
  members = [a.id, b.id];
});

afterAll(async () => {
  await server.close();
  await board.close();
});

const nextArgv = (...extra: string[]) => ['next', '--delivery', delivery, ...extra];

test('plain next --delivery lists none; --within lists the members and records the ignored wait', async () => {
  const plain = await runArgv(board.app('MMR'), nextArgv('-f', 'records'));
  expect(plain.exitCode).toBe(0);
  expect(plain.stdout).not.toContain('ignores');
  const within = await runArgv(board.app('MMR'), nextArgv('--within', '-f', 'records'));
  expect(within.exitCode).toBe(0);
  for (const id of members) {
    expect(within.stdout).toContain(id);
  }
  expect(within.stdout).toMatch(new RegExp(`ignores\\s+${outside}`));
});

test('the table view shows the ignored wait under --within only', async () => {
  const within = await runArgv(board.app('MMR'), nextArgv('--within', '-f', 'table'));
  expect(within.stdout).toContain(`ignores ${outside}`);
  const plainJson = await runArgv(board.app('MMR'), nextArgv('-f', 'json'));
  expect(plainJson.stdout).not.toContain('ignored_waits');
});

test('the json view names ignored_waits on each row under --within', async () => {
  const run = await runArgv(board.app('MMR'), nextArgv('--within', '-f', 'json'));
  const parsed = JSON.parse(run.stdout) as { tasks: { id: string; ignored_waits: string[] }[] };
  expect(parsed.tasks.map((t) => t.id)).toEqual(members);
  expect(parsed.tasks.map((t) => t.ignored_waits)).toEqual([[outside], [outside]]);
});

test('--within without --delivery is a usage error that opens no store', async () => {
  let opened = 0;
  const app = createApp({
    git: writableClone('MMR'),
    machine: {
      cwd: board.dir,
      doctor: () => Promise.reject(new Error('no doctor')),
      readStdin: () => textSource('', 1024),
    },
    store: () => {
      opened += 1;
      return Promise.resolve(board.store);
    },
  });
  const run = await runArgv(app, ['next', '--within', '-s', 'MMR']);
  expect(run.exitCode).toBe(2);
  expect(run.stderr).toContain('--within needs --delivery');
  expect(opened).toBe(0);
});

test('the MCP next tool takes within, and refuses it without a delivery as a usage failure', async () => {
  expect(Object.keys((await server.schema('next')).properties)).toContain('within');
  const ok = await server.call('next', { delivery, within: true });
  expect(ok.isError, ok.text).toBe(false);
  expect(ok.text).toContain(outside);
  const refused = await server.call('next', { scope: 'MMR', within: true });
  expect(refused.isError).toBe(true);
  expect(refused.text).toContain('--within needs --delivery');
});
