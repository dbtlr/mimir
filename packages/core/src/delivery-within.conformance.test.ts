import { beforeAll, describe, expect, test } from 'bun:test';

import { createInitiative, createPhase, createProject, createTask } from './create';
import { LocalEngine } from './engine';
import { bootPglite } from './store-postgres/testing';
import { backends, refusalOf } from './testing/conformance';

beforeAll(bootPglite);

const sequence = (id: string) => Number(id.split('-')[1]);
const ids = (set: { items: { id: string }[] }) => set.items.map((n) => n.id);
const status = (value: string) => [{ field: 'status', op: 'eq' as const, value }];

/** `next --delivery --within` (ADR 0042, MMR-755 refinement) on every backend. */
describe.each(backends)('next --within ($name)', (backend) => {
  /**
   * DEL: initiative I > phase P > tasks a, b (the delivery's members); a second
   * initiative holds `outside`, an unfinished task the first initiative waits on.
   */
  async function fixture() {
    const instance = await backend.make();
    const engine = new LocalEngine(instance.store);
    await createProject(instance.store, { key: 'DEL', name: 'Delivery' });
    const initiative = await createInitiative(instance.store, { projectId: 'DEL', title: 'Plan' });
    const phase = await createPhase(instance.store, { parentId: initiative.id, title: 'Phase' });
    const a = await createTask(instance.store, { parentId: phase.id, title: 'First' });
    const b = await createTask(instance.store, { parentId: phase.id, title: 'Second' });
    const otherInitiative = await createInitiative(instance.store, {
      projectId: 'DEL',
      title: 'Elsewhere',
    });
    const otherPhase = await createPhase(instance.store, {
      parentId: otherInitiative.id,
      title: 'Elsewhere phase',
    });
    const outside = await createTask(instance.store, { parentId: otherPhase.id, title: 'Outside' });
    const delivery = await engine.deliveryCreate({
      agreement: 'Ship',
      phase: phase.id,
      title: 'Attempt',
    });
    return {
      ...instance,
      a,
      b,
      delivery,
      engine,
      initiative,
      otherInitiative,
      otherPhase,
      outside,
      phase,
    };
  }

  test('a wait the delivery inherits from its initiative holds plain next but not within', async () => {
    const f = await fixture();
    try {
      await f.engine.depend({ id: f.initiative.id, on: [f.outside.id] });
      const query = { delivery: f.delivery.id, project: 'DEL' };
      expect((await f.engine.next(query)).items).toEqual([]);
      const within = await f.engine.next({ ...query, within: true });
      expect(ids(within)).toEqual([f.a.id, f.b.id]);
      expect(within.items.map((n) => n.ignoredWaits)).toEqual([[f.outside.id], [f.outside.id]]);
    } finally {
      await f.close();
    }
  });

  test('an outside container prerequisite is ignored and named', async () => {
    const f = await fixture();
    try {
      await f.engine.depend({ id: f.phase.id, on: [f.otherPhase.id] });
      await f.engine.depend({ id: f.initiative.id, on: [f.otherInitiative.id] });
      const query = { delivery: f.delivery.id, project: 'DEL' };
      expect((await f.engine.next(query)).items).toEqual([]);
      const within = await f.engine.next({ ...query, within: true });
      expect(ids(within)).toEqual([f.a.id, f.b.id]);
      expect(within.items[0]?.ignoredWaits).toEqual([f.otherInitiative.id, f.otherPhase.id]);
    } finally {
      await f.close();
    }
  });

  test('a member-to-member wait still holds the dependent until its prerequisite settles', async () => {
    const f = await fixture();
    try {
      await f.engine.depend({ id: f.b.id, on: [f.a.id] });
      await f.engine.depend({ id: f.initiative.id, on: [f.outside.id] });
      const query = { delivery: f.delivery.id, project: 'DEL', within: true };
      const first = await f.engine.next(query);
      expect(ids(first)).toEqual([f.a.id]);
      await f.engine.start({ id: f.a.id });
      expect(ids(await f.engine.next(query))).toEqual([]);
      // Under review settles a same-delivery edge, as it does for plain next.
      await f.engine.submit({ id: f.a.id });
      const after = await f.engine.next(query);
      expect(ids(after)).toEqual([f.b.id]);
      expect(after.items[0]?.ignoredWaits).toEqual([f.outside.id]);
    } finally {
      await f.close();
    }
  });

  test('ignored waits come in project-key then numeric order, deduplicated', async () => {
    const f = await fixture();
    try {
      const extras: string[] = [];
      for (let i = 0; i < 9; i += 1) {
        extras.push((await createTask(f.store, { parentId: f.otherPhase.id, title: `X${i}` })).id);
      }
      const last = extras.at(-1) as string;
      // Declared out of order, on a member and on its ancestors; one id repeats.
      await f.engine.depend({ id: f.a.id, on: [last, f.outside.id] });
      await f.engine.depend({ id: f.phase.id, on: [f.outside.id] });
      await f.engine.depend({ id: f.initiative.id, on: [extras[0] as string] });
      const within = await f.engine.next({ delivery: f.delivery.id, project: 'DEL', within: true });
      const waits = within.items.find((n) => n.id === f.a.id)?.ignoredWaits ?? [];
      expect(waits.length).toBe(3);
      expect(waits.map(sequence)).toEqual(waits.map(sequence).toSorted((x, y) => x - y));
      expect(sequence(last)).toBeGreaterThan(9);
      expect(waits.at(-1)).toBe(last);
      expect(new Set(waits).size).toBe(waits.length);
    } finally {
      await f.close();
    }
  });

  test('rows carry ignoredWaits only under within, [] when nothing was ignored', async () => {
    const f = await fixture();
    try {
      const query = { delivery: f.delivery.id, project: 'DEL' };
      for (const node of (await f.engine.next(query)).items) {
        expect('ignoredWaits' in node).toBe(false);
      }
      const within = await f.engine.next({ ...query, within: true });
      expect(within.items.map((n) => n.ignoredWaits)).toEqual([[], []]);
    } finally {
      await f.close();
    }
  });

  test('within without delivery refuses as validation', async () => {
    const f = await fixture();
    try {
      expect(await refusalOf(f.engine.next({ project: 'DEL', within: true }))).toContain(
        'within needs a delivery',
      );
    } finally {
      await f.close();
    }
  });

  test('within without delivery refuses before a filter value warns', async () => {
    const f = await fixture();
    try {
      const filters = [{ field: 'priority', op: 'eq' as const, value: 'p9' }];
      expect(await refusalOf(f.engine.next({ filters, project: 'DEL', within: true }))).toContain(
        'within needs a delivery',
      );
    } finally {
      await f.close();
    }
  });

  test('a status filter under within tests the status word each row shows', async () => {
    const f = await fixture();
    try {
      const query = { delivery: f.delivery.id, project: 'DEL' };
      expect(
        ids(await f.engine.next({ ...query, filters: status('ready'), within: true })),
      ).toEqual([f.a.id, f.b.id]);
      await f.engine.depend({ id: f.initiative.id, on: [f.outside.id] });
      const within = await f.engine.next({ ...query, within: true });
      expect(within.items.map((n) => n.status)).toEqual(['awaiting', 'awaiting']);
      expect(
        ids(await f.engine.next({ ...query, filters: status('awaiting'), within: true })),
      ).toEqual([f.a.id, f.b.id]);
      expect(
        ids(await f.engine.next({ ...query, filters: status('ready'), within: true })),
      ).toEqual([]);
    } finally {
      await f.close();
    }
  });
});
