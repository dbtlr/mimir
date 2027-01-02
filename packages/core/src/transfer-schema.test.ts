/* oxlint-disable no-map-spread -- each fixture is an independent copy of the document. */
import { beforeAll, expect, test } from 'bun:test';

import { MimirError } from './errors';
import type { StoreExport } from './export';
import { MAX_RANK, RANK_STEP } from './rank';
import { createSqliteTestStore } from './store-sqlite/testing';
import { seedWorkingSet } from './testing/conformance';
import { parseTransferDocument } from './transfer-validate';

/**
 * The import parse's transforms, read from the parsed document itself. It
 * releases the hold an older binary's terminal verbs left on a done or
 * abandoned task (MMR-616): an export cannot show the stored value, because the
 * read path also reads a terminal row as unheld. And it reads every older
 * document version into the current shape, defaulting the keys it lacks.
 */

let document: StoreExport;

beforeAll(async () => {
  const fixture = await createSqliteTestStore();
  try {
    await seedWorkingSet(fixture.store);
    document = await fixture.store.export();
  } finally {
    await fixture.close();
  }
});

/** The fixture's blocked task, closed and held as the given residue. */
function residue(
  lifecycle: 'done' | 'abandoned',
  hold: 'blocked' | 'parked',
): { id: string; input: StoreExport } {
  const input = structuredClone(document);
  const task = input.nodes.find((node) => node.type === 'task' && node.hold === 'blocked');
  if (task === undefined) {
    throw new Error('the fixture has no blocked task');
  }
  Object.assign(task, {
    block_owner: hold === 'blocked' ? 'you' : null,
    completed_at: '2026-09-03T00:00:00.000Z',
    hold,
    hold_reason: 'left behind',
    lifecycle,
    rank: null,
  });
  return { id: task.id, input };
}

const cases = (['done', 'abandoned'] as const).flatMap((lifecycle) =>
  (['blocked', 'parked'] as const).map((hold) => ({ hold, lifecycle })),
);

test.each(cases)('a $lifecycle task left $hold parses unheld', ({ hold, lifecycle }) => {
  const { id, input } = residue(lifecycle, hold);
  const parsed = parseTransferDocument(input).nodes.find((node) => node.id === id);
  expect(parsed).toMatchObject({ block_owner: null, hold: 'none', hold_reason: null, lifecycle });
});

test('a live hold parses as it was', () => {
  const parsed = parseTransferDocument(structuredClone(document)).nodes.find(
    (node) => node.hold === 'blocked',
  );
  expect(parsed).toMatchObject({ block_owner: 'others', hold_reason: 'waiting on the vendor' });
});

test.each(['done', 'abandoned'] as const)(
  'a %s task with no hold drops a stray reason, as migration 0011 does',
  (lifecycle) => {
    const { id, input } = residue(lifecycle, 'blocked');
    const task = input.nodes.find((node) => node.id === id);
    Object.assign(task ?? {}, { block_owner: null, hold: 'none', hold_reason: 'stray' });
    const parsed = parseTransferDocument(input).nodes.find((node) => node.id === id);
    expect(parsed).toMatchObject({ block_owner: null, hold: 'none', hold_reason: null });
  },
);

// No verb leaves a reason on an unheld open task, and the import refuses one
// rather than dropping it (MMR-621). Each case first parses the open task
// without the reason, so the refusal is the reason's alone; a queued task
// carries the session a reservation requires.
test.each(['todo', 'queued', 'in_progress', 'under_review'] as const)(
  'an open %s task with no hold and a reason is refused: only terminal tasks are normalized',
  (lifecycle) => {
    const input = structuredClone(document);
    const task = input.nodes.find(
      (node) =>
        node.type === 'task' &&
        node.hold === 'none' &&
        node.lifecycle !== 'done' &&
        node.lifecycle !== 'abandoned',
    );
    if (task === undefined) {
      throw new Error('the fixture has no open unheld task');
    }
    task.lifecycle = lifecycle;
    if (lifecycle === 'queued') {
      task.session = 'smoke-session';
    }
    expect(() => parseTransferDocument(input)).not.toThrow();
    task.hold_reason = 'stray';
    expect(() => parseTransferDocument(input)).toThrow(
      `node ${task.id}.hold_reason must be null while the hold is none`,
    );
  },
);

/**
 * What each older document version lacks, and the default the parse gives it.
 * A key added at version N is missing from every document older than N: the
 * node `grooming` key at 2, `block_owner` at 3, the project `pinned` key at 4,
 * `remote` at 5, the node worker handles at 7, and the project `briefed` key at 16. Versions 6 and 8 to 15 added no project key; the 6 and 15 rows stand for them.
 * `store-conformance.norn-export.test.ts` imports a real version-1 document
 * end to end; these rows read every older version through the parse alone.
 */
const WORKER = ['worker_harness', 'worker_session'] as const;
const legacyVersions = [
  {
    nodes: ['grooming', 'block_owner', ...WORKER],
    projects: ['pinned', 'remote', 'briefed'],
    version: 1,
  },
  { nodes: ['block_owner', ...WORKER], projects: ['pinned', 'remote', 'briefed'], version: 2 },
  { nodes: [...WORKER], projects: ['pinned', 'remote', 'briefed'], version: 3 },
  { nodes: [...WORKER], projects: ['remote', 'briefed'], version: 4 },
  { nodes: [...WORKER], projects: ['briefed'], version: 5 },
  { nodes: [...WORKER], projects: ['briefed'], version: 6 },
  { nodes: [...WORKER], projects: ['briefed'], version: 15 },
] as const;

type NodeDefault = (typeof legacyVersions)[number]['nodes'][number];
type ProjectDefault = (typeof legacyVersions)[number]['projects'][number];

/**
 * The default each missing key parses to, per fixture record. A task is born
 * `not_groomed` and a container has no grooming; the blocked task, which has
 * no upstream, takes the owner `you`; nothing else has an owner or a worker; a
 * project is unpinned and has no remote.
 */
const NODE_DEFAULTS: Record<NodeDefault, (node: StoreExport['nodes'][number]) => unknown> = {
  block_owner: (node) => (node.hold === 'blocked' ? 'you' : null),
  grooming: (node) => (node.type === 'task' ? 'not_groomed' : null),
  worker_harness: () => null,
  worker_session: () => null,
};
const PROJECT_DEFAULTS: Record<ProjectDefault, unknown> = {
  briefed: false,
  pinned: false,
  remote: null,
};

/** A record as an older version wrote it: without the given keys at all. */
function strip(record: object, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(record).filter(([key]) => !keys.includes(key)));
}

// The fixture holds no worker handles, so their null default matches it: these
// rows prove the default, and main-worker.test.ts proves a version-7 import
// keeps a worker it carries.
test('the fixture states a value other than the default for every grooming, owner, pin and remote key a legacy row drops', () => {
  expect(document.schema_version).toBe(30);
  expect(document.nodes.map((node) => [node.type, node.grooming, node.block_owner])).toEqual([
    ['initiative', null, null],
    ['phase', null, null],
    ['task', 'groomed', null],
    ['task', 'needs_answers', 'others'],
  ]);
  expect(
    document.projects.map((project) => [project.pinned, project.remote, project.briefed]),
  ).toEqual([
    [true, 'github.com/dbtlr/mimir', true],
    [false, null, true],
  ]);
});

test('a current document parses as it was', () => {
  expect(parseTransferDocument(structuredClone(document))).toEqual(document);
});

test.each(legacyVersions)(
  'a version-$version document parses current, defaulting what it lacks',
  ({ nodes, projects, version }) => {
    const legacy = {
      ...structuredClone(document),
      nodes: document.nodes.map((node) => strip(node, nodes)),
      projects: document.projects.map((project) => strip(project, projects)),
      schema_version: version,
    };
    const expected: StoreExport = {
      ...structuredClone(document),
      nodes: document.nodes.map((node) => ({
        ...node,
        ...Object.fromEntries(nodes.map((key) => [key, NODE_DEFAULTS[key](node)])),
      })),
      projects: document.projects.map((project) => ({
        ...project,
        ...Object.fromEntries(projects.map((key) => [key, PROJECT_DEFAULTS[key]])),
      })),
    };
    expect(parseTransferDocument(legacy)).toEqual(expected);
  },
);

test('a blocked task with no owner key takes the owner its upstream implies', () => {
  const input = structuredClone(document);
  const blocked = input.nodes.find((node) => node.hold === 'blocked');
  if (blocked === undefined) {
    throw new Error('the fixture has no blocked task');
  }
  Reflect.deleteProperty(blocked, 'block_owner');
  blocked.upstream = 'OPS-s1';
  const parsed = parseTransferDocument({ ...input, schema_version: 2 }).nodes.find(
    (node) => node.id === blocked.id,
  );
  expect(parsed).toMatchObject({ block_owner: 'others', upstream: 'OPS-s1' });
});

const GUIDANCE = [
  'guidance_changes',
  'guidance_history',
  'guidance_relations',
  'guidance_rules',
] as const;
const GUIDANCE_COUNTERS = ['guidance_change', 'guidance_rule'] as const;

test.each([1, 18, 20])('a version-%i document reads as having no guidance', (version) => {
  const projects = document.projects.map((project) => ({
    ...project,
    counters: strip(project.counters, GUIDANCE_COUNTERS),
  }));
  const older = { ...strip(document, GUIDANCE), projects, schema_version: version };
  expect(parseTransferDocument(older)).toEqual(document);
  // Nor does it state any: a key its version did not have is not read.
  const stray = {
    ...older,
    guidance_rules: [{ id: 'MMR-g1' }],
    projects: document.projects.map((project) => ({
      ...project,
      counters: { ...project.counters, guidance_change: 'x', guidance_rule: 7 },
    })),
  };
  expect(parseTransferDocument(stray)).toEqual(document);
});

const closedChange = (
  seq: number,
  lifecycle: 'approved' | 'declined',
  updated_at: string,
  guidance_number: number | null,
): StoreExport['guidance_changes'][number] => ({
  checks: [],
  created_at: '2026-01-01T00:00:00.000Z',
  drafts: [],
  follow_ups: [],
  guidance_number,
  id: `MMR-c${String(seq)}`,
  lifecycle,
  outcome_reason: lifecycle === 'declined' ? 'No' : null,
  project_key: 'MMR',
  reason: 'r',
  revision: 1,
  seq,
  title: 't',
  updated_at,
});

/** A board whose changes were approved out of sequence, two of them in one millisecond. */
const approvedDocument = (): StoreExport => ({
  ...document,
  guidance_changes: [
    closedChange(1, 'approved', '2026-03-01T00:00:00.000Z', 3),
    closedChange(2, 'approved', '2026-02-01T00:00:00.000Z', 1),
    closedChange(3, 'approved', '2026-02-01T00:00:00.000Z', 2),
    closedChange(4, 'declined', '2026-01-01T00:00:00.000Z', null),
  ],
  projects: document.projects.map((project) => ({
    ...project,
    guidance_number: project.key === 'MMR' ? 3 : 0,
  })),
});

test('a version-21 document reads with no checks, and its approved changes numbered by when they closed', () => {
  const expected = approvedDocument();
  const older = {
    ...expected,
    guidance_changes: expected.guidance_changes.map((row) =>
      strip(row, ['checks', 'follow_ups', 'guidance_number']),
    ),
    projects: expected.projects.map((row) => strip(row, ['guidance_number'])),
    schema_version: 21,
  };
  expect(parseTransferDocument(older)).toEqual(expected);
  // What its version did not have is not read.
  const stray = {
    ...older,
    guidance_changes: older.guidance_changes.map((row) => ({
      ...row,
      checks: 'none',
      guidance_number: 9,
    })),
    projects: older.projects.map((row) => ({ ...row, guidance_number: 'x' })),
  };
  expect(parseTransferDocument(stray)).toEqual(expected);
});

test('a version-22 document reads with no follow-ups, and its checks with no place they ran', () => {
  const [approved, ...rest] = approvedDocument().guidance_changes;
  if (approved === undefined) {
    throw new Error('the board has no approved change');
  }
  const check = {
    caller: null,
    cases: null,
    findings: [],
    finished_at: null,
    guidance_number: 0,
    number: 1,
    revision: 1,
    session: 's',
    snapshot: { drafts: [], reason: 'r', title: 't' },
    started_at: '2026-01-01T00:00:00.000Z',
  };
  const reading = (more: object, linked: object) => ({
    ...approvedDocument(),
    guidance_changes: [{ ...approved, checks: [{ ...check, ...more }], ...linked }, ...rest],
  });
  const whole = { ...approved, checks: [{ ...check, harness: null, host: null }] };
  const expected: StoreExport = { ...approvedDocument(), guidance_changes: [whole, ...rest] };
  const older = {
    ...expected,
    guidance_changes: [
      strip({ ...approved, checks: [check] }, ['follow_ups']),
      ...rest.map((row) => strip(row, ['follow_ups'])),
    ],
    schema_version: 22,
  };
  expect(parseTransferDocument(older)).toEqual(expected);
  // What its version did not have is not read.
  const stray = { ...reading({ harness: 7, host: '' }, { follow_ups: 'x' }), schema_version: 22 };
  expect(parseTransferDocument(stray)).toEqual(expected);
  // The current version must state each.
  for (const [more, at] of [
    [{ host: null }, 'checks.0.harness'],
    [{ harness: null }, 'checks.0.host'],
  ] as const) {
    expect(() => parseTransferDocument(reading(more, {})), at).toThrow(`guidance_changes.0.${at}`);
  }
});

test('a current document must state its checks, follow-ups, and guidance numbers', () => {
  const whole = approvedDocument();
  for (const key of ['checks', 'follow_ups', 'guidance_number'] as const) {
    const guidance_changes = whole.guidance_changes.map((row) => strip(row, [key]));
    expect(() => parseTransferDocument({ ...whole, guidance_changes }), key).toThrow(
      `guidance_changes.0.${key}`,
    );
  }
  const projects = whole.projects.map((row) => strip(row, ['guidance_number']));
  expect(() => parseTransferDocument({ ...whole, projects })).toThrow('projects.0.guidance_number');
});

test('a version-21 document must state its guidance and both counters', () => {
  for (const key of GUIDANCE) {
    expect(() => parseTransferDocument(strip(document, [key])), key).toThrow(key);
  }
  for (const key of GUIDANCE_COUNTERS) {
    const projects = document.projects.map((project) => ({
      ...project,
      counters: strip(project.counters, [key]),
    }));
    expect(() => parseTransferDocument({ ...document, projects }), key).toThrow(
      `projects.0.counters.${key}`,
    );
  }
});

test('a version this binary does not know is refused, never read lossily', () => {
  let refusal: unknown;
  try {
    parseTransferDocument({ ...structuredClone(document), schema_version: 31 });
  } catch (error) {
    refusal = error;
  }
  expect(refusal).toBeInstanceOf(MimirError);
  expect(refusal).toMatchObject({
    hint: 'this binary reads schema versions 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30',
    message: 'unsupported transfer document schema version 31',
  });
});

// An older export can carry a rank on a task outside the rankable set (MMR-700):
// the import clears it, as it releases a terminal hold, so reorder cannot move it.
const outsideRankableSet = [
  { hold: 'none', lifecycle: 'under_review' },
  { hold: 'none', lifecycle: 'staged' },
  { hold: 'blocked', lifecycle: 'todo' },
  { hold: 'parked', lifecycle: 'todo' },
  { hold: 'none', lifecycle: 'done' },
  { hold: 'blocked', lifecycle: 'abandoned' },
] as const;

function rankedTask(lifecycle: string, hold: string): { id: string; input: StoreExport } {
  const input = structuredClone(document);
  const task = input.nodes.find((node) => node.type === 'task' && node.hold === 'blocked');
  if (task === undefined) {
    throw new Error('the fixture has no blocked task');
  }
  const terminal = lifecycle === 'done' || lifecycle === 'abandoned';
  Object.assign(task, {
    block_owner: hold === 'blocked' ? 'you' : null,
    completed_at: terminal ? '2026-09-03T00:00:00.000Z' : null,
    hold,
    hold_reason: hold === 'none' ? null : 'left behind',
    lifecycle,
    rank: 4096,
  });
  return { id: task.id, input };
}

test.each(outsideRankableSet)('a $lifecycle task held $hold imports with rank null', (row) => {
  const { id, input } = rankedTask(row.lifecycle, row.hold);
  const parsed = parseTransferDocument(input).nodes.find((node) => node.id === id);
  expect(parsed).toMatchObject({ rank: null });
});

test('a rankable task keeps its rank', () => {
  const { id, input } = rankedTask('todo', 'none');
  const parsed = parseTransferDocument(input).nodes.find((node) => node.id === id);
  expect(parsed).toMatchObject({ lifecycle: 'todo', rank: 4096 });
});

// A rankable task with no rank imports ranked (MMR-837), appended below its
// project's lowest rank in sequence order as create would place it, so `next`
// and Ready to start count it. The rank comes from the document alone, so a
// resume derives the same one.
function withTasks(
  rows: readonly { lifecycle: 'in_progress' | 'queued' | 'todo'; rank: number | null }[],
): { ids: string[]; input: StoreExport } {
  const base = structuredClone(document);
  const template = base.nodes.find((node) => node.type === 'task' && node.hold === 'blocked');
  const project = base.projects.find((p) => p.key === template?.project_id);
  if (template === undefined || project === undefined) {
    throw new Error('the fixture has no blocked task');
  }
  const added = rows.map((row, index) => {
    const seq = project.counters.node + index + 1;
    const queued = row.lifecycle === 'queued';
    return {
      ...template,
      block_owner: null,
      harness: queued ? 'claude' : template.harness,
      hold: 'none' as const,
      hold_reason: null,
      id: `${project.key}-${String(seq)}`,
      lifecycle: row.lifecycle,
      rank: row.rank,
      seq,
      session: queued ? 'session-1' : template.session,
    };
  });
  project.counters.node += rows.length;
  return {
    ids: added.map((node) => node.id),
    input: { ...base, nodes: [...base.nodes, ...added] },
  };
}

test('rankable tasks with no rank are appended below their project, in sequence order', () => {
  const { ids, input } = withTasks([
    { lifecycle: 'todo', rank: 4096 },
    { lifecycle: 'todo', rank: null },
    { lifecycle: 'queued', rank: null },
    { lifecycle: 'in_progress', rank: null },
  ]);
  const parsed = parseTransferDocument(input);
  const rankOf = (id: string | undefined) => parsed.nodes.find((node) => node.id === id)?.rank;
  expect(ids.map(rankOf)).toEqual([
    4096,
    4096 + RANK_STEP,
    4096 + 2 * RANK_STEP,
    4096 + 3 * RANK_STEP,
  ]);
  // The fixture's own tasks sit outside the rankable set and stay unranked.
  for (const node of document.nodes.filter((n) => n.type === 'task')) {
    expect(rankOf(node.id)).toBeNull();
  }
  // The same document always gives the same ranks, so a resume agrees.
  expect(parseTransferDocument(input)).toEqual(parsed);
});

test('the first unranked task in a project with no rank at all takes one step', () => {
  const { ids, input } = withTasks([{ lifecycle: 'todo', rank: null }]);
  expect(parseTransferDocument(input).nodes.find((node) => node.id === ids[0])).toMatchObject({
    rank: RANK_STEP,
  });
});

test('a task outside the rankable set stays unranked', () => {
  const { id, input } = rankedTask('todo', 'parked');
  const task = input.nodes.find((node) => node.id === id);
  Object.assign(task ?? {}, { rank: null });
  expect(parseTransferDocument(input).nodes.find((node) => node.id === id)).toMatchObject({
    rank: null,
  });
});

// A rank the import would derive past the largest one the stores hold is refused
// before anything is written, naming the project (MMR-837 review): stored, it
// would leave a board whose own export no longer imports.
test('an import refuses unranked tasks it cannot rank within the largest rank', () => {
  const { ids, input } = withTasks([
    { lifecycle: 'todo', rank: MAX_RANK },
    { lifecycle: 'todo', rank: null },
  ]);
  const project = ids[0]?.replace(/-\d+$/, '') ?? '';
  expect(() => parseTransferDocument(input)).toThrow(
    `cannot rank the unranked rankable tasks of project ${project}`,
  );
});

test('a v0.36 board imports work without replaying retired settings or attempts', () => {
  const prior = {
    ...document,
    schema_version: 28,
    workflow_progress: [{ next: 'Check the result', state: 'started' }],
    workflow_revisions: [
      {
        project_key: document.projects[0]!.key,
        revision: 1,
        saved_at: document.exported_at,
        settings: {},
      },
    ],
  };
  expect(parseTransferDocument(prior)).toEqual(document);
});
