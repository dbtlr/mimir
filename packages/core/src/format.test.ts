import { describe, expect, test } from 'bun:test';

import type { NodeView, SeedView, SetResult } from '@mimir/contract';
import { parseJson } from '@mimir/helpers';

import {
  formatNodeJson,
  formatSetJson,
  formatSetJsonl,
  overviewScratchpadToWire,
  seedToWire,
} from './format';

test('overview Scratchpad wire projection uses public linked-work and timestamp fields', () => {
  expect(
    overviewScratchpadToWire({
      delivery: null,
      id: '00000000-0000-4000-8000-000000000001',
      linkedWork: ['MMR-331'],
      openAgenda: 2,
      project: 'MMR',
      state: 'freezing',
      title: 'surface Scratchpads',
      updatedAt: '2026-08-03T00:00:00.000Z',
    }),
  ).toEqual({
    delivery: null,
    id: '00000000-0000-4000-8000-000000000001',
    linked_work: ['MMR-331'],
    open_agenda: 2,
    project: 'MMR',
    state: 'freezing',
    title: 'surface Scratchpads',
    updated_at: '2026-08-03T00:00:00.000Z',
  });
});

const seedView = (over: Partial<SeedView> = {}): SeedView => ({
  createdAt: '2026-07-01T00:00:00.000Z',
  id: 'MMR-s1',
  kind: 'idea',
  lifecycle: 'new',
  project: 'MMR',
  readyToResolve: false,
  requester: null,
  spawned: [],
  title: 'a seed',
  updatedAt: '2026-07-01T00:00:00.000Z',
  ...over,
});

const task = (id: string, over: Partial<NodeView> = {}): NodeView => ({
  completedAt: null,
  createdAt: '2026-06-05T00:00:00.000Z',
  description: null,
  externalRef: null,
  hold: 'none',
  holdReason: null,
  id,
  lifecycle: 'todo',
  parent: 'MMR-1',
  priority: 'p1',
  size: null,
  status: 'ready',
  title: `title ${id}`,
  type: 'task',
  updatedAt: '2026-06-05T00:00:00.000Z',
  ...over,
});

/** A task's `json` object, with `over` on the task. */
const taskJson = (over: Partial<NodeView>) =>
  parseJson<Record<string, unknown>>(formatNodeJson(task('MMR-4', over)));

const set = (items: NodeView[]): SetResult<NodeView> => ({
  items,
  returned: items.length,
  startsAt: 0,
  total: items.length,
});

describe('formatNodeJson deps facet', () => {
  test('awaiting_on rides the wire with via provenance (snake_case)', () => {
    const view = task('MMR-5', {
      deps: {
        awaitingOn: [{ id: 'MMR-2', status: 'in_progress', title: 'Phase 1', via: 'MMR-3' }],
        blocking: [],
        dependsOn: [],
      },
      status: 'awaiting',
    });
    const parsed = parseJson<{
      deps: { awaiting_on: { id: string; status?: string; title?: string; via?: string }[] };
    }>(formatNodeJson(view));
    expect(parsed.deps.awaiting_on).toEqual([
      { id: 'MMR-2', status: 'in_progress', title: 'Phase 1', via: 'MMR-3' },
    ]);
  });
});

describe('formatSetJson', () => {
  test('count-led envelope with the unit key and snake_case fields', () => {
    const parsed = parseJson<{
      total: number;
      returned: number;
      starts_at: number;
      tasks: { id: string; hold_reason: string }[];
    }>(formatSetJson(set([task('MMR-2', { holdReason: 'x' })])));
    expect(parsed.total).toBe(1);
    expect(parsed.starts_at).toBe(0);
    expect(parsed.tasks[0]?.id).toBe('MMR-2');
    expect(parsed.tasks[0]?.hold_reason).toBe('x'); // camelCase DTO -> snake_case wire
  });

  test('unit key is configurable', () => {
    const parsed = parseJson<Record<string, unknown>>(formatSetJson(set([]), 'nodes'));
    expect(parsed.nodes).toEqual([]);
  });
});

describe('formatSetJsonl', () => {
  test('one object per line, no wrapper', () => {
    const lines = formatSetJsonl([task('MMR-2'), task('MMR-3')]).split('\n');
    expect(lines).toHaveLength(2);
    expect(parseJson<{ id: string }>(lines[0] ?? '{}').id).toBe('MMR-2');
  });
});

describe('formatNodeJson', () => {
  test('bare object (no set wrapper), only defined fields', () => {
    const parsed = parseJson<Record<string, unknown>>(
      formatNodeJson(task('MMR-2', { externalRef: 'gh#9' })),
    );
    expect(parsed.id).toBe('MMR-2');
    expect(parsed.external_ref).toBe('gh#9');
    expect('total' in parsed).toBe(false);
  });

  test('upstream rides the task wire like external_ref: set, or null when unset', () => {
    const withUpstream = parseJson<Record<string, unknown>>(
      formatNodeJson(task('MMR-2', { upstream: 'NRN-s3' })),
    );
    expect(withUpstream.upstream).toBe('NRN-s3');

    // buildNodeView assigns the model's `string | null` — a task without an
    // upstream serializes `upstream: null`, present like `external_ref`.
    const unset = parseJson<Record<string, unknown>>(
      formatNodeJson(task('MMR-3', { upstream: null })),
    );
    expect(unset.upstream).toBeNull();
  });

  test('abandon_reason rides the wire when the facet set it, null included, and is absent otherwise (MMR-849)', () => {
    expect(taskJson({ abandonReason: 'superseded' }).abandon_reason).toBe('superseded');
    expect(taskJson({ abandonReason: null }).abandon_reason).toBeNull();
    expect('abandon_reason' in taskJson({})).toBe(false);
  });

  test('phase omits task-only fields, includes target', () => {
    const phase: NodeView = {
      createdAt: '2026-06-05T00:00:00.000Z',
      description: null,
      id: 'MMR-1',
      parent: null,
      status: 'ready',
      target: 'ship',
      title: 'ph',
      type: 'phase',
      updatedAt: '2026-06-05T00:00:00.000Z',
    };
    const parsed = parseJson<Record<string, unknown>>(formatNodeJson(phase));
    expect(parsed.target).toBe('ship');
    expect('priority' in parsed).toBe(false);
    expect('hold' in parsed).toBe(false);
    expect('upstream' in parsed).toBe(false);
  });

  test('a project carries its seed tally as seed_counts when the facet was read (MMR-787)', () => {
    const project: NodeView = {
      createdAt: '2026-06-05T00:00:00.000Z',
      description: null,
      id: 'MMR',
      parent: null,
      seedCounts: { open: 2, total: 3 },
      status: 'ready',
      title: 'Mimir',
      type: 'project',
      updatedAt: '2026-06-05T00:00:00.000Z',
    };
    const parsed = parseJson<Record<string, unknown>>(formatNodeJson(project));
    expect(parsed.seed_counts).toEqual({ open: 2, total: 3 });
    expect('seedCounts' in parsed).toBe(false);
  });

  test('artifacts facet carries summary on the wire when set, omits the key when absent (MMR-319)', () => {
    const parsed = parseJson<Record<string, unknown>>(
      formatNodeJson(
        task('MMR-2', {
          artifacts: [
            {
              createdAt: '2026-07-01T00:00:00.000Z',
              id: 'MMR-a1',
              summary: 'the lede',
              tags: [],
              title: 'with',
            },
            { createdAt: '2026-07-01T00:00:00.000Z', id: 'MMR-a2', tags: [], title: 'without' },
          ],
        }),
      ),
    );
    const artifacts = parsed.artifacts as Record<string, unknown>[];
    expect(artifacts[0]?.summary).toBe('the lede');
    expect('summary' in (artifacts[1] ?? {})).toBe(false);
  });
});

describe('seedToWire lede (MMR-263)', () => {
  test('emits lede when the list read derived one (including a null body)', () => {
    expect(seedToWire(seedView({ lede: 'a preview' })).lede).toBe('a preview');
    // A live seed with no body still carries the (null) lede on the wire.
    expect('lede' in seedToWire(seedView({ lede: null }))).toBe(true);
    expect(seedToWire(seedView({ lede: null })).lede).toBeNull();
  });

  test('omits lede on a detail read (undefined), which carries description instead', () => {
    const wire = seedToWire(seedView({ description: 'full body' }));
    expect('lede' in wire).toBe(false);
    expect(wire.description).toBe('full body');
  });
});
