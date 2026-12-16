import { beforeAll, describe, expect, setSystemTime, test } from 'bun:test';

import { createInitiative, createPhase, createProject, createTask } from './create';
import { LocalEngine } from './engine';
import { bootPglite } from './store-postgres/testing';
import { backends } from './testing/conformance';
import { documentSource } from './transfer-source';

const BASE = Date.UTC(2026, 10, 16, 9, 0, 0);
const step = (second: number): void => {
  setSystemTime(new Date(BASE + second * 1000));
};

describe.each(backends)('the since read of imported times ($name)', (backend) => {
  beforeAll(bootPglite);

  test('an offset-spelled member transition reads at its instant, and one with no instant stays out', async () => {
    step(0);
    const f = await backend.make();
    const g = await backend.make();
    try {
      const engine = new LocalEngine(f.store);
      await createProject(f.store, { key: 'SNI', name: 'Since import' });
      const initiative = await createInitiative(f.store, { projectId: 'SNI', title: 'Plan' });
      const phase = await createPhase(f.store, { parentId: initiative.id, title: 'Phase' });
      const task = await createTask(f.store, { parentId: phase.id, title: 'Member' });
      const delivery = await engine.deliveryCreate({
        phase: phase.id,
        tasks: [task.id],
        title: 'Run',
      });
      step(20);
      await engine.park({ id: task.id, reason: 'waiting' });
      step(30);
      await engine.unpark({ id: task.id });
      const document = await f.store.export();
      const [parked, unparked] = document.transitions.filter((row) => row.node_id === task.id);
      if (parked === undefined || unparked === undefined) {
        throw new Error('the fixture logged no hold');
      }
      // 09:00:20 UTC spelled with an offset, and a value that is no instant at all.
      parked.at = '2026-11-16T04:00:20.000-05:00';
      unparked.at = 'unknown';
      await g.store.import(documentSource(document), { dryRun: false, mode: 'fresh' });
      const read = await new LocalEngine(g.store).deliverySince({
        id: delivery.id,
        since: new Date('2000-01-01T00:00:00.000Z'),
      });
      expect(
        read.events.filter((e) => e.kind === 'hold').map((e) => [e.to, e.at.toISOString()]),
      ).toEqual([['parked', '2026-11-16T09:00:20.000Z']]);
    } finally {
      setSystemTime();
      await f.close();
      await g.close();
    }
  });
});
