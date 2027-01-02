import { beforeAll, expect, test } from 'bun:test';

import type { AgreementRecord } from '@mimir/contract';

import { MimirError } from './errors';
import type { StoreExport } from './export';
import { renderArtifactRef, renderSeedRef } from './ids';
import { createSqliteTestStore } from './store-sqlite/testing';
import { seedWorkingSet } from './testing/conformance';
import { parseTransferDocument } from './transfer-validate';

/**
 * The import parse refuses a malformed transfer document before any record is
 * written (`importSqlStore` parses before it writes a table but its staged
 * artifact bodies), so each fault is a row here, run against the parse alone. Every row corrupts one real
 * exported document and names the field its refusal must carry.
 * `store-conformance.transfer.test.ts` keeps one malformed document per
 * backend, to prove the store refuses it in each mode without a write.
 */

let exported: StoreExport;

beforeAll(async () => {
  const fixture = await createSqliteTestStore();
  try {
    await seedWorkingSet(fixture.store);
    exported = await fixture.store.export();
  } finally {
    await fixture.close();
  }
});

type InvalidCase = {
  name: string;
  change: (document: StoreExport) => unknown;
  field: string;
};

/** The fixture's blocked task closed as `done`, with the given fields patched over it. */
function closeBlockedTask(
  nodes: StoreExport['nodes'],
  patch: Record<string, unknown>,
): StoreExport['nodes'] {
  return nodes.map((node) =>
    node.type === 'task' && node.hold === 'blocked'
      ? Object.assign(structuredClone(node), {
          completed_at: '2026-09-03T00:00:00.000Z',
          lifecycle: 'done',
          rank: null,
          ...patch,
        })
      : node,
  );
}

/** The fixture's first task with the given worker and session fields patched over it. */
function patchFirstTask(
  nodes: StoreExport['nodes'],
  patch: Record<string, unknown>,
): StoreExport['nodes'] {
  const first = nodes.find((node) => node.type === 'task');
  return nodes.map((node) => (node === first ? { ...node, ...patch } : node));
}

const invalidCases: InvalidCase[] = [
  // Every guidance fault is a row of guidance/validate.test.ts; this one proves the wiring.
  {
    change: (d) => ({ ...d, guidance_relations: [{ related_id: 'MMR-g2', rule_id: 'MMR-g1' }] }),
    field: 'MMR-g1 is missing, but is related to MMR-g2',
    name: 'a guidance fault',
  },
  {
    change: (d) => ({
      ...d,
      nodes: d.nodes.map((n) => (n.type === 'task' ? { ...n, hold: null } : n)),
    }),
    field: 'hold',
    name: 'missing task hold',
  },
  {
    change: (d) => ({
      ...d,
      nodes: d.nodes.map((n) => (n.type === 'task' ? { ...n, upstream: 'malformed' } : n)),
    }),
    field: 'upstream',
    name: 'malformed upstream identity',
  },
  {
    change: (d) => ({ ...d, nodes: patchFirst(d.nodes, { parent_id: 'MMR-2' }) }),
    field: 'cycle-parent',
    name: 'parent cycle',
  },
  {
    change: (d) => ({
      ...d,
      edges: [...d.edges, { depends_on_node_id: 'MMR-4', node_id: 'MMR-3' }],
    }),
    field: 'cycle-depends-on',
    name: 'dependency cycle',
  },

  {
    change: (d) => ({
      ...d,
      nodes: d.nodes.map((n) => (n.type === 'task' ? { ...n, lifecycle: null } : n)),
    }),
    field: 'lifecycle',
    name: 'missing task lifecycle',
  },
  {
    change: (d) => ({ ...d, nodes: closeBlockedTask(d.nodes, { hold: null }) }),
    field: 'hold',
    name: 'missing hold on a done task',
  },
  {
    change: (d) => ({
      ...d,
      nodes: closeBlockedTask(d.nodes, { block_owner: 'you', hold: 'none', hold_reason: null }),
    }),
    field: 'block_owner',
    name: 'block owner on an unheld done task',
  },
  {
    change: (d) => ({
      ...d,
      nodes: d.nodes.map((n) =>
        n.type === 'task' &&
        n.hold === 'none' &&
        n.lifecycle !== 'done' &&
        n.lifecycle !== 'abandoned'
          ? { ...n, hold_reason: 'stray' }
          : n,
      ),
    }),
    field: 'hold_reason',
    name: 'hold reason on an unheld open task',
  },
  {
    change: (d) => ({ ...d, nodes: patchFirst(d.nodes, { grooming: 'groomed' }) }),
    field: 'grooming',
    name: 'grooming on container',
  },
  {
    change: (d) => ({
      ...d,
      nodes: d.nodes.map((n) => (n.type === 'task' ? { ...n, grooming: 'half_groomed' } : n)),
    }),
    field: 'grooming',
    name: 'off-enum grooming',
  },
  {
    change: (d) => ({ ...d, nodes: patchFirst(d.nodes, { block_owner: 'you' }) }),
    field: 'block_owner',
    name: 'block owner on container',
  },
  {
    change: (d) => ({
      ...d,
      nodes: d.nodes.map((n) =>
        n.type === 'task' && n.hold === 'none' ? { ...n, block_owner: 'you' } : n,
      ),
    }),
    field: 'block_owner',
    name: 'block owner on a task that is not blocked',
  },
  {
    change: (d) => ({
      ...d,
      nodes: d.nodes.map((n) =>
        n.type === 'task' && n.hold === 'blocked' ? { ...n, block_owner: 'everyone' } : n,
      ),
    }),
    field: 'block_owner',
    name: 'off-enum block owner',
  },
  {
    change: (d) => ({ ...d, nodes: patchFirst(d.nodes, { lifecycle: 'done' }) }),
    field: 'lifecycle',
    name: 'task field on container',
  },
  {
    change: (d) => ({ ...d, nodes: patchFirst(d.nodes, { description: 'lost text' }) }),
    field: 'description',
    name: 'description in node metadata',
  },
  {
    change: (d) => ({
      ...d,
      bodySections: [
        { description: 'lost text', next: { present: false, text: null }, stem: 'MMR' },
      ],
    }),
    field: 'description',
    name: 'project body description',
  },
  {
    change: (d) => ({
      ...d,
      bodySections: [{ next: { present: false, text: 'lost text' }, stem: 'MMR' }],
    }),
    field: 'next',
    name: 'absent Next with text',
  },
  {
    change: (d) => ({
      ...d,
      scratchpads: d.scratchpads.map((p) => ({
        ...p,
        agenda: patchFirst(p.agenda, { reason: 'lost reason' }),
      })),
    }),
    field: 'agenda',
    name: 'agenda reason outside superseded state',
  },
  {
    change: (d) => ({
      ...d,
      scratchpads: d.scratchpads.map((p) => ({
        ...p,
        agenda: patchFirst(p.agenda, { number: 0 }),
      })),
    }),
    field: 'agenda',
    name: 'agenda sequence',
  },
  {
    change: (d) => ({
      ...d,
      scratchpads: d.scratchpads.map((p) => ({
        ...p,
        agenda: patchFirst(p.agenda, { content: ' ' }),
      })),
    }),
    field: 'agenda item 1 is blank',
    name: 'blank agenda item',
  },
  {
    change: (d) => ({
      ...d,
      scratchpads: d.scratchpads.map((p) => ({
        ...p,
        journal: patchFirst(p.journal, { number: 2 }),
      })),
    }),
    field: 'journal entry 1 is numbered 2',
    name: 'journal sequence',
  },
  {
    change: (d) => ({
      ...d,
      scratchpads: d.scratchpads.map((p) => ({
        ...p,
        journal: patchFirst(p.journal, { at: 'yesterday' }),
      })),
    }),
    field: 'journal entry 1 must carry a canonical instant',
    name: 'journal timestamp',
  },
  {
    change: (d) => ({
      ...d,
      scratchpads: d.scratchpads.map((p) => ({
        ...p,
        journal: patchFirst(p.journal, { content: '\n' }),
      })),
    }),
    field: 'journal entry 1 is blank',
    name: 'blank journal entry',
  },
  {
    change: (d) => ({ ...d, scratchpads: patchFirst(d.scratchpads, { discardedAt: 'yesterday' }) }),
    field: 'discardedAt',
    name: 'discard timestamp',
  },
  {
    change: (d) => ({ ...d, scratchpads: patchFirst(d.scratchpads, { discardReason: 'why' }) }),
    field: 'discardReason',
    name: 'discard reason on a live scratchpad',
  },
  {
    change: (d) => ({
      ...d,
      scratchpads: patchFirst(d.scratchpads, {
        discardReason: ' ',
        discardedAt: '2026-09-02T00:00:00.000Z',
      }),
    }),
    field: 'discardReason',
    name: 'blank discard reason',
  },
  {
    change: (d) => ({
      ...d,
      scratchpads: patchFirst(d.scratchpads, {
        discardedAt: '2026-09-02T00:00:00.000Z',
        freezingAt: '2026-09-02T00:00:00.000Z',
      }),
    }),
    field: 'freezingAt',
    name: 'discarded scratchpad that is also freezing',
  },
  {
    change: (d) => ({ ...d, scratchpads: patchFirst(d.scratchpads, { createdAt: '' }) }),
    field: 'createdAt',
    name: 'scratchpad timestamp',
  },

  {
    change: (document) => Object.assign(document, { nodes: null }),
    field: 'nodes',
    name: 'missing collection',
  },
  {
    change: (document) => ({
      ...document,
      nodes: document.nodes.map((node) => ({ ...node, title: undefined })),
    }),
    field: 'title',
    name: 'missing required field',
  },
  {
    change: (document) => ({
      ...document,
      nodes: document.nodes.map((node) =>
        node.type === 'task' ? { ...node, priority: 'p9' } : node,
      ),
    }),
    field: 'priority',
    name: 'off-enum priority',
  },
  {
    change: (document) => ({
      ...document,
      nodes: document.nodes.map((node) =>
        node.type === 'task' ? { ...node, parent_id: 'MMR-999' } : node,
      ),
    }),
    field: 'parent_id',
    name: 'missing parent',
  },
  {
    change: (d) => ({ ...d, projects: patchFirst(d.projects, { key: '../bad' }) }),
    field: 'key',
    name: 'invalid project key',
  },
  {
    change: (d) => ({ ...d, nodes: patchFirst(d.nodes, { seq: 900 }) }),
    field: 'identity',
    name: 'inconsistent node identity',
  },
  {
    change: (d) => ({ ...d, nodes: patchFirst(d.nodes, { id: 'LOST-1', project_id: 'LOST' }) }),
    field: 'project_id',
    name: 'missing node owner',
  },
  {
    change: (d) => ({
      ...d,
      nodes: d.nodes.map((n) =>
        n.type === 'task' ? { ...n, id: `OPS-${n.seq}`, project_id: 'OPS' } : n,
      ),
    }),
    field: 'parent_id',
    name: 'cross-project parent',
  },
  {
    change: (d) => ({ ...d, edges: [{ depends_on_node_id: 'MMR-3', node_id: 'MMR-999' }] }),
    field: 'edge.node_id',
    name: 'missing edge source',
  },
  {
    change: (d) => ({ ...d, edges: [{ depends_on_node_id: 'MMR-999', node_id: 'MMR-3' }] }),
    field: 'depends_on_node_id',
    name: 'missing edge target',
  },
  {
    change: (d) => ({ ...d, edges: [{ depends_on_node_id: 'MMR-3', node_id: 'MMR-3' }] }),
    field: 'depends on itself',
    name: 'self dependency',
  },
  {
    change: (d) => ({ ...d, annotations: patchFirst(d.annotations, { node_id: 'MMR-999' }) }),
    field: 'annotation.node_id',
    name: 'missing annotation owner',
  },
  {
    change: (d) => ({ ...d, artifacts: patchFirst(d.artifacts, { key: 'LOST' }) }),
    field: '.key',
    name: 'missing artifact owner',
  },
  {
    change: (d) => ({ ...d, artifacts: patchFirst(d.artifacts, { links: ['MMR-999'] }) }),
    field: '.links',
    name: 'missing artifact link',
  },
  {
    change: (d) => ({ ...d, artifacts: patchFirst(d.artifacts, { key: 'OPS', links: ['MMR-3'] }) }),
    field: '.links',
    name: 'cross-project artifact link',
  },
  {
    change: (d) => ({ ...d, seeds: patchFirst(d.seeds, { key: 'LOST' }) }),
    field: '.key',
    name: 'missing seed owner',
  },
  {
    change: (d) => ({ ...d, seeds: patchFirst(d.seeds, { spawned: ['MMR-999'] }) }),
    field: '.spawned',
    name: 'missing spawned node',
  },
  {
    change: (d) => ({ ...d, scratchpads: patchFirst(d.scratchpads, { project: 'LOST' }) }),
    field: '.project',
    name: 'missing scratchpad owner',
  },
  {
    change: (d) => ({ ...d, scratchpads: patchFirst(d.scratchpads, { anchors: ['MMR-999'] }) }),
    field: '.anchors',
    name: 'missing scratchpad anchor',
  },
  {
    change: (d) => ({ ...d, tags: [{ entity_id: 'MMR-999', entity_type: 'node', tag: 'lost' }] }),
    field: 'tag.entity_id',
    name: 'missing node tag owner',
  },
  {
    change: (d) => ({ ...d, tags: [{ entity_id: 'LOST', entity_type: 'project', tag: 'lost' }] }),
    field: 'tag.entity_id',
    name: 'missing project tag owner',
  },
  {
    change: (d) => ({
      ...d,
      tags: [{ entity_id: 'MMR-a1', entity_type: 'artifact', tag: 'lost' }],
    }),
    field: 'entity_type',
    name: 'artifact tag in wrong collection',
  },
  {
    change: (d) => ({ ...d, tags: [{ entity_id: 'MMR-3', entity_type: 'node', tag: 'a,b' }] }),
    field: 'comma',
    name: 'node tag holding a comma',
  },
  {
    change: (d) => ({ ...d, tags: [{ entity_id: 'MMR', entity_type: 'project', tag: 'a,b' }] }),
    field: 'comma',
    name: 'project tag holding a comma',
  },
  {
    change: (d) => ({ ...d, artifacts: patchFirst(d.artifacts, { tags: ['a,b'] }) }),
    field: 'artifact MMR-a1 tag',
    name: 'artifact tag holding a comma',
  },
  {
    change: (d) => ({ ...d, tags: [{ entity_id: 'MMR-3', entity_type: 'node', tag: ' ' }] }),
    field: "tag on MMR-3: a tag can't be empty or only whitespace",
    name: 'node tag of only whitespace',
  },
  {
    change: (d) => ({ ...d, tags: [{ entity_id: 'MMR', entity_type: 'project', tag: '' }] }),
    field: "tag on MMR: a tag can't be empty or only whitespace",
    name: 'empty project tag',
  },
  {
    change: (d) => ({ ...d, artifacts: patchFirst(d.artifacts, { tags: ['\t\n'] }) }),
    field: "artifact MMR-a1 tag: a tag can't be empty or only whitespace",
    name: 'artifact tag of only whitespace',
  },
  {
    change: (d) => ({ ...d, bodySections: patchFirst(d.bodySections, { stem: 'MMR-999' }) }),
    field: 'bodySections.stem',
    name: 'missing body owner',
  },
  {
    change: (d) => ({ ...d, bodySections: [...d.bodySections, ...d.bodySections] }),
    field: 'bodySections claims',
    name: 'duplicate body owner',
  },
  {
    change: (d) => ({
      ...d,
      transitions: [
        { at: '', from_value: null, kind: 'lifecycle', node_id: 'MMR-999', to_value: 'todo' },
      ],
    }),
    field: 'transition.node_id',
    name: 'missing history owner',
  },
  {
    change: (d) => ({
      ...d,
      transitions: [
        {
          at: '',
          from_value: null,
          kind: 'lifecycle',
          node_id: 'MMR-3',
          project_id: 'MMR',
          to_value: 'todo',
        },
      ],
    }),
    field: 'exactly one',
    name: 'two history owners',
  },
  {
    change: (d) => ({
      ...d,
      transitions: [{ at: '', from_value: null, kind: 'lifecycle', to_value: 'todo' }],
    }),
    field: 'exactly one',
    name: 'no history owner',
  },
  {
    change: (d) => ({
      ...d,
      transitions: [
        { at: '', from_value: '{}', kind: 'assignment', project_id: 'MMR', to_value: '{}' },
      ],
    }),
    field: 'assignment transition must reference a node',
    name: 'assignment history on a project',
  },
  ...['type', 'lifecycle', 'hold', 'size'].map((field): InvalidCase => ({
    change: (d) => ({ ...d, nodes: patchFirst(d.nodes, { [field]: 'invalid' }) }),
    field,
    name: `off-enum node ${field}`,
  })),
  ...['kind', 'lifecycle'].map((field): InvalidCase => ({
    change: (d) => ({ ...d, seeds: patchFirst(d.seeds, { [field]: 'invalid' }) }),
    field,
    name: `off-enum seed ${field}`,
  })),
  {
    change: (d) => ({ ...d, transitions: patchFirst(d.transitions, { kind: 'invalid' }) }),
    field: 'kind',
    name: 'off-enum history kind',
  },
  {
    change: (d) => ({
      ...d,
      seeds: d.seeds.map((s) => ({ ...s, history: patchFirst(s.history, { kind: 'invalid' }) })),
    }),
    field: 'kind',
    name: 'off-enum seed history kind',
  },
  {
    change: (d) => ({
      ...d,
      seeds: d.seeds.map((s) => ({
        ...s,
        history: patchFirst(s.history, { from: '{}', kind: 'assignment', to: '{}' }),
      })),
    }),
    field: 'seeds.0.history.0.kind',
    name: 'assignment kind in seed history',
  },
  {
    change: (d) => ({
      ...d,
      scratchpads: d.scratchpads.map((s) => ({
        ...s,
        agenda: patchFirst(s.agenda, { state: 'invalid' }),
      })),
    }),
    field: 'state',
    name: 'off-enum agenda state',
  },
  {
    change: (d) => ({ ...d, artifacts: patchFirst(d.artifacts, { seq: 2147483648 }) }),
    field: 'seq',
    name: 'integer overflow',
  },
];

// The main and worker rules (MMR-568): a worker needs its own nonblank session
// under a nonblank main one, and a worker that is the main agent again (one
// session, and no two known providers that differ) is refused, not collapsed.
const workerCases: InvalidCase[] = [
  {
    change: (d) => ({
      ...d,
      nodes: patchFirstTask(d.nodes, { worker_harness: null, worker_session: ' ' }),
    }),
    field: 'worker_session must be nonblank',
    name: 'blank worker session',
  },
  {
    change: (d) => ({
      ...d,
      nodes: patchFirstTask(d.nodes, { worker_harness: 'claude', worker_session: null }),
    }),
    field: 'worker_harness requires a nonblank worker_session',
    name: 'worker provider without a worker session',
  },
  {
    change: (d) => ({
      ...d,
      nodes: patchFirstTask(d.nodes, { session: null, worker_session: 'worker' }),
    }),
    field: 'worker_session requires a nonblank main session',
    name: 'worker session without a main session',
  },
  {
    change: (d) => ({
      ...d,
      nodes: patchFirstTask(d.nodes, {
        harness: 'codex',
        session: 'same',
        worker_harness: ' \t ',
        worker_session: 'same',
      }),
    }),
    field: 'duplicates the main session',
    name: 'worker on the main session with a blank provider',
  },
  {
    change: (d) => ({
      ...d,
      nodes: patchFirstTask(d.nodes, {
        harness: 'codex',
        session: 'same',
        worker_harness: null,
        worker_session: 'same',
      }),
    }),
    field: 'duplicates the main session',
    name: 'worker on the main session with no provider',
  },
  ...(['', '\t '] as const).map((harness): InvalidCase => ({
    change: (d) => ({
      ...d,
      nodes: patchFirstTask(d.nodes, {
        harness,
        session: 'same',
        worker_harness: 'codex',
        worker_session: 'same',
      }),
    }),
    field: 'duplicates the main session',
    name: `worker on the main session under the blank main provider ${JSON.stringify(harness)}`,
  })),
  {
    change: (d) => ({
      ...d,
      nodes: patchFirstTask(d.nodes, {
        harness: ' codex ',
        session: 'same',
        worker_harness: 'codex',
        worker_session: 'same',
      }),
    }),
    field: 'duplicates the main session',
    name: 'worker on the main session with the same provider, padded',
  },
];

/** The refusal text (summary plus hint) of a parse that must refuse. */
function parseRefusal(input: unknown): string {
  try {
    parseTransferDocument(input);
  } catch (error) {
    if (error instanceof MimirError) {
      return `${error.message} — ${error.hint ?? ''}`;
    }
    throw error;
  }
  throw new Error('expected the parse to refuse, but it accepted');
}

test('a version-19 document, written before discards, parses with each pad live', () => {
  const scratchpads = exported.scratchpads.map(
    ({ discardReason: _reason, discardedAt: _at, ...pad }) => pad,
  );
  const parsed = parseTransferDocument({ ...exported, schema_version: 19, scratchpads });
  expect(parsed.scratchpads).toEqual(exported.scratchpads);
});

test('the unmodified fixture parses', () => {
  expect(() => parseTransferDocument(structuredClone(exported))).not.toThrow();
});

test.each([...invalidCases, ...workerCases])('$name is refused, naming $field', (scenario) => {
  const refusal = parseRefusal(scenario.change(structuredClone(exported)));
  expect(refusal).toContain(scenario.field);
  expect(refusal).toContain('invalid transfer document');
});

test('a document claiming one identity twice is refused, naming the identity', () => {
  const input = structuredClone(exported);
  const [first] = input.artifacts;
  if (first === undefined) {
    throw new Error('the fixture must export at least one artifact');
  }
  const refusal = parseRefusal({
    ...input,
    artifacts: [...input.artifacts, { ...first, title: 'Impostor' }],
  });
  expect(refusal).toContain('claims one identity twice');
  expect(refusal).toContain('MMR-a1');
});

test('a worker on the main session parses when two known providers differ', () => {
  const input = structuredClone(exported);
  const nodes = patchFirstTask(input.nodes, {
    harness: 'codex',
    session: 'same',
    worker_harness: 'claude',
    worker_session: 'same',
  });
  const parsed = parseTransferDocument({ ...input, nodes });
  expect(parsed.nodes.find((node) => node.worker_session === 'same')).toMatchObject({
    harness: 'codex',
    worker_harness: 'claude',
  });
});

test('a padded upstream an earlier release stored reads as its canonical seed id', () => {
  const input = structuredClone(exported);
  const nodes = patchFirstTask(input.nodes, { upstream: 'XYZ-s01' });
  const parsed = parseTransferDocument({ ...input, nodes });
  const first = nodes.find((node) => node.upstream === 'XYZ-s01');
  expect(parsed.nodes.find((node) => node.id === first?.id)?.upstream).toBe('XYZ-s1');
});

/** Corrupt a real exported record without claiming the result is a typed record. */
function patchFirst(rows: readonly object[], patch: Record<string, unknown>): unknown[] {
  if (rows.length === 0) {
    throw new Error('the fixture must contain a record to corrupt');
  }
  return rows.map((row, index) => (index === 0 ? { ...row, ...patch } : row));
}

test('a padded tag reads as the tag a write stores, kept once per record (MMR-995)', () => {
  const input = structuredClone(exported);
  const [artifact] = input.artifacts;
  if (artifact === undefined) {
    throw new Error('the fixture must export at least one artifact');
  }
  const parsed = parseTransferDocument({
    ...input,
    artifacts: patchFirst(input.artifacts, { tags: [' zeta', ...artifact.tags, ' spec '] }),
    tags: [
      { entity_id: 'MMR', entity_type: 'project', tag: ' core ' },
      { entity_id: 'MMR', entity_type: 'project', tag: 'core' },
      { entity_id: 'MMR', entity_type: 'project', tag: ' two words' },
    ],
  });
  expect(parsed.tags.map((row) => row.tag)).toEqual(['core', 'two words']);
  expect(parsed.artifacts[0]?.tags).toEqual(['Draft', 'api', 'spec', 'zeta']);
});

test.each([
  ['seeds', 'seed', renderSeedRef],
  ['artifacts', 'artifact', renderArtifactRef],
] as const)(
  'a NUL in a %s title names the record id, not its project key',
  (table, _kind, render) => {
    const rows = structuredClone([...exported[table]]);
    const [first] = rows;
    if (first === undefined) {
      throw new Error(`the fixture holds no ${table}`);
    }
    rows[0] = { ...first, title: 'bad\u0000title' };
    const refusal = parseRefusal({ ...structuredClone(exported), [table]: rows });
    expect(refusal).toContain(`${table} ${render(first)} title contains a NUL character`);
  },
);

const AT = '2026-09-01T00:00:00.000Z';
const CUT = 'Party 🎉'.slice(0, 7);

test.each([
  [
    'delivery_findings',
    { created_at: AT, delivery: 'MMR-d1', kind: 'limitation', number: 1, reason: null, text: CUT },
    'delivery_findings MMR-d1 text',
  ],
  [
    'delivery_follow_ups',
    { delivery: 'MMR-d1', linked_at: AT, seed: null, task: CUT, unlinked_at: null },
    'delivery_follow_ups MMR-d1 task',
  ],
  [
    'guidance_history',
    {
      at: AT,
      caller: null,
      change_id: 'MMR-c1',
      from_value: null,
      kind: 'lifecycle',
      reason: CUT,
      rule_id: null,
      session: null,
      to_value: 'withdrawn',
    },
    'guidance_history MMR-c1 reason',
  ],
  [
    'guidance_history',
    {
      at: AT,
      caller: null,
      change_id: null,
      from_value: null,
      kind: 'field',
      reason: CUT,
      rule_id: 'MMR-g1',
      session: null,
      to_value: 'a',
    },
    'guidance_history MMR-g1 reason',
  ],
  [
    'guidance_relations',
    { related_id: CUT, rule_id: 'MMR-g1' },
    'guidance_relations MMR-g1 related_id',
  ],
  [
    'transitions',
    {
      at: AT,
      caller: null,
      from_value: null,
      kind: 'archive',
      project_id: 'MMR',
      reason: CUT,
      to_value: 'archived',
    },
    'transitions MMR reason',
  ],
])('half a character in a row of %s names the record that owns it: %#', (table, row, where) => {
  expect(parseRefusal({ ...structuredClone(exported), [table]: [row] })).toContain(
    `${where} contains half a character (an unpaired UTF-16 surrogate)`,
  );
});

test('a record whose own id holds half a character is named by its position', () => {
  const [first, ...rest] = structuredClone([...exported.nodes]);
  expect(
    parseRefusal({ ...structuredClone(exported), nodes: [{ ...first, id: CUT }, ...rest] }),
  ).toContain('nodes row 0 id contains half a character');
});

const firstTask = {
  authorized: true,
  description: 'Approved text',
  id: 'MMR-3',
  title: 'Previously',
};
const secondTask = { authorized: false, description: null, id: 'MMR-4', title: 'Other' };
const approval: AgreementRecord = {
  action: 'approve',
  at: '2026-12-21T00:00:00.000Z',
  caller: 'device:laptop',
  delivery: null,
  members: [firstTask, secondTask],
  merge_by: 'operator',
  method: 'squash',
  number: 1,
  project: 'MMR',
  reply: 'Start the first',
  summary: null,
  target: 'main',
  terms: 'Run both tests',
  time_cap_minutes: null,
};
const delegated: AgreementRecord = {
  ...approval,
  action: 'delegate',
  merge_by: 'agent',
  number: 2,
  reply: 'You merge',
};
const authorized: AgreementRecord = {
  ...delegated,
  action: 'authorize',
  members: [firstTask, { ...secondTask, authorized: true }],
  number: 3,
  reply: 'Both can start',
};
const refreshed: AgreementRecord = {
  ...approval,
  caller: 'console',
  member_only: secondTask.id,
  members: [firstTask, { ...secondTask, authorized: true, title: 'Revised' }],
  number: 2,
  reply: 'Approve the revised task and begin.',
};

test.each([25, 26])(
  'version %i accepts full agreements and refuses a member-only answer',
  (version) => {
    const legacy = { ...exported, schema_version: version };
    expect(parseTransferDocument({ ...legacy, agreements: [approval] }).agreements).toEqual([
      approval,
    ]);
    expect(() => parseTransferDocument({ ...legacy, agreements: [approval, refreshed] })).toThrow(
      'agreement',
    );
  },
);

test('an older format cannot supply agreements and a current document must state them', () => {
  const { agreements: _agreements, ...rest } = exported;
  expect(
    parseTransferDocument({ ...rest, agreements: [approval], schema_version: 24 }).agreements,
  ).toEqual([]);
  expect(() => parseTransferDocument(rest)).toThrow('agreements');
  const agreements: AgreementRecord[] = [
    delegated,
    approval,
    authorized,
    { ...authorized, action: 'revoke', merge_by: 'operator', number: 4 },
  ];
  expect(parseTransferDocument({ ...rest, agreements }).agreements).toEqual(agreements);
});

test('a member approval holds a delegated merge through later permissions and another refresh', () => {
  const agreements: AgreementRecord[] = [
    { ...approval, merge_by: 'agent' },
    refreshed,
    { ...refreshed, action: 'authorize', caller: 'device:laptop', number: 3 },
    { ...refreshed, action: 'revoke', number: 4 },
    { ...refreshed, member_only: firstTask.id, number: 5 },
  ];
  expect(parseTransferDocument({ ...exported, agreements }).agreements).toEqual(agreements);
});

test.each([
  ['a member approval without a prior group', [{ ...refreshed, number: 1 }]],
  [
    'a full approval hiding a member',
    [{ ...approval, members: [{ ...firstTask, superseded: true }, secondTask] }],
  ],
  [
    'a member with no separate answer marked superseded',
    [
      approval,
      {
        ...refreshed,
        members: [{ ...firstTask, superseded: true }, refreshed.members[1]],
      },
    ],
  ],
  ['a member approval by a device', [approval, { ...refreshed, caller: 'device:laptop' }]],
  ['a member approval outside the group', [approval, { ...refreshed, member_only: 'MMR-98' }]],
  [
    'a member approval for a solo task',
    [
      { ...approval, members: [secondTask] },
      { ...refreshed, members: [secondTask] },
    ],
  ],
  ['a member approval switching target', [approval, { ...refreshed, target: 'stable' }]],
  [
    'a member approval changing another task',
    [approval, { ...refreshed, member_only: firstTask.id }],
  ],
  ['a member approval shrinking the group', [approval, { ...refreshed, members: [secondTask] }]],
  [
    'a member approval reordering the group',
    [approval, { ...refreshed, members: [secondTask, firstTask] }],
  ],
  ['a member approval delegating merge', [approval, { ...refreshed, merge_by: 'agent' }]],
  [
    'a later delegation of a member approval',
    [approval, refreshed, { ...refreshed, action: 'delegate', merge_by: 'agent', number: 3 }],
  ],
  [
    'a permission dropping member scope',
    [
      approval,
      refreshed,
      { ...approval, action: 'authorize', members: refreshed.members, number: 3 },
    ],
  ],
  ['a remote caller', [{ ...approval, caller: 'grant:ci' }]],
  ['an unsigned caller', [{ ...approval, caller: null }]],
  ['an unnamed device', [{ ...approval, caller: 'device:' }]],
  ['an agent run', [{ ...approval, caller: 'agent-run' }]],
  ['a missing task', [{ ...approval, members: [{ ...firstTask, id: 'MMR-98' }] }]],
  ['a container', [{ ...approval, members: [{ ...firstTask, id: 'MMR-1' }] }]],
  ['a cross-project task', [{ ...approval, project: 'OPS' }]],
  ['a repeated member', [{ ...approval, members: [firstTask, firstTask] }]],
  ['a dangling delivery', [{ ...approval, delivery: 'MMR-d8' }]],
  ['a noncanonical time', [{ ...approval, at: '2026-12-21T00:00:00Z' }]],
  ['blank terms', [{ ...approval, terms: ' ' }]],
  ['a gap', [approval, { ...delegated, number: 3 }]],
  ['a repeated number', [approval, approval]],
  ['a delegation with no approval', [{ ...delegated, number: 1 }]],
  ['a reordered group', [approval, { ...delegated, members: [secondTask, firstTask] }]],
  [
    'a changed title',
    [approval, { ...delegated, members: [{ ...firstTask, title: 'Other' }, secondTask] }],
  ],
  ['a changed target', [approval, { ...delegated, target: 'stable' }]],
  ['an implicit go-ahead', [approval, { ...delegated, members: authorized.members }]],
  ['an implicit delegation', [approval, { ...authorized, number: 2 }]],
  [
    'a lost permission',
    [
      approval,
      delegated,
      {
        ...authorized,
        members: [
          { ...firstTask, authorized: false },
          { ...secondTask, authorized: true },
        ],
      },
    ],
  ],
  [
    'a revocation that keeps delegation',
    [approval, delegated, { ...delegated, action: 'revoke', number: 3 }],
  ],
  [
    'an amendment to a superseded group',
    [approval, { ...approval, members: [secondTask], number: 2 }, { ...delegated, number: 3 }],
  ],
] as const)('import refuses %s in an agreement', (_name, agreements) => {
  expect(() => parseTransferDocument({ ...exported, agreements })).toThrow('agreement');
});

test('import keeps legacy merge plans strict and rejects contradictory permissions', () => {
  const local = { ...approval, members: [firstTask], merge_by: null, method: null, target: null };
  const data = { ...exported, agreements: [local] };
  expect(parseTransferDocument(data).agreements).toEqual([local]);
  expect(() => parseTransferDocument({ ...data, schema_version: 29 })).toThrow('agreement');
  expect(
    parseTransferDocument({ ...exported, agreements: [approval], schema_version: 29 }).agreements,
  ).toEqual([approval]);
  for (const record of [
    { ...local, merge_by: 'operator' },
    { ...local, method: 'merge' },
    { ...local, merge_by: 'agent', target: 'main' },
    { ...local, members: approval.members },
  ]) {
    expect(() => parseTransferDocument({ ...exported, agreements: [record] })).toThrow('agreement');
  }
});
