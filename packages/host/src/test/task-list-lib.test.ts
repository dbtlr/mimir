import type { EngineTree } from '@mimir/contract';
import { describe, expect, it } from 'vitest';

import {
  CLEARED_DRAFT,
  PRESET_LABEL,
  allTasksLink,
  countLine,
  draftOf,
  extraFilterCount,
  presetLink,
  presetSelection,
  searchOf,
  taskContainer,
  taskListFilters,
} from '../lib/task-list';
import { engineTree } from './engine-fixtures';

/*
 * The Tasks list narrowed to an initiative or phase (ADR 0013, MMR-801
 * refinement): the URL's `in` expands from the project tree into the
 * container and every phase under it, and the list read sends them as one
 * `parent in (…)` filter beside the preset's and the Filter sheet's.
 */

const task = (id: string) => engineTree({ id, status: 'ready', title: `Task ${id}`, type: 'task' });
const phase = (id: string, children: EngineTree[], title = id) =>
  engineTree({ id, status: 'in_progress', title, type: 'phase' }, children);
const initiative = (id: string, children: EngineTree[], title = id) =>
  engineTree({ id, status: 'in_progress', title, type: 'initiative' }, children);

/** Mimir: an initiative with a direct task and two phases, and an initiative with none. */
const TREE = engineTree({ id: 'MMR', status: 'in_progress', title: 'Mimir', type: 'project' }, [
  initiative(
    'MMR-1',
    [
      phase('MMR-2', [task('MMR-3')], 'Phase 1'),
      task('MMR-4'),
      phase('MMR-5', [task('MMR-6'), task('MMR-7')], 'Phase 2'),
    ],
    'Console work',
  ),
  initiative('MMR-8', [], 'Empty arc'),
  task('MMR-9'),
]);

const ZONE = 'America/New_York';
// Tuesday 24 November 2026, noon in New York.
const NOW = Date.parse('2026-11-24T17:00:00.000Z');

describe('taskContainer', () => {
  it('reads an initiative as itself and every phase under it', () => {
    expect(taskContainer(TREE, 'MMR-1')).toStrictEqual({
      id: 'MMR-1',
      parents: ['MMR-1', 'MMR-2', 'MMR-5'],
      title: 'Console work',
    });
  });

  it('reads a phase as itself alone', () => {
    expect(taskContainer(TREE, 'MMR-5')).toStrictEqual({
      id: 'MMR-5',
      parents: ['MMR-5'],
      title: 'Phase 2',
    });
  });

  it.each([
    ['a task', 'MMR-3'],
    ['the project', 'MMR'],
    ['an id the tree does not hold', 'MMR-404'],
    ['another project’s id', 'NRN-1'],
    ['nothing', undefined],
  ])('reads no container for %s', (_what, id) => {
    expect(taskContainer(TREE, id)).toBeUndefined();
  });

  it('reads none before the tree has loaded', () => {
    expect(taskContainer(undefined, 'MMR-1')).toBeUndefined();
  });
});

describe('taskListFilters with a container', () => {
  const container = { id: 'MMR-1', parents: ['MMR-1', 'MMR-2', 'MMR-5'], title: 'Console work' };

  it('narrows every live task to the container’s parents', () => {
    expect(
      taskListFilters({ in: 'MMR-1' }, { container, project: 'MMR', zone: ZONE }),
    ).toStrictEqual({
      filters: [{ field: 'parent', op: 'in', value: 'MMR-1,MMR-2,MMR-5' }],
      lede: true,
      project: 'MMR',
      status: 'live',
    });
  });

  it('combines with a preset’s window and the Filter sheet’s fields', () => {
    const filters = taskListFilters(
      { in: 'MMR-1', priority: 'p0', show: 'shipped-week' },
      { container, now: NOW, project: 'MMR', zone: ZONE },
    );
    expect(filters.status).toBe('done');
    expect(filters.filters).toStrictEqual([
      { field: 'parent', op: 'in', value: 'MMR-1,MMR-2,MMR-5' },
      { field: 'completed_at', op: 'at-or-after', value: '2026-11-18' },
      { field: 'completed_at', op: 'at-or-before', value: '2026-11-24' },
      { field: 'priority', op: 'in', value: 'p0' },
    ]);
  });

  it('keeps going cold’s verdict beside the container', () => {
    const filters = taskListFilters(
      { in: 'MMR-1', show: 'going-cold' },
      { container, project: 'MMR', zone: ZONE },
    );
    expect(filters.filters).toStrictEqual([
      { field: 'parent', op: 'in', value: 'MMR-1,MMR-2,MMR-5' },
    ]);
    expect(filters.verdicts).toStrictEqual([{ negate: false, verdict: 'stale' }]);
  });

  it('ignores an `in` with no container read from it', () => {
    expect(taskListFilters({ in: 'MMR-3' }, { project: 'MMR', zone: ZONE })).toStrictEqual({
      lede: true,
      project: 'MMR',
      status: 'live',
    });
  });
});

describe('the Filter sheet keeps `in`', () => {
  it('applies a draft with the URL’s container and search kept', () => {
    const draft = draftOf({ in: 'MMR-1', q: 'wire', show: 'ready' });
    expect(searchOf({ ...draft, priorities: ['p1'] }, { in: 'MMR-1', q: 'wire' })).toStrictEqual({
      in: 'MMR-1',
      priority: 'p1',
      q: 'wire',
      show: 'ready',
    });
  });

  it('keeps the container through Clear', () => {
    expect(searchOf(CLEARED_DRAFT, { in: 'MMR-1' })).toStrictEqual({ in: 'MMR-1' });
  });

  it('counts no filter under Filter for the container, which is its own chip', () => {
    expect(extraFilterCount({ in: 'MMR-1' })).toBe(0);
  });
});

describe('links into a container’s Tasks list', () => {
  it('sets a preset in the container', () => {
    expect(presetLink('MMR', 'in-flight', 'MMR-1')).toStrictEqual({
      params: { key: 'MMR' },
      search: { in: 'MMR-1', show: 'in-flight' },
      to: '/p/$key/tasks',
    });
  });

  it('keeps a project’s preset link bare', () => {
    expect(presetLink('MMR', 'in-flight')).toStrictEqual({
      params: { key: 'MMR' },
      search: { show: 'in-flight' },
      to: '/p/$key/tasks',
    });
  });

  it('opens every task in the container, any status', () => {
    expect(allTasksLink('MMR', 'MMR-5')).toStrictEqual({
      params: { key: 'MMR' },
      search: { in: 'MMR-5', status: 'all' },
      to: '/p/$key/tasks',
    });
  });
});

describe('the To groom and Waiting on others presets', () => {
  const container = { id: 'MMR-1', parents: ['MMR-1', 'MMR-2', 'MMR-5'], title: 'Console work' };
  const parent = { field: 'parent', op: 'in', value: 'MMR-1,MMR-2,MMR-5' };
  const grooming = { field: 'grooming', op: 'eq', value: 'not_groomed' };
  const owner = { field: 'block_owner', op: 'eq', value: 'others' };

  it('asks for the ready and awaiting tasks not yet groomed', () => {
    expect(taskListFilters({ show: 'to-groom' }, { project: 'MMR', zone: ZONE })).toStrictEqual({
      filters: [grooming],
      lede: true,
      project: 'MMR',
      status: 'ready,awaiting',
    });
  });

  it('asks for the tasks blocked on others', () => {
    expect(
      taskListFilters({ show: 'waiting-on-others' }, { project: 'MMR', zone: ZONE }),
    ).toStrictEqual({ filters: [owner], lede: true, project: 'MMR', status: 'blocked' });
  });

  it.each([
    ['to-groom', grooming],
    ['waiting-on-others', owner],
  ] as const)(
    'puts the container’s parents first, then %s’s filter, then the Filter sheet’s',
    (show, filter) => {
      const filters = taskListFilters(
        { in: 'MMR-1', priority: 'p0', show },
        { container, project: 'MMR', zone: ZONE },
      );
      expect(filters.filters).toStrictEqual([
        parent,
        filter,
        { field: 'priority', op: 'in', value: 'p0' },
      ]);
    },
  );

  it('narrows To groom to one of its statuses and keeps the grooming filter', () => {
    const filters = taskListFilters(
      { show: 'to-groom', status: 'awaiting' },
      { project: 'MMR', zone: ZONE },
    );
    expect(filters.status).toBe('awaiting');
    expect(filters.filters).toStrictEqual([grooming]);
    expect(presetSelection('to-groom', 'blocked,awaiting')).toStrictEqual(['awaiting']);
  });

  it('words the count line', () => {
    expect(countLine({ show: 'to-groom', status: undefined }, 3, 3)).toBe('3 tasks to groom');
    expect(countLine({ show: 'to-groom', status: undefined }, 1, 1)).toBe('1 task to groom');
    expect(countLine({ show: 'waiting-on-others', status: undefined }, 2, 2)).toBe(
      '2 tasks waiting on others',
    );
  });
});

/*
 * Ready to start (ADR 0013, MMR-792 refinement): the groomed ready tasks,
 * Home's row and Up next's count, so it and To groom split the ready tasks.
 */
describe('the Ready to start preset', () => {
  const groomed = { field: 'grooming', op: 'eq', value: 'groomed' };

  it('asks for the ready tasks already groomed', () => {
    expect(taskListFilters({ show: 'ready' }, { project: 'MMR', zone: ZONE })).toStrictEqual({
      filters: [groomed],
      lede: true,
      project: 'MMR',
      status: 'ready',
    });
  });

  it('keeps the grooming filter in a container, before the Filter sheet’s', () => {
    const container = { id: 'MMR-2', parents: ['MMR-2'], title: 'Phase 1' };
    const filters = taskListFilters(
      { in: 'MMR-2', show: 'ready', size: 'small' },
      { container, project: 'MMR', zone: ZONE },
    );
    expect(filters.filters).toStrictEqual([
      { field: 'parent', op: 'in', value: 'MMR-2' },
      groomed,
      { field: 'size', op: 'in', value: 'small' },
    ]);
  });

  it('is named as Home names its row', () => {
    expect(PRESET_LABEL.ready).toBe('Ready to start');
  });

  it('words the count line', () => {
    expect(countLine({ show: 'ready', status: undefined }, 3, 3)).toBe('3 tasks ready to start');
    expect(countLine({ show: 'ready', status: undefined }, 1, 1)).toBe('1 task ready to start');
    expect(countLine({ show: 'ready', status: undefined }, 50, 120)).toBe(
      '50 of 120 tasks ready to start',
    );
  });
});
