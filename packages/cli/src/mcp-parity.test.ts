import { afterAll, beforeAll, expect, test } from 'bun:test';

import { readExtension } from '@loomcli/core';
import type { CommandNode } from '@loomcli/core';
import { mcpCommand } from '@loomcli/plugins/mcp/extension';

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

/** Every command in the graph, depth first. */
function* commandsOf(node: CommandNode): Generator<CommandNode> {
  yield node;
  for (const child of node.children) {
    yield* commandsOf(child);
  }
}

test('every MCP tool answers a text view, so no successful call carries structured content', () => {
  const tools = [...commandsOf(board.app().inspect().root)].flatMap((node) => {
    const mcp = readExtension(node, mcpCommand);
    if (mcp === undefined || node.result === null) {
      return [];
    }
    const view = mcp.view ?? node.result.piped;
    return [{ media: node.result.mediaTypes[view] ?? null, path: node.path.join(' '), view }];
  });
  expect(tools.length).toBeGreaterThan(40);
  expect(tools.filter((tool) => tool.media?.includes('json') === true)).toEqual([]);
});

test('MCP read tools answer the text a terminal shows, with no structured content', async () => {
  const get = await session.call('get', { id: 'MMR-3' });
  expect(get.isError, get.text).toBe(false);
  expect(get.structured).toBeUndefined();
  expect(get.text).toMatch(/^MMR-3\n {2}type +task\n/);

  const list = await session.call('list', { scope: 'MMR' });
  expect(list.isError, list.text).toBe(false);
  expect(list.text).toMatch(/^MMR-3\n {2}type +task\n/m);

  const projects = await session.call('projects', {});
  expect(projects.isError, projects.text).toBe(false);
  expect(projects.text).toMatch(/^MMR +/m);

  const search = await session.call('search', { query: 'MMR', scope: 'MMR' });
  expect(search.isError, search.text).toBe(false);
  expect(search.text).toMatch(/^\d+ results\n/);

  // These three print JSON in a pipe for scripts, and name records for their tools.
  for (const [tool, args] of [
    ['overview', { scope: 'MMR' }],
    ['triage', { 'dry-run': true, scope: 'MMR' }],
    ['status', { id: 'MMR-3' }],
  ] as const) {
    const answer = await session.call(tool, args);
    expect(answer.isError, answer.text).toBe(false);
    expect(answer.structured).toBeUndefined();
    expect(answer.text.trimStart().startsWith('{'), `${tool}: ${answer.text}`).toBe(false);
  }
});

test('MCP write tools accept typed arguments and mutate the store', async () => {
  const created = await session.call('create_task', {
    parent: 'MMR-2',
    title: 'MCP created task',
  });
  expect(created.isError, created.text).toBe(false);
  expect(created.structured).toBeUndefined();
  // The echo leads with the new id, which the next call needs.
  const taskId = /^\[ok\] created (MMR-\d+)$/m.exec(created.text)?.[1] ?? '';
  expect(taskId).toMatch(/^MMR-\d+$/);

  const started = await session.call('start', { id: taskId });
  expect(started.isError, started.text).toBe(false);
  expect(started.text).toMatch(/^ {2}lifecycle +in_progress$/m);
  expect((await board.engine.getNode({ id: taskId })).lifecycle).toBe('in_progress');

  const decided = await session.call('decide', {
    class: 'product',
    option: ['Here', 'There'],
    project: 'MMR',
    question: 'Where?',
    recommend: '1',
    task: [taskId],
  });
  expect(decided.isError, decided.text).toBe(false);
  expect(decided.text).toContain('MMR-q1');
  expect(decided.text).toContain('provisional');

  const pad = await session.call('scratch_create', { scope: 'MMR', title: 'MCP pad' });
  expect(pad.isError, pad.text).toBe(false);
  expect(pad.text).toContain('MCP pad');
});

test('MCP surfaces domain refusals as tool errors without crashing the session', async () => {
  const missing = await session.call('get', { id: 'MMR-999' });
  expect(missing.isError).toBe(true);
  expect(missing.text).toContain('MMR-999');

  // Session stays healthy after an error.
  const ok = await session.call('get', { id: 'MMR-3' });
  expect(ok.isError).toBe(false);
});

// A tool has no -f, so its one view carries every column a caller can ask for.
test('list and next carry the records-only columns their col input offers', async () => {
  const listed = await session.call('list', { col: ['description'], scope: 'MMR' });
  expect(listed.isError, listed.text).toBe(false);
  expect(listed.text).toContain('Open the store once.');

  const next = await session.call('next', { col: ['deps', 'description'], scope: 'MMR' });
  expect(next.isError, next.text).toBe(false);
  expect(next.text).toMatch(/^ {2}blocking +MMR-4/m);
  expect(next.text).toContain('Open the store once.');
});

test('list and next expand the annotations and artifacts their col input names', async () => {
  for (const tool of ['list', 'next']) {
    const answer = await session.call(tool, { col: ['annotations', 'artifacts'], scope: 'MMR' });
    expect(answer.isError, answer.text).toBe(false);
    expect(answer.text, tool).toContain('Settled; one; store.');
    expect(answer.text, tool).toMatch(/^ {2}artifacts +MMR-a\d+ · Store notes$/m);
  }
});

test('get with col artifacts lists each linked artifact id, which opens its body', async () => {
  const counted = await session.call('get', { id: 'MMR-3' });
  expect(counted.text).toMatch(/^ {2}artifacts +1$/m);

  const listed = await session.call('get', { col: ['artifacts'], id: 'MMR-3' });
  expect(listed.isError, listed.text).toBe(false);
  const artifact = /^ {2}artifacts +(MMR-a\d+) · Store notes$/m.exec(listed.text)?.[1] ?? '';
  const body = await session.call('get', { col: ['content'], id: artifact });
  expect(body.isError, body.text).toBe(false);
  expect(body.text).toContain('The body.');
});

test('a since read prints each event id, so a heartbeat can drop repeats', async () => {
  const delivery = await board.engine.deliveryCreate({ phase: 'MMR-2', title: 'Attempt' });
  await board.engine.deliveryLimitation({ id: delivery.id, text: 'Known edge' });
  const read = await session.call('get', { id: delivery.id, since: '2020-01-01T00:00:00Z' });
  expect(read.isError, read.text).toBe(false);
  const ids = [...read.text.matchAll(/ \[([^\]\s]+)\]$/gm)].map((match) => match[1]);
  expect(ids.length).toBeGreaterThan(0);
  expect(new Set(ids).size).toBe(ids.length);
});

test('get with col history gives each transition its time and reason', async () => {
  const blocked = await session.call('block', { id: 'MMR-8', reason: 'waiting on the vendor' });
  expect(blocked.isError, blocked.text).toBe(false);
  const read = await session.call('get', { col: ['history'], id: 'MMR-8' });
  expect(read.isError, read.text).toBe(false);
  expect(read.text).toMatch(
    /\d{4}-\d{2}-\d{2} \d{2}:\d{2} \S+ hold none \S+ blocked \S+ waiting on the vendor$/m,
  );
});

test('MCP shows a delivery stop owner on the record and in history after release', async () => {
  const { id } = await board.engine.deliveryCreate({
    phase: 'MMR-2',
    tasks: [],
    title: 'External',
  });
  const stop = await session.call('block', { id, on: 'others', reason: 'CI outage' });
  expect(stop.isError, stop.text).toBe(false);
  expect(stop.text).toContain('block_owner: others');
  await session.call('unblock', { id });
  const read = await session.call('get', { id });
  expect(read.text).toMatch(/hold: none .+ stopped \(on others\)/);
  expect(read.text).toMatch(/hold: stopped .+ none \(on others\)/);
});
