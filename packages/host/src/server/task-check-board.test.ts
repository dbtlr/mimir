import { expect, test } from 'bun:test';

import type { TaskStanding } from '@mimir/contract';
import { LocalEngine } from '@mimir/core';
import { createTestStore } from '@mimir/core/testing';

import { seedTaskCheckBoard } from '../../e2e/task-check-board';

const outdated = (rules_changed: number, edited = false): TaskStanding => ({
  edited,
  rules_changed,
  state: 'outdated',
});

test('the task check board holds one task in each way a task can stand', async () => {
  const fixture = await createTestStore();
  try {
    const agent = new LocalEngine(fixture.store.withCaller('device:laptop'));
    const operator = new LocalEngine(fixture.store.withCaller('console'));
    const board = await seedTaskCheckBoard({ agent, key: 'AUR', name: 'Aurora', operator });
    const listed = await agent.list({ project: 'AUR' });
    const standing = new Map(listed.items.map((task) => [task.id, task.guidance]));
    const still = { edited: false, rules_changed: 0 };
    expect(
      Object.fromEntries(Object.entries(board).map(([name, id]) => [name, standing.get(id)])),
    ).toEqual({
      current: { ...still, state: 'current' },
      edited: outdated(0, true),
      editedAndChanged: outdated(2, true),
      fiveChanged: outdated(5),
      neverChecked: { ...still, state: 'never_checked' },
      twoChanged: outdated(2),
      withException: { ...still, state: 'current' },
    });

    const changes = async (id: string) =>
      (await agent.taskGuidance({ id })).changes.map(({ change, relation }) => [change, relation]);
    expect(await changes(board.twoChanged)).toEqual([
      ['reworded', 'relies_on'],
      ['new', null],
    ]);
    expect((await changes(board.fiveChanged)).map(([change]) => change)).toContain('retired');
    const { exceptions } = await agent.taskGuidance({ id: board.withException });
    expect(exceptions).toHaveLength(1);
  } finally {
    await fixture.close();
  }
});
