import { afterAll, beforeAll, expect, test } from 'bun:test';

import { loomMcpSession } from './testing/mcp';
import type { McpSession } from './testing/mcp';
import { pinsOf, quoted } from './testing/pins';
import { runArgv } from './testing/run';
import { boardTemplate, openCopy, stateChanges } from './testing/writes';
import type { BoardTemplate, OpenBoard, Tokens } from './testing/writes';

/**
 * The MCP tools' own surface (ADR 0037). A tool's structured content is its
 * command's `application/json` view, which the command's `-f json` CLI pin
 * owns, so these cases prove what only MCP does: the argument spellings a
 * tool call takes (a filter as a list, ids as one comma-separated string,
 * `pinned: false`, free text as a list of words, an inline body) reach the
 * command, and the answer is a successful call that carries structured
 * content. A case asserts the fields that show its arguments arrived. A view
 * no `-f json` CLI pin owns has its whole structured content pinned by at
 * least one case. Every tool's input names and types are pinned too: no CLI
 * pin sees an input that only MCP names or drops, such as a positional's
 * declared name or an option under `mcpInput({ exclude: true })`. Every tool's
 * read-only and destructive hints are pinned as well.
 *
 * Normalization: the Scratchpad UUID, random by design, reads `<uuid>`. The
 * cases run in order against one board, each write on it, so a later case reads
 * what an earlier one changed, and the board must end in the pinned state.
 */
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/** One tool call, the fields its answer must hold, and whether its whole answer is pinned. */
type McpCase = {
  name: string;
  tool: string;
  args: Record<string, unknown>;
  holds: Record<string, unknown>;
  pinned: boolean;
};

/** A call whose command's `-f json` CLI pin owns the rest of its answer. */
const holding = (
  name: string,
  tool: string,
  args: Record<string, unknown>,
  holds: Record<string, unknown>,
): McpCase => ({ args, holds, name, pinned: false, tool });

/** A call whose command has no `-f json` CLI pin for this view, so its whole answer is pinned. */
const pinned = (
  name: string,
  tool: string,
  args: Record<string, unknown>,
  holds: Record<string, unknown>,
): McpCase => ({ args, holds, name, pinned: true, tool });

/** `{token}` placeholders in a string argument, filled with the board's value. */
function filled(value: unknown, tokens: Tokens): unknown {
  if (typeof value === 'string') {
    return value.replaceAll(/\{(\w+)\}/g, (whole, name: string) => tokens[name] ?? whole);
  }
  if (Array.isArray(value)) {
    return value.map((one) => filled(one, tokens));
  }
  return value;
}

const filledArgs = (args: Record<string, unknown>, tokens: Tokens): Record<string, unknown> =>
  Object.fromEntries(Object.entries(args).map(([key, value]) => [key, filled(value, tokens)]));

const named = (value: unknown): string => JSON.stringify(value, null, 2).replaceAll(UUID, '<uuid>');

/** The rows a list answer names, by id. */
const rows = (...ids: string[]) => ({ tasks: ids.map((id) => ({ id })), total: ids.length });

/** The receipt a Scratchpad write answers, by its open agenda count. */
const padReceipt = (openAgenda: number) => ({ open_agenda: openAgenda, project: 'MMR' });

const CASES: readonly McpCase[] = [
  holding(
    'decide records a linked answer',
    'decide',
    {
      class: 'product',
      option: ['Here', 'There'],
      project: 'MMR',
      question: 'Where?',
      recommend: '1',
      task: ['MMR-3'],
    },
    { id: 'MMR-q1', lifecycle: 'provisional' },
  ),
  holding(
    'decisions cap filters use class alternatives and linked work',
    'decisions',
    {
      class: ['product', 'architecture'],
      linked: true,
      project: 'MMR',
      status: 'provisional',
    },
    { decisions: [{ id: 'MMR-q1' }], total: 1 },
  ),

  // Every record was created at 2026-10-01T12:00Z. On Kiritimati (UTC+14), 2 October begins
  // at 2026-10-01T10:00Z, so the bound admits every row in that zone and none in UTC. MMR-3
  // blocks MMR-4, so `not-is: blocking` leaves it out.
  holding(
    'list takes kebab-case filters as lists, and a tz',
    'list',
    {
      'at-or-after': ['created_at:2026-10-02'],
      'not-is': ['blocking'],
      scope: 'MMR',
      tz: 'Pacific/Kiritimati',
    },
    rows('MMR-4', 'MMR-5', 'MMR-8', 'MMR-6'),
  ),
  holding(
    'list drops the rows a kebab-case date bound excludes',
    'list',
    { 'at-or-after': ['created_at:2026-10-02'], scope: 'MMR', tz: 'UTC' },
    rows(),
  ),
  // MMR-3 is the p1 task, so `not-eq: priority:p1` leaves only the other ready task.
  holding(
    'next takes kebab-case filters as lists',
    'next',
    {
      'at-or-before': ['created_at:2026-10-01T12:00:00Z'],
      'not-eq': ['priority:p1'],
      scope: 'MMR',
    },
    rows('MMR-8'),
  ),
  holding(
    'next drops the tasks a kebab-case date bound excludes',
    'next',
    { 'at-or-before': ['created_at:2026-10-01T11:59:59Z'], scope: 'MMR' },
    rows(),
  ),
  // `done` and `create phase` have no `-f json` CLI pin for a successful write.
  pinned('done', 'done', { id: 'MMR-8' }, { id: 'MMR-8', lifecycle: 'done' }),
  pinned(
    'create_phase',
    'create_phase',
    { parent: 'MMR-1', title: 'New phase' },
    { parent: 'MMR-1', type: 'phase' },
  ),
  // The CLI pins `update -f json` on a task, a seed, and an artifact, not a project. The next
  // case pins the project view whole, so this one holds only the field it set.
  holding('update pins a project', 'update', { id: 'MMR', pinned: true }, { pinned: true }),
  pinned(
    'update unpins a project with pinned false',
    'update',
    { id: 'MMR', pinned: false },
    { id: 'MMR', pinned: false },
  ),
  // `reorder` has no `-f json` CLI pin. Its answer carries no rank, so the final state shows
  // that MMR-4 moved to the top and then MMR-5 above it.
  pinned('reorder takes top', 'reorder', { id: 'MMR-4', top: true }, { id: 'MMR-4' }),
  pinned('reorder takes before as the sibling id', 'reorder', { before: 'MMR-4', id: 'MMR-5' }, {}),
  holding(
    'tag takes ids as one comma-separated string',
    'tag',
    { ids: 'MMR-3,MMR-4', tags: ['beta'] },
    { tagged: { ids: ['MMR-3', 'MMR-4'], tags: ['beta'] } },
  ),
  // The item tools take the content as words and the number as a word, and no CLI `-f json`
  // pin covers a tool's whole answer, so each answer is pinned.
  pinned(
    'item_add takes the content as words',
    'item_add',
    { content: ['First', 'item'], task: 'MMR-3' },
    { task: 'MMR-3' },
  ),
  pinned(
    'item_add adds a second item',
    'item_add',
    { content: ['Second', 'item'], task: 'MMR-3' },
    { task: 'MMR-3' },
  ),
  pinned(
    'item_check takes the number as a word',
    'item_check',
    { number: '1', task: 'MMR-3' },
    {
      task: 'MMR-3',
    },
  ),
  pinned(
    'item_drop takes the number as a word and keeps the reason',
    'item_drop',
    { number: '2', reason: 'Not needed', task: 'MMR-3' },
    { task: 'MMR-3' },
  ),
  // The delivery list tools take the text as words and answer the delivery as `get` reads it.
  pinned(
    'limitation takes the text as words',
    'limitation',
    { id: 'MMR-d1', text: ['A', 'cancelled', 'run', 'is', 'charged', 'in', 'full'] },
    { id: 'MMR-d1' },
  ),
  pinned(
    'decline takes the finding and the reason words',
    'decline',
    { finding: 'Retry the clone', id: 'MMR-d1', words: ['Filed', 'as', 'MMR-s55'] },
    { id: 'MMR-d1' },
  ),
  pinned(
    'decline takes the reason as an option',
    'decline',
    { finding: 'Another finding', id: 'MMR-d1', reason: 'Not worth it' },
    { id: 'MMR-d1' },
  ),
  // The since read: `get` takes a `since` instant on a delivery, and answers its change feed.
  pinned(
    'get takes since on a delivery',
    'get',
    { id: 'MMR-d1', since: '2026-10-01T11:00:00Z' },
    { as_of: '2026-10-01T11:59:55.000Z', since: '2026-10-01T11:00:00.000Z' },
  ),
  // `scratch agenda` and `scratch checkpoint` have no `-f json` CLI pin.
  pinned(
    'scratch_agenda add takes the item as words',
    'scratch_agenda',
    { action: 'add', 'expected-updated-at': '{token}', id: '{pad}', words: ['A', 'new', 'item'] },
    padReceipt(3),
  ),
  pinned(
    'scratch_agenda complete takes the number as a word',
    'scratch_agenda',
    { action: 'complete', 'expected-updated-at': '{token}', id: '{pad}', words: ['1'] },
    padReceipt(2),
  ),
  pinned(
    'scratch_agenda supersede takes the number as a word and keeps the reason',
    'scratch_agenda',
    {
      action: 'supersede',
      'expected-updated-at': '{token}',
      id: '{pad}',
      reason: 'folded',
      words: ['2'],
    },
    padReceipt(1),
  ),
  pinned(
    'scratch_checkpoint takes the text as words',
    'scratch_checkpoint',
    { 'expected-updated-at': '{token}', id: '{pad}', text: ['Checkpoint', 'text.'] },
    padReceipt(1),
  ),
  holding(
    'attach takes an inline body',
    'attach',
    { content: '# Notes\n\nInline body.', id: 'MMR-3', summary: 'inline', title: 'Inline' },
    { artifact: { id: 'MMR-a2' } },
  ),
];

const FINAL_STATE =
  'the board ends holding the records the cases changed, including every record the answers name';
const INPUTS = 'every tool takes its inputs under these names and types';
const HINTS = 'every tool declares these read-only and destructive hints';
const pins = pinsOf(import.meta.url);
const keys = new Map(CASES.filter((c) => c.pinned).map((c) => [c, pins.claim(c.name)]));
const finalKey = pins.claim(FINAL_STATE);
const inputsKey = pins.claim(INPUTS);
const hintsKey = pins.claim(HINTS);

let template: BoardTemplate;
let open: OpenBoard;
let tokens: Record<string, string>;
let loomServer: McpSession;

beforeAll(async () => {
  template = await boardTemplate(async (board) => {
    // A delivery with no members, for the delivery list tools.
    await board.engine.deliveryCreate({ phase: 'MMR-2', tasks: [], title: 'Attempt' });
  });
  open = await openCopy(template);
  tokens = { ...open.tokens };
  loomServer = loomMcpSession(open.board.app('MMR'));
});

afterAll(async () => {
  await loomServer.close();
  await open.close();
});

/** A Scratchpad receipt carries the next concurrency token; later cases on that pad use it. */
function advanceToken(structured: unknown): void {
  const receipt = structured as { id?: unknown; updated_at?: unknown };
  if (receipt.id === tokens.pad && typeof receipt.updated_at === 'string') {
    tokens.token = receipt.updated_at;
  }
}

test.each(CASES)('$name answers structured content that shows its arguments arrived', async (c) => {
  const answer = await loomServer.call(c.tool, filledArgs(c.args, tokens));
  expect(answer.isError, answer.text).toBe(false);
  expect(answer.structured).toMatchObject(c.holds);
  advanceToken(answer.structured);
  const key = keys.get(c);
  if (key !== undefined) {
    pins.check(key, quoted(`${named(answer.structured)}\n`));
  }
});

test(FINAL_STATE, async () => {
  pins.check(finalKey, `--- state\n${await stateChanges(open.board, tokens, template)}`);
});

test(INPUTS, async () => {
  const lines: string[] = [];
  for (const tool of (await loomServer.tools()).toSorted()) {
    const { properties } = await loomServer.schema(tool);
    const inputs = Object.entries(properties)
      .map(([name, schema]) => `${name}: ${schema.type ?? 'any'}`)
      .toSorted();
    lines.push(`${tool}(${inputs.join(', ')})`);
  }
  pins.check(inputsKey, quoted(`${lines.join('\n')}\n`));
});

test(HINTS, async () => {
  const lines = [...(await loomServer.annotations())]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(
      ([tool, hints]) =>
        `${tool}(readOnly: ${String(hints.readOnlyHint)}, destructive: ${String(hints.destructiveHint)})`,
    );
  pins.check(hintsKey, quoted(`${lines.join('\n')}\n`));
});

test('a refusal is a failed call whose structured content is the failure form', async () => {
  const answer = await loomServer.call('get', { id: 'MMR-999' });
  expect(answer.isError).toBe(true);
  expect(answer.structured).toMatchObject({
    exitCode: 1,
    failure: { code: 'not-found', exitCode: 1 },
  });
});

test('get refuses an id with a leading zero over MCP, naming the canonical id', async () => {
  const answer = await loomServer.call('get', { id: 'MMR-b01' });
  expect(answer.isError).toBe(true);
  expect(answer.structured).toMatchObject({
    failure: { code: 'validation', message: 'MMR-b01 is not a canonical id; use MMR-b1' },
  });
});

test.each([
  ['MMR-01', 'MMR-1'],
  ['MMR-s01', 'MMR-s1'],
])('get %s exits 1 with a validation error naming %s on the CLI', async (padded, canonical) => {
  const run = await runArgv(open.board.app('MMR'), ['get', padded]);
  expect(run.exitCode).toBe(1);
  expect(run.stderr).toContain(`${padded} is not a canonical id; use ${canonical}`);
});

// A check that runs before the Engine refuses a padded id as the Engine does, not as usage.
test.each([
  [['promote', 'MMR-s01'], 'MMR-s01', 'MMR-s1'],
  [['reject', 'MMR-s01', 'r'], 'MMR-s01', 'MMR-s1'],
  [['resolve', 'MMR-s01', 'r'], 'MMR-s01', 'MMR-s1'],
  [['create', 'task', 'X', '--parent', 'MMR-02'], 'MMR-02', 'MMR-2'],
  [['create', 'phase', 'P', '--parent', 'MMR-01'], 'MMR-01', 'MMR-1'],
  [['create', 'task', 'X', '--parent', 'MMR-2', '--upstream', 'XYZ-s01'], 'XYZ-s01', 'XYZ-s1'],
  [['update', 'MMR-3', '--upstream', 'XYZ-s01'], 'XYZ-s01', 'XYZ-s1'],
  [['get', 'MMR-d01', '--since', '2026-01-01T00:00:00Z'], 'MMR-d01', 'MMR-d1'],
  [['promote', 'MMR-s1', '--link', 'MMR-04'], 'MMR-04', 'MMR-4'],
  [['list', '--eq', 'parent:MMR-02'], 'MMR-02', 'MMR-2'],
  [['next', '--in', 'id:MMR-2,MMR-03'], 'MMR-03', 'MMR-3'],
])(
  '%p exits 1 with a validation error naming the canonical id',
  async (argv, padded, canonical) => {
    const run = await runArgv(open.board.app('MMR'), argv);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${padded} is not a canonical id; use ${canonical}`);
  },
);

// `next --delivery` reads its project from the delivery id, so an unbound
// checkout still names the padded id rather than asking for a project.
test('next --delivery with a padded id in an unbound checkout names the canonical id', async () => {
  const run = await runArgv(open.board.app(), ['next', '--delivery', 'MMR-d01']);
  expect(run.exitCode).toBe(1);
  expect(run.stderr).toContain('MMR-d01 is not a canonical id; use MMR-d1');
});

test.each([
  ['promote', { id: 'MMR-s01' }, 'MMR-s01', 'MMR-s1'],
  ['promote', { id: 'MMR-s1', link: 'MMR-04' }, 'MMR-04', 'MMR-4'],
  ['create_task', { parent: 'MMR-02', title: 'X' }, 'MMR-02', 'MMR-2'],
  ['create_task', { parent: 'MMR-2', title: 'X', upstream: 'XYZ-s01' }, 'XYZ-s01', 'XYZ-s1'],
])(
  'MCP %s %p refuses as validation naming the canonical id',
  async (tool, args, padded, canonical) => {
    const answer = await loomServer.call(tool, args);
    expect(answer.isError).toBe(true);
    expect(answer.structured).toMatchObject({
      failure: { code: 'validation', message: `${padded} is not a canonical id; use ${canonical}` },
    });
  },
);

test('get refuses since on an id that is not a delivery over MCP', async () => {
  const answer = await loomServer.call('get', { id: 'MMR-3', since: '2026-10-01T11:00:00Z' });
  expect(answer.isError).toBe(true);
  expect(JSON.stringify(answer.structured)).toContain("--since reads a delivery's change feed");
});

test('decisions refuses linked false over MCP', async () => {
  const answer = await loomServer.call('decisions', { linked: false });
  expect(answer.isError).toBe(true);
  expect(JSON.stringify(answer.structured)).toContain(
    '--linked takes no false value: omit it to leave links unfiltered',
  );
});
