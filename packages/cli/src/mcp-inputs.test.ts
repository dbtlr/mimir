import { afterAll, beforeAll, expect, test } from 'bun:test';

import { parityBoard } from './testing/fixture';
import type { ParityBoard } from './testing/fixture';
import { loomMcpSession } from './testing/mcp';
import type { McpSession } from './testing/mcp';

/**
 * Inputs an MCP caller supplies that a command line cannot spell: an explicit
 * `false`, and a path to a file on the server's machine. The old server took
 * `pinned: false` and had no file input at all.
 */
let board: ParityBoard;
let server: McpSession;

beforeAll(async () => {
  board = await parityBoard();
  server = loomMcpSession(board.app('MMR'));
});

afterAll(async () => {
  await server.close();
  await board.close();
});

/** The project's switches as the Engine reads them, apart from what a tool answered. */
const switchesOf = async (): Promise<{ briefed?: unknown; pinned?: unknown }> =>
  board.engine.getNode({ id: 'MMR' });

const pinnedOf = async (): Promise<unknown> => (await switchesOf()).pinned;
const briefedOf = async (): Promise<unknown> => (await switchesOf()).briefed;

test('update with pinned true pins a project and pinned false unpins it, as the old tool did', async () => {
  expect((await server.call('update', { id: 'MMR', pinned: true })).isError).toBe(false);
  expect(await pinnedOf()).toBe(true);
  const unpinned = await server.call('update', { id: 'MMR', pinned: false });
  expect(unpinned.isError, unpinned.text).toBe(false);
  expect(await pinnedOf()).toBe(false);
});

test('update with briefed true turns a project brief on and briefed false turns it off', async () => {
  expect(await briefedOf()).toBe(false);
  expect((await server.call('update', { briefed: true, id: 'MMR' })).isError).toBe(false);
  expect(await briefedOf()).toBe(true);
  const off = await server.call('update', { briefed: false, id: 'MMR' });
  expect(off.isError, off.text).toBe(false);
  expect(await briefedOf()).toBe(false);
});

test.each([
  ['name', 'Renamed'],
  ['remote', 'git@example.com:mimir.git'],
  ['direction', 'A new course.'],
  ['desc', 'New prose.'],
])('update with %s alone keeps the pin and the brief switch on', async (field, value) => {
  await board.engine.updateProject({ briefed: true, id: 'MMR', pinned: true });
  const updated = await server.call('update', { [field]: value, id: 'MMR' });
  expect(updated.isError, updated.text).toBe(false);
  const got = await switchesOf();
  expect({ briefed: got.briefed, pinned: got.pinned }).toEqual({ briefed: true, pinned: true });
});

test('update with briefed true alone keeps the pin, and pinned true alone keeps the switch', async () => {
  await board.engine.updateProject({ briefed: false, id: 'MMR', pinned: true });
  expect((await server.call('update', { briefed: true, id: 'MMR' })).isError).toBe(false);
  expect(await pinnedOf()).toBe(true);
  await board.engine.updateProject({ briefed: true, id: 'MMR', pinned: false });
  expect((await server.call('update', { id: 'MMR', pinned: true })).isError).toBe(false);
  const got = await switchesOf();
  expect(got.briefed).toBe(true);
});

test('briefed true with not-briefed true is refused', async () => {
  const both = await server.call('update', { briefed: true, id: 'MMR', 'not-briefed': true });
  expect(both.isError).toBe(true);
});

test('pinned true with not-pinned true is refused', async () => {
  const both = await server.call('update', { id: 'MMR', 'not-pinned': true, pinned: true });
  expect(both.isError).toBe(true);
});

test.each(['attach', 'scratch_checkpoint'])('%s takes no file input', async (tool) => {
  const listed = await server.schema(tool);
  expect(Object.keys(listed.properties)).not.toContain('file');
});

test('attach naming a file is refused and stores nothing', async () => {
  const before = await server.call('list', { status: 'all' });
  const refused = await server.call('attach', {
    file: '/etc/hosts',
    project: 'MMR',
    title: 'hosts',
  });
  expect(refused.isError).toBe(true);
  expect(refused.text).toContain('file');
  const artifacts = await server.call('artifacts', { scope: 'MMR' });
  expect(artifacts.isError, artifacts.text).toBe(false);
  expect(artifacts.text).not.toContain('hosts');
  expect(before.isError).toBe(false);
});

test('scratch_checkpoint naming a file is refused', async () => {
  const pad = await board.engine.scratchCreate({ project: 'MMR', title: 'Pad' });
  const refused = await server.call('scratch_checkpoint', {
    'expected-updated-at': pad.updatedAt.toISOString(),
    file: '/etc/hosts',
    id: pad.id,
  });
  expect(refused.isError).toBe(true);
  expect(refused.text).toContain('file');
});

test('scratch_checkpoint records a dash in MCP text', async () => {
  const pad = await board.engine.scratchCreate({ project: 'MMR', title: 'Literal checkpoint' });
  const written = await server.call('scratch_checkpoint', {
    'expected-updated-at': pad.updatedAt.toISOString(),
    id: pad.id,
    text: ['-'],
  });
  expect(written.isError, written.text).toBe(false);
  const read = await server.call('scratch_get', { id: pad.id });
  expect(read.isError, read.text).toBe(false);
  expect((await board.engine.scratchGet({ id: pad.id })).journal).toMatchObject([
    { content: '-', number: 1 },
  ]);
});

const directionOf = async (id: string): Promise<string | undefined> =>
  (await board.engine.getNode({ facets: ['next'], id })).next;

test('update with clear-direction true clears a container direction', async () => {
  expect((await server.call('update', { direction: 'Keep going.', id: 'MMR-2' })).isError).toBe(
    false,
  );
  expect(await directionOf('MMR-2')).toBe('Keep going.');
  const cleared = await server.call('update', { 'clear-direction': true, id: 'MMR-2' });
  expect(cleared.isError, cleared.text).toBe(false);
  expect(await directionOf('MMR-2')).toBeUndefined();
});

test('update with a blank direction is refused and leaves the text', async () => {
  await server.call('update', { direction: 'Hold this.', id: 'MMR-2' });
  const refused = await server.call('update', { direction: '', id: 'MMR-2' });
  expect(refused.isError).toBe(true);
  expect(refused.text).toContain('clear-direction');
  expect(await directionOf('MMR-2')).toBe('Hold this.');
});

test('update with desc and clear-desc together is a usage error', async () => {
  const refused = await server.call('update', { 'clear-desc': true, desc: 'x', id: 'MMR-3' });
  expect(refused.isError).toBe(true);
  expect(refused.text).toContain('at most one of');
});
