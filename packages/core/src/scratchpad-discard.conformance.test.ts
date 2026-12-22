import { beforeAll, describe, expect, test } from 'bun:test';

import { createInitiative, createPhase, createProject, createTask } from './create';
import { LocalEngine } from './engine';
import type { StoreExport } from './export';
import { bootPglite } from './store-postgres/testing';
import { backends } from './testing/conformance';
import type { Backend } from './testing/conformance';
import { documentSource } from './transfer-source';

/**
 * A discard keeps the pad. Which pads a list, a delivery lookup, and an import
 * count as live is a `WHERE` clause in the shared SQL, proved on both backends.
 */

async function fixture(backend: Backend) {
  const instance = await backend.make();
  const engine = new LocalEngine(instance.store);
  await createProject(instance.store, { key: 'DSC', name: 'Discards' });
  const initiative = await createInitiative(instance.store, { projectId: 'DSC', title: 'Plan' });
  const phase = await createPhase(instance.store, { parentId: initiative.id, title: 'Phase' });
  const task = await createTask(instance.store, { parentId: phase.id, title: 'A' });
  const delivery = await engine.deliveryCreate({ phase: phase.id, title: 'Attempt' });
  return { ...instance, delivery: delivery.id, engine, task: task.id };
}

/** A run journal on the delivery with one entry and one open item, then discarded. */
async function discardedPad(f: Awaited<ReturnType<typeof fixture>>) {
  const created = await f.engine.scratchCreate({
    anchors: [f.task, f.delivery],
    project: 'DSC',
    title: 'Journal',
  });
  const noted = await f.engine.scratchCheckpoint({
    content: 'tried the cache',
    expectedUpdatedAt: created.updatedAt,
    id: created.id,
  });
  const open = await f.engine.scratchAgendaAdd({
    content: 'still open',
    expectedUpdatedAt: noted.updatedAt,
    id: created.id,
  });
  await f.engine.scratchDiscard({
    expectedUpdatedAt: open.updatedAt,
    force: true,
    id: created.id,
    reason: ' the approach is dead ',
  });
  return { before: open, pad: await f.engine.scratchGet({ id: created.id }) };
}

beforeAll(bootPglite);

describe.each(backends)('scratchpad discard ($name)', (backend) => {
  test('a discarded pad keeps its record and leaves every live read', async () => {
    const f = await fixture(backend);
    try {
      await f.engine.start({ id: f.task });
      const { before, pad } = await discardedPad(f);

      expect(pad).toEqual({
        ...before,
        discardReason: 'the approach is dead',
        discardedAt: pad.updatedAt,
        updatedAt: pad.updatedAt,
      });
      expect(pad.updatedAt.valueOf()).toBeGreaterThan(before.updatedAt.valueOf());

      expect(await f.engine.scratchList({ project: 'DSC' })).toEqual([]);
      const overview = await f.engine.overview({ project: 'DSC' });
      expect(overview.scratchpads).toEqual({ count: 0, scratchpads: [] });
      expect((await f.engine.getDelivery({ id: f.delivery })).journal).toEqual({
        artifacts: [],
        scratchpad: null,
      });
    } finally {
      await f.close();
    }
  });

  test('a new pad can take over the delivery of a discarded one', async () => {
    const f = await fixture(backend);
    try {
      await discardedPad(f);
      const next = await f.engine.scratchCreate({
        anchors: [f.delivery],
        project: 'DSC',
        title: 'Second journal',
      });
      expect((await f.engine.getDelivery({ id: f.delivery })).journal.scratchpad).toBe(next.id);
    } finally {
      await f.close();
    }
  });

  test('an export and import keep a discarded pad beside the live one', async () => {
    const f = await fixture(backend);
    const target = await backend.make();
    try {
      const { pad } = await discardedPad(f);
      await f.engine.scratchCreate({ anchors: [f.delivery], project: 'DSC', title: 'Live' });
      const exported = await f.store.export();
      await target.store.import(documentSource(exported), { dryRun: false, mode: 'fresh' });
      expect(await new LocalEngine(target.store).scratchGet({ id: pad.id })).toEqual(pad);
      const resumed = await target.store.import(documentSource(exported), {
        dryRun: false,
        mode: 'resume',
      });
      expect(resumed.created).toBe(0);
    } finally {
      await target.close();
      await f.close();
    }
  });

  test('a resume adds a live pad beside a stored discarded one, and the reverse', async () => {
    const f = await fixture(backend);
    const target = await backend.make();
    try {
      const { pad } = await discardedPad(f);
      const live = await f.engine.scratchCreate({
        anchors: [f.delivery],
        project: 'DSC',
        title: 'Live',
      });
      const exported = await f.store.export();
      const without = (id: string): StoreExport => ({
        ...exported,
        scratchpads: exported.scratchpads.filter((row) => row.id !== id),
      });
      for (const [first, label] of [
        [live.id, 'stored discarded, incoming live'],
        [pad.id, 'stored live, incoming discarded'],
      ] as const) {
        const store = await backend.make();
        try {
          await store.store.import(documentSource(without(first)), {
            dryRun: false,
            mode: 'fresh',
          });
          await store.store.import(documentSource(exported), { dryRun: false, mode: 'resume' });
          expect((await store.store.export()).scratchpads, label).toEqual(exported.scratchpads);
        } finally {
          await store.close();
        }
      }
    } finally {
      await target.close();
      await f.close();
    }
  });
});
