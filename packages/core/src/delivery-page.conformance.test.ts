import { beforeAll, describe, expect, test } from 'bun:test';

import { createInitiative, createPhase, createProject, createTask } from './create';
import { LocalEngine } from './engine';
import { bootPglite } from './store-postgres/testing';
import { backends } from './testing/conformance';

beforeAll(bootPglite);

/** A project with one phase, a live delivery over one member, and a task to follow up on. */
async function seeded(store: Parameters<typeof createProject>[0]) {
  const engine = new LocalEngine(store);
  await createProject(store, { key: 'DEL', name: 'Delivery' });
  const initiative = await createInitiative(store, { projectId: 'DEL', title: 'Plan' });
  const phase = await createPhase(store, { parentId: initiative.id, title: 'Phase' });
  const task = await createTask(store, { parentId: phase.id, title: 'Member' });
  const follow = await createTask(store, { parentId: phase.id, title: 'Cleanup' });
  const delivery = await engine.deliveryCreate({
    phase: phase.id,
    tasks: [task.id],
    title: 'Run',
  });
  const decide = (question: string, id?: string) =>
    engine.decide({
      class: 'other',
      delivery: id,
      options: ['Yes', 'No'],
      project: 'DEL',
      question,
      recommended: 1,
    });
  return { decide, delivery, engine, follow, phase, task };
}

describe.each(backends)('delivery console page ($name)', (backend) => {
  test('reads each member’s derived status and its phase', async () => {
    const f = await backend.make();
    try {
      const { delivery, engine, phase, task } = await seeded(f.store);
      const page = await engine.console.deliveryPage({ id: delivery.id });
      expect(page.members.map((row) => [row.id, row.status])).toEqual([[task.id, 'ready']]);
      expect(page.phase.id).toBe(phase.id);
    } finally {
      await f.close();
    }
  });

  test('lists only this delivery’s provisional decisions', async () => {
    const f = await backend.make();
    try {
      const { decide, delivery, engine, phase, task } = await seeded(f.store);
      const open = await decide('Proceed?', delivery.id);
      await engine.decisionUpdate({ id: open.id, tasks: [task.id] });
      const noWork = await decide('No work yet?', delivery.id);
      const confirmed = await decide('Settled?', delivery.id);
      await engine.confirm({ id: confirmed.id });
      const other = await engine.deliveryCreate({ phase: phase.id, title: 'Other run' });
      await decide('Elsewhere?', other.id);
      const page = await engine.console.deliveryPage({ id: delivery.id });
      expect(page.decisions.map((row) => row.id)).toEqual([open.id, noWork.id]);
    } finally {
      await f.close();
    }
  });

  test('carries the checklist items of each linked follow-up task in one read', async () => {
    const f = await backend.make();
    try {
      const { delivery, engine, follow, phase } = await seeded(f.store);
      const other = await createTask(f.store, { parentId: phase.id, title: 'Docs' });
      await engine.deliveryUpdate({ follow_ups: [follow.id, other.id], id: delivery.id });
      await engine.itemAdd({ content: 'Remove fixture', task: follow.id });
      await engine.itemAdd({ content: 'Fix link', task: other.id });
      await engine.itemAdd({ content: 'Fix typo', task: other.id });
      // A page that polls every few seconds reads every follow-up's items at once.
      let reads = 0;
      const { checklist } = f.store;
      const { forTask, forTasks } = checklist;
      checklist.forTask = (id) => {
        reads += 1;
        return forTask(id);
      };
      checklist.forTasks = (ids) => {
        reads += 1;
        return forTasks(ids);
      };
      const page = await engine.console.deliveryPage({ id: delivery.id });
      expect(reads).toBe(1);
      expect(page.followUps.map((row) => row.items.map((item) => item.content))).toEqual([
        ['Remove fixture'],
        ['Fix link', 'Fix typo'],
      ]);
    } finally {
      await f.close();
    }
  });

  test('reads the working set once and links the run journal’s pad', async () => {
    const f = await backend.make();
    try {
      const { delivery, engine } = await seeded(f.store);
      const pad = await engine.scratchCreate({
        anchors: [delivery.id],
        project: 'DEL',
        title: 'Run journal',
      });
      await engine.scratchCheckpoint({
        content: 'Entry 1',
        expectedUpdatedAt: pad.updatedAt,
        id: pad.id,
      });
      let loads = 0;
      const load = f.store.loadWorkingSet.bind(f.store);
      f.store.loadWorkingSet = () => {
        loads += 1;
        return load();
      };
      const page = await engine.console.deliveryPage({ id: delivery.id });
      expect(loads).toBe(1);
      expect(page.delivery.journal.scratchpad).toBe(pad.id);
      expect(page.journal.map((entry) => entry.content)).toEqual(['Entry 1']);
    } finally {
      await f.close();
    }
  });

  // The page polls on every tab, so it carries the journal's newest five and its size alone.
  test('caps the page’s journal at its newest five and sizes the whole Journal', async () => {
    const f = await backend.make();
    try {
      const { decide, delivery, engine } = await seeded(f.store);
      let pad = await engine.scratchCreate({
        anchors: [delivery.id],
        project: 'DEL',
        title: 'Run journal',
      });
      for (const n of [1, 2, 3, 4, 5, 6, 7]) {
        pad = await engine.scratchCheckpoint({
          content: `Entry ${String(n)}`,
          expectedUpdatedAt: pad.updatedAt,
          id: pad.id,
        });
      }
      await decide('Open?', delivery.id);
      const settled = await decide('Settled?', delivery.id);
      await engine.confirm({ id: settled.id });
      const page = await engine.console.deliveryPage({ id: delivery.id });
      expect(page.journal.map((entry) => entry.content)).toEqual([
        'Entry 7',
        'Entry 6',
        'Entry 5',
        'Entry 4',
        'Entry 3',
      ]);
      expect(page.journalSize).toEqual({ decisions: 2, notes: 7 });
    } finally {
      await f.close();
    }
  });

  // MMR-816 V816-3: the page polls, so it counts settled decisions rather than hydrating them.
  test('counts the run’s decisions without loading the settled ones', async () => {
    const f = await backend.make();
    try {
      const { decide, delivery, engine } = await seeded(f.store);
      await decide('Open?', delivery.id);
      const settled = await decide('Settled?', delivery.id);
      await engine.confirm({ id: settled.id });
      await decide('Elsewhere?');
      const list = f.store.decisions.list;
      const loaded: string[] = [];
      f.store.decisions.list = async (input) => {
        const rows = await list(input);
        loaded.push(...rows.map((row) => row.id));
        return rows;
      };
      const page = await engine.console.deliveryPage({ id: delivery.id });
      expect(loaded).not.toContain(settled.id);
      expect(page.decisions.map((row) => row.question)).toEqual(['Open?']);
      expect(page.journalSize.decisions).toBe(2);
      expect(await f.store.decisions.countForDelivery(delivery.id)).toBe(2);
    } finally {
      await f.close();
    }
  });

  test('the Journal read holds the whole journal, every decision, and each named task’s title', async () => {
    const f = await backend.make();
    try {
      const { decide, delivery, engine, phase, task } = await seeded(f.store);
      let pad = await engine.scratchCreate({
        anchors: [delivery.id],
        project: 'DEL',
        title: 'Run journal',
      });
      for (const n of [1, 2, 3, 4, 5, 6]) {
        pad = await engine.scratchCheckpoint({
          content: `Entry ${String(n)}`,
          expectedUpdatedAt: pad.updatedAt,
          id: pad.id,
        });
      }
      const open = await decide('Open?', delivery.id);
      const confirmed = await decide('Settled?', delivery.id);
      await engine.confirm({ id: confirmed.id });
      const overturned = await decide('Wrong?', delivery.id);
      await engine.overturn({ id: overturned.id, note: 'No', option: 2 });
      const other = await engine.deliveryCreate({ phase: phase.id, title: 'Other run' });
      await decide('Elsewhere?', other.id);
      // A task that left is no member, but its history row still names it.
      await engine.update({ delivery: null, id: task.id });
      const journal = await engine.console.deliveryJournal({ id: delivery.id });
      expect(journal.journal.map((entry) => entry.content)).toEqual(
        [1, 2, 3, 4, 5, 6].map((n) => `Entry ${String(n)}`),
      );
      expect(new Map(journal.decided.map((d) => [d.id, d.lifecycle]))).toEqual(
        new Map([
          [open.id, 'provisional'],
          [confirmed.id, 'confirmed'],
          [overturned.id, 'overturned'],
        ]),
      );
      expect(journal.titles).toEqual([{ id: task.id, title: 'Member' }]);
    } finally {
      await f.close();
    }
  });

  test('lists a phase’s deliveries from the store without the abandoned', async () => {
    const f = await backend.make();
    try {
      const { delivery, engine, phase } = await seeded(f.store);
      const abandoned = await engine.deliveryCreate({ phase: phase.id, title: 'Abandoned' });
      await engine.deliveryAbandon({ id: abandoned.id, reason: 'Superseded' });
      const live = await engine.console.phaseDeliveries({ id: phase.id });
      expect(live.map((row) => row.delivery.id)).toEqual([delivery.id]);
    } finally {
      await f.close();
    }
  });

  test('leaves out a member that joined after the read’s snapshot', async () => {
    const f = await backend.make();
    try {
      const { delivery, engine, phase, task } = await seeded(f.store);
      // The reads load the working set first and the delivery second; a join can land between.
      const before = await f.store.loadWorkingSet();
      const late = await createTask(f.store, { parentId: phase.id, title: 'Late' });
      await engine.update({ delivery: delivery.id, id: late.id });
      f.store.loadWorkingSet = () => Promise.resolve(before);
      const [card] = await engine.console.phaseDeliveries({ id: phase.id });
      expect(card?.members.map((member) => member.id)).toEqual([task.id]);
      const page = await engine.console.deliveryPage({ id: delivery.id });
      expect(page.members.map((member) => member.id)).toEqual([task.id]);
    } finally {
      await f.close();
    }
  });
});
