import { describe, expect, test } from 'bun:test';

import type { NodeView, StatusWord } from '@mimir/contract';

import { renderRecords, renderTable, statusCell } from './node';

test('a status word this build does not know renders instead of throwing', () => {
  // A newer host can send a word an older CLI's style map lacks.
  const unknown = 'landed' as StatusWord;
  expect(statusCell(unknown, 8, true)).toBe('? landed  ');
});

const plain = { isTTY: false, plain: true, zone: 'UTC' };

const project = {
  artifactCount: 3,
  id: 'MMR',
  leafCounts: { done: 4, ready: 2 },
  seedCounts: { open: 1, total: 5 },
  status: 'ready',
  title: 'Mimir',
  type: 'project',
} as unknown as NodeView;

describe('tally facets (MMR-920)', () => {
  test('records prints a row for leafCounts, artifactCount, and seedCounts', () => {
    const out = renderRecords(project, plain);
    expect(out).toContain('leaf counts     done:4, ready:2');
    expect(out).toContain('artifact count  3');
    expect(out).toContain('seed counts     1 open of 5');
  });

  test('records prints (none) for a requested leafCounts with no leaves', () => {
    expect(renderRecords({ ...project, leafCounts: {} }, plain)).toContain(
      'leaf counts     (none)',
    );
  });

  test('table prints leafCounts, artifactCount, and seedCounts under the row', () => {
    const one = { items: [project], returned: 1, startsAt: 0, total: 1 };
    const out = renderTable(one, plain, 'project');
    expect(out).toContain(
      '      leaf counts done:4, ready:2 · artifact count 3 · seed counts 1 open of 5',
    );
  });

  test('a row that carries none of these facets is one line in the table', () => {
    const bare = {
      ...project,
      artifactCount: undefined,
      leafCounts: undefined,
      seedCounts: undefined,
    } as NodeView;
    const one = { items: [bare], returned: 1, startsAt: 0, total: 1 };
    const lines = renderTable(one, plain, 'project').split('\n');
    expect(lines.filter((line) => line.includes('Mimir'))).toHaveLength(1);
    expect(lines.filter((line) => line.startsWith('      '))).toEqual([]);
  });

  const task = {
    home: { parentId: 'MMR-5', parentOpenEnded: true, parentTitle: 'Phase', projectKey: 'MMR' },
    id: 'MMR-7',
    lifecycle: 'todo',
    parent: 'MMR-5',
    status: 'ready',
    title: 'A task',
    type: 'task',
  } as unknown as NodeView;

  test('records and table print the home facet of a task', () => {
    expect(renderRecords(task, plain)).toContain('home       MMR > MMR-5 Phase (open-ended)');
    const one = { items: [task], returned: 1, startsAt: 0, total: 1 };
    expect(renderTable(one, plain, 'task')).toContain('      home MMR > MMR-5 Phase (open-ended)');
  });

  test("a newline or tab in a parent's title stays on the table's one home line", () => {
    const odd = {
      ...task,
      home: { ...task.home, parentOpenEnded: false, parentTitle: 'Multi\nline\ttabbed\n' },
    } as NodeView;
    const one = { items: [odd], returned: 1, startsAt: 0, total: 1 };
    const lines = renderTable(one, plain, 'task').split('\n');
    expect(lines).toContain('      home MMR > MMR-5 Multi line tabbed');
    expect(lines.filter((line) => line.includes('tabbed'))).toHaveLength(1);
  });
});

describe('last run facet (MMR-945)', () => {
  const done = {
    id: 'MMR-9',
    lastRun: { branch: 'fix/the-bug', session: 'main-session', worker_session: 'worker' },
    status: 'done',
    title: 'Fix the bug',
    type: 'task',
  } as unknown as NodeView;

  test('records prints the last run as the handles its clearing transition recorded', () => {
    expect(renderRecords(done, plain)).toContain(
      'last run  branch=fix/the-bug · session=main-session · worker_session=worker',
    );
  });

  test('records prints no row for a finished task that never ran', () => {
    expect(renderRecords({ ...done, lastRun: null }, plain)).not.toContain('last run');
  });
});
