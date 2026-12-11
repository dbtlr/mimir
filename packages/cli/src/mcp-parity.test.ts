import { afterAll, beforeAll, expect, test } from 'bun:test';

import { parityBoard } from './testing/fixture';
import type { ParityBoard } from './testing/fixture';
import { loomMcpSession } from './testing/mcp';
import type { McpSession } from './testing/mcp';

let board: ParityBoard;
let session: McpSession;

beforeAll(async () => {
  board = await parityBoard();
  session = loomMcpSession(board.app());
});

afterAll(async () => {
  await session.close();
  await board.close();
});

test('MCP tools/list exposes read and write tools with readOnly hints', async () => {
  const names = await session.tools();
  expect(names).toContain('get');
  expect(names).toContain('list');
  expect(names).toContain('create_task');
  expect(names).toContain('start');
  expect(names).toContain('decide');
  const annotations = await session.annotations();
  expect(annotations.get('get')).toMatchObject({ readOnlyHint: true });
  expect(annotations.get('start')).toMatchObject({ readOnlyHint: false });
});

test('MCP read tools return structured content for tasks, lists, projects, and search', async () => {
  const get = await session.call('get', { id: 'MMR-3' });
  expect(get.isError).toBe(false);
  expect(get.structured).toMatchObject({ id: 'MMR-3', type: 'task' });

  const list = await session.call('list', { scope: 'MMR' });
  expect(list.isError).toBe(false);
  expect(list.structured).toMatchObject({ tasks: expect.any(Array) });

  const projects = await session.call('projects', {});
  expect(projects.isError).toBe(false);
  expect(projects.structured).toMatchObject({
    projects: expect.arrayContaining([expect.objectContaining({ id: 'MMR' })]),
  });

  const search = await session.call('search', { query: 'MMR', scope: 'MMR' });
  expect(search.isError).toBe(false);
  expect(search.structured).toMatchObject({ results: expect.any(Array) });
});

test('MCP write tools accept typed arguments and mutate the store', async () => {
  const created = await session.call('create_task', {
    parent: 'MMR-2',
    title: 'MCP created task',
  });
  expect(created.isError, created.text).toBe(false);
  const taskId = (created.structured as { id: string }).id;
  expect(taskId).toMatch(/^MMR-\d+$/);

  const started = await session.call('start', { id: taskId });
  expect(started.isError, started.text).toBe(false);
  expect(started.structured).toMatchObject({ id: taskId, lifecycle: 'in_progress' });

  const decided = await session.call('decide', {
    class: 'product',
    option: ['Here', 'There'],
    project: 'MMR',
    question: 'Where?',
    recommend: '1',
    task: [taskId],
  });
  expect(decided.isError, decided.text).toBe(false);
  expect(decided.structured).toMatchObject({ id: 'MMR-q1', lifecycle: 'provisional' });

  const pad = await session.call('scratch_create', { scope: 'MMR', title: 'MCP pad' });
  expect(pad.isError, pad.text).toBe(false);
  expect(pad.structured).toMatchObject({ project: 'MMR' });
});

test('MCP surfaces domain refusals as tool errors without crashing the session', async () => {
  const missing = await session.call('get', { id: 'MMR-999' });
  expect(missing.isError).toBe(true);
  expect(missing.text).toContain('MMR-999');

  // Session stays healthy after an error.
  const ok = await session.call('get', { id: 'MMR-3' });
  expect(ok.isError).toBe(false);
});
