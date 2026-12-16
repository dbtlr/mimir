import { beforeAll, describe, expect, setSystemTime, test } from 'bun:test';

import { consoleSchemas } from '@mimir/contract';

import { createInitiative, createPhase, createProject, createTask } from './create';
import { LocalEngine } from './engine';
import { bootPglite } from './store-postgres/testing';
import { backends, sqliteOnly } from './testing/conformance';
import { documentSource } from './transfer-source';

const BASE = Date.UTC(2026, 10, 16, 9, 0, 0);
/** Move the process clock to `second` seconds past a fixed base, so each step has its own stamp. */
const step = (second: number): void => {
  setSystemTime(new Date(BASE + second * 1000));
};
const at = (second: number): Date => new Date(BASE + second * 1000);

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

/** An imported hold row parking `id` at `instant`, spelled as the document gives it. */
function park(id: string, instant: string) {
  return {
    at: instant,
    from_value: 'none',
    kind: 'hold' as const,
    node_id: id,
    reason: null,
    to_value: 'parked',
  };
}

describe.each(sqliteOnly)('delivery console page ($name)', (backend) => {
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
      expect(page.journalSize).toEqual({ decisions: 2, history: 1, notes: 7, transitions: 0 });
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

  // MMR-822: a member's status changes while it was a member, bounded by its spans in the database.
  test('the Journal read carries each member’s status changes while it was a member, and the page counts them', async () => {
    step(0);
    const f = await backend.make();
    try {
      const { delivery, engine, follow, phase, task } = await seeded(f.store);
      const stranger = await createTask(f.store, { parentId: phase.id, title: 'Stranger' });
      step(5);
      // Before it joined: not the run's.
      await engine.park({ id: follow.id, reason: 'later' });
      step(6);
      await engine.unpark({ id: follow.id });
      step(10);
      await engine.update({ delivery: delivery.id, id: follow.id });
      step(15);
      await engine.deliveryUpdate({ agreement: 'Ship it', id: delivery.id });
      await engine.deliveryStart({ id: delivery.id });
      step(20);
      await engine.start({ harness: 'codex', id: task.id, session: 's' });
      step(21);
      // Never a member.
      await engine.start({ harness: 'codex', id: stranger.id, session: 't' });
      step(25);
      await engine.park({ id: follow.id, reason: 'waiting on docs' });
      step(30);
      await engine.submit({ id: task.id });
      step(40);
      await engine.stage({ id: task.id });
      step(45);
      await engine.update({ delivery: null, id: follow.id });
      step(46);
      // After it left: not the run's.
      await engine.unpark({ id: follow.id });
      step(50);
      await engine.deliverySubmit({ id: delivery.id });
      step(60);
      await engine.deliveryLand({ id: delivery.id });
      step(70);
      // After the landing: not the run's.
      await engine.reopen({ id: task.id });
      const journal = await engine.console.deliveryJournal({ id: delivery.id });
      expect(
        journal.transitions.map((row) => [
          row.task,
          row.kind,
          row.from,
          row.to,
          row.reason,
          row.at,
        ]),
      ).toEqual([
        [task.id, 'lifecycle', 'todo', 'in_progress', null, at(20)],
        [follow.id, 'hold', 'none', 'parked', 'waiting on docs', at(25)],
        [task.id, 'lifecycle', 'in_progress', 'under_review', null, at(30)],
        [task.id, 'lifecycle', 'under_review', 'staged', null, at(40)],
        [task.id, 'lifecycle', 'staged', 'done', null, at(60)],
      ]);
      const page = await engine.console.deliveryPage({ id: delivery.id });
      expect(page.journalSize.transitions).toBe(5);
    } finally {
      setSystemTime();
      await f.close();
    }
  });

  test('a member’s abandon reads with its reason, and a run with no members has no status changes', async () => {
    step(0);
    const f = await backend.make();
    try {
      const { delivery, engine, phase, task } = await seeded(f.store);
      step(10);
      await engine.abandon({ id: task.id, reason: 'not needed' });
      step(20);
      await engine.reopen({ id: task.id });
      const journal = await engine.console.deliveryJournal({ id: delivery.id });
      expect(journal.transitions.map((row) => [row.to, row.reason, row.at])).toEqual([
        ['abandoned', 'not needed', at(10)],
      ]);
      // The abandon, with its reason, stands in for the member's `abandoned` history row: one Journal row.
      const page = await engine.console.deliveryPage({ id: delivery.id });
      expect(page.delivery.history.map((row) => row.to_value)).toEqual(['joined', 'abandoned']);
      expect(page.journalSize).toMatchObject({ history: 1, transitions: 1 });
      const empty = await engine.deliveryCreate({ phase: phase.id, title: 'Empty' });
      expect((await engine.console.deliveryJournal({ id: empty.id })).transitions).toEqual([]);
      expect((await engine.console.deliveryPage({ id: empty.id })).journalSize.transitions).toBe(0);
    } finally {
      setSystemTime();
      await f.close();
    }
  });

  test('a leave and a later change that land during the read stay out of it', async () => {
    for (const read of ['journal', 'page'] as const) {
      step(0);
      const f = await backend.make();
      try {
        const { delivery, engine, task } = await seeded(f.store);
        const load = f.store.deliveries.load.bind(f.store.deliveries);
        let raced = false;
        // The read loads the delivery; the task leaves, then parks, before the read goes on.
        f.store.deliveries.load = async (key, seq) => {
          const loaded = await load(key, seq);
          if (!raced) {
            raced = true;
            step(20);
            await engine.update({ delivery: null, id: task.id });
            step(30);
            await engine.park({ id: task.id });
          }
          return loaded;
        };
        if (read === 'journal') {
          const journal = await engine.console.deliveryJournal({ id: delivery.id });
          expect(journal.transitions).toEqual([]);
        } else {
          const page = await engine.console.deliveryPage({ id: delivery.id });
          expect(page.journalSize.transitions).toBe(0);
          // The history the page shows is the one it counts.
          expect(page.journalSize.history).toBe(page.delivery.history.length);
        }
        expect(raced).toBe(true);
      } finally {
        setSystemTime();
        await f.close();
      }
    }
  });

  test('a second join while the task is a member keeps its first span', async () => {
    step(0);
    const f = await backend.make();
    const g = await backend.make();
    try {
      const { delivery, engine, task } = await seeded(f.store);
      step(10);
      await engine.deliveryUpdate({ agreement: 'Ship it', id: delivery.id });
      await engine.deliveryStart({ id: delivery.id });
      step(20);
      await engine.start({ harness: 'codex', id: task.id, session: 's' });
      step(25);
      await engine.submit({ id: task.id });
      step(30);
      await engine.stage({ id: task.id });
      step(35);
      await engine.deliverySubmit({ id: delivery.id });
      step(40);
      await engine.deliveryLand({ id: delivery.id });
      step(50);
      // After the landing: not the run's.
      await engine.reopen({ id: task.id });
      const document = await f.store.export();
      const history = document.deliveries[0]?.history ?? [];
      expect(history[0]).toMatchObject({ kind: 'member', task: task.id, to_value: 'joined' });
      // An imported document joins the member a second time while it is one.
      history.splice(1, 0, { ...history[0]!, at: at(11).toISOString() });
      await g.store.import(documentSource(document), { dryRun: false, mode: 'fresh' });
      const imported = new LocalEngine(g.store);
      const expected = ['in_progress', 'under_review', 'staged', 'done'];
      const journal = await imported.console.deliveryJournal({ id: delivery.id });
      expect(journal.transitions.map((row) => row.to)).toEqual(expected);
      const page = await imported.console.deliveryPage({ id: delivery.id });
      expect(page.journalSize.transitions).toBe(4);
      const since = await imported.deliverySince({ id: delivery.id, since: at(-1) });
      expect(
        since.events.filter((event) => event.record === task.id).map((event) => event.to),
      ).toEqual(expected);
    } finally {
      setSystemTime();
      await f.close();
      await g.close();
    }
  });

  test('an imported change reads at its instant, and one with no instant stays out', async () => {
    step(0);
    const f = await backend.make();
    const g = await backend.make();
    try {
      const { delivery, engine, task } = await seeded(f.store);
      step(20);
      await engine.park({ id: task.id, reason: 'waiting' });
      step(30);
      await engine.unpark({ id: task.id });
      const document = await f.store.export();
      const [parked, unparked] = document.transitions.filter((row) => row.node_id === task.id);
      if (parked === undefined || unparked === undefined) {
        throw new Error('the fixture logged no hold');
      }
      // at(20) spelled with an offset, and a value that is no instant at all.
      parked.at = '2026-11-16T04:00:20.000-05:00';
      unparked.at = 'unknown';
      await g.store.import(documentSource(document), { dryRun: false, mode: 'fresh' });
      const imported = new LocalEngine(g.store);
      const journal = await imported.console.deliveryJournal({ id: delivery.id });
      expect(journal.transitions.map((row) => [row.to, row.at])).toEqual([['parked', at(20)]]);
      expect(() => consoleSchemas.deliveryJournal.output.parse(journal)).not.toThrow();
      const page = await imported.console.deliveryPage({ id: delivery.id });
      expect(page.journalSize.transitions).toBe(1);
    } finally {
      setSystemTime();
      await f.close();
      await g.close();
    }
  });

  test('an imported change compares at its full precision, and a day or year that is no instant stays out', async () => {
    step(0);
    const f = await backend.make();
    const g = await backend.make();
    try {
      const { delivery, engine, follow, task } = await seeded(f.store);
      step(10);
      await engine.update({ delivery: delivery.id, id: follow.id });
      step(20);
      await engine.update({ delivery: null, id: follow.id });
      const document = await f.store.export();
      const history = document.deliveries[0]?.history ?? [];
      expect(history[0]).toMatchObject({ task: task.id, to_value: 'joined' });
      // The task joins a millisecond after the base.
      history[0] = { ...history[0]!, at: '2026-11-16T09:00:00.001Z' };
      const transitions = [
        ...document.transitions,
        // A tenth of a millisecond after the follow-up left at 09:00:20.000.
        park(follow.id, '2026-11-16T09:00:20.0001Z'),
        // Before the task joined, though it rounds up to the join's millisecond.
        park(task.id, '2026-11-16T09:00:00.0006Z'),
        // No such day, and a year past 9999.
        park(task.id, '2026-11-31T00:00:00.000Z'),
        park(task.id, '+010000-01-01T00:00:00.001Z'),
        // Inside the span, read to the millisecond.
        park(task.id, '2026-11-16T09:00:30.0004Z'),
      ];
      await g.store.import(documentSource({ ...document, transitions }), {
        dryRun: false,
        mode: 'fresh',
      });
      const imported = new LocalEngine(g.store);
      const journal = await imported.console.deliveryJournal({ id: delivery.id });
      expect(journal.transitions.map((row) => [row.task, row.to, row.at])).toEqual([
        [task.id, 'parked', at(30)],
      ]);
      const page = await imported.console.deliveryPage({ id: delivery.id });
      expect(page.journalSize.transitions).toBe(1);
    } finally {
      setSystemTime();
      await f.close();
      await g.close();
    }
  });

  test('an imported duplicate of a member’s abandoned row is counted as the Journal shows it', async () => {
    step(0);
    const f = await backend.make();
    const g = await backend.make();
    try {
      const { delivery, engine, task } = await seeded(f.store);
      step(10);
      await engine.abandon({ id: task.id, reason: 'not needed' });
      const document = await f.store.export();
      const history = document.deliveries[0]?.history ?? [];
      expect(history.map((row) => row.to_value)).toEqual(['joined', 'abandoned']);
      history.push({ ...history[1]! });
      await g.store.import(documentSource(document), { dryRun: false, mode: 'fresh' });
      const page = await new LocalEngine(g.store).console.deliveryPage({ id: delivery.id });
      // The task's abandon stands in for both copies: the Journal shows the join alone.
      expect(page.journalSize).toMatchObject({ history: 1, transitions: 1 });
    } finally {
      setSystemTime();
      await f.close();
      await g.close();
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

// The instant projection is each dialect's own, so its offset bounds run on both backends.
describe.each(backends)('delivery console page instants ($name)', (backend) => {
  beforeAll(bootPglite);

  test('an imported offset reads up to 14:00 and no further', async () => {
    step(0);
    const f = await backend.make();
    const g = await backend.make();
    try {
      const { delivery, engine, task } = await seeded(f.store);
      step(20);
      await engine.park({ id: task.id, reason: 'waiting' });
      step(30);
      await engine.unpark({ id: task.id });
      const document = await f.store.export();
      const [parked, unparked] = document.transitions.filter((row) => row.node_id === task.id);
      if (parked === undefined || unparked === undefined) {
        throw new Error('the fixture logged no hold');
      }
      // at(20) at the widest real offset; at(30) and at(40) one minute and more past it.
      parked.at = '2026-11-16T23:00:20.000+14:00';
      unparked.at = '2026-11-16T23:01:30.000+14:01';
      const transitions = [...document.transitions, park(task.id, '2026-11-15T18:01:40.000-14:59')];
      await g.store.import(documentSource({ ...document, transitions }), {
        dryRun: false,
        mode: 'fresh',
      });
      const imported = new LocalEngine(g.store);
      const journal = await imported.console.deliveryJournal({ id: delivery.id });
      expect(journal.transitions.map((row) => [row.to, row.at])).toEqual([['parked', at(20)]]);
      const page = await imported.console.deliveryPage({ id: delivery.id });
      expect(page.journalSize.transitions).toBe(1);
    } finally {
      setSystemTime();
      await f.close();
      await g.close();
    }
  });

  test('a member’s start and submit time read as instants, and one that is none shows no time', async () => {
    step(0);
    const f = await backend.make();
    try {
      const { delivery, engine, task } = await seeded(f.store);
      step(10);
      await engine.start({ harness: 'codex', id: task.id, session: 's' });
      step(20);
      await engine.submit({ id: task.id });
      const document = await f.store.export();
      const start = document.transitions.findLast(
        (row) => row.node_id === task.id && row.to_value === 'in_progress',
      );
      const submit = document.transitions.findLast(
        (row) => row.node_id === task.id && row.to_value === 'under_review',
      );
      if (start === undefined || submit === undefined) {
        throw new Error('the fixture logged no start and submit');
      }
      const load = async (startAt: string, submitAt: string) => {
        const h = await backend.make();
        try {
          start.at = startAt;
          submit.at = submitAt;
          await h.store.import(documentSource({ ...document }), { dryRun: false, mode: 'fresh' });
          const page = await new LocalEngine(h.store).console.deliveryPage({ id: delivery.id });
          return page.now.map((row) => [row.startedAt, row.submittedAt]);
        } finally {
          await h.close();
        }
      };
      // The offset spelling is the instant at(10) and at(20) in another zone.
      expect(await load('2026-11-16T14:00:10.000+05:00', '2026-11-16T04:00:20.000-05:00')).toEqual([
        [at(10), at(20)],
      ]);
      // A submit that is no instant shows no time; the page still loads.
      const [row] = await load('2026-11-16T14:00:10.000+05:00', 'not a time');
      expect(row?.[0]).toEqual(at(10));
      expect(row?.[1]).toBeNull();
    } finally {
      setSystemTime();
      await f.close();
    }
  });
});

// One snapshot: a member leaving while the page reads must not split its parts (MMR-844).
describe.each(backends)('delivery console page snapshot ($name)', (backend) => {
  beforeAll(bootPglite);

  test('a member who leaves mid-read is listed with no leave in the history, or unlisted beside its leave', async () => {
    step(0);
    const f = await backend.make();
    try {
      const { delivery, engine, task } = await seeded(f.store);
      const { promise: resumed, resolve } = Promise.withResolvers<void>();
      const { promise: paused, resolve: pause } = Promise.withResolvers<void>();
      // Every read of the delivery pauses once it has read, until the leave has committed.
      const afterRead =
        <A extends unknown[], R>(read: (...args: A) => Promise<R>) =>
        async (...args: A) => {
          const result = await read(...args);
          pause();
          await resumed;
          return result;
        };
      const { deliveries } = f.store;
      const slow = {
        ...f.store,
        deliveries: {
          ...deliveries,
          load: afterRead(deliveries.load),
          pageRead: afterRead(deliveries.pageRead),
        },
      };
      step(10);
      const reading = new LocalEngine(slow).console.deliveryPage({ id: delivery.id });
      await paused;
      step(20);
      await engine.update({ delivery: null, id: task.id });
      resolve();
      const page = await reading;
      const left = page.delivery.history.some(
        (row) => row.kind === 'member' && row.to_value === 'left',
      );
      expect(page.members.some((row) => row.id === task.id)).toBe(!left);
    } finally {
      setSystemTime();
      await f.close();
    }
  });
});
