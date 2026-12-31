import { afterEach, beforeEach, expect, test } from 'bun:test';

import { LocalEngine } from './engine';
import { errorOf, sqliteInstance } from './testing/conformance';
import type { Instance } from './testing/conformance';

const project = 'AUR';
const id = 'AUR-3';
const phase = 'AUR-2';
let f: Instance;
let engine: LocalEngine;
beforeEach(async () => {
  f = await sqliteInstance();
  engine = new LocalEngine(f.store.withCaller('console'));
  await engine.create({ key: project, name: 'Aurora', type: 'project' });
  await engine.create({ parent: project, title: 'Plan', type: 'initiative' });
  await engine.create({ parent: 'AUR-1', title: 'Import', type: 'phase' });
  await engine.create({
    description: 'Accept empty files',
    parent: phase,
    title: 'Read CSV',
    type: 'task',
  });
});
afterEach(() => f.close());
const reservation = {
  environmentId: 'env',
  id,
  receipt: { label: 'Laptop', prompt: 'Work AUR-3.', requestKey: 'request' },
  threadId: 'thread',
};

test('only a console launch can write or retrieve a reservation receipt', async () => {
  const device = new LocalEngine(f.store.withCaller('device:laptop'));
  await engine.console.reservePickup(reservation);
  expect(
    (await errorOf(device.console.pickupReservation({ id, requestKey: 'request' }))).code,
  ).toBe('validation');
  expect(
    (await errorOf(device.console.acknowledgePickup({ id, requestKey: 'request' }))).code,
  ).toBe('validation');
  expect((await errorOf(device.console.reservePickup(reservation))).code).toBe('validation');
});

test('a competing assignment wins over a late launch without a false receipt', async () => {
  await engine.update({ harness: 'codex', id, session: 'other' });
  expect((await errorOf(engine.console.reservePickup(reservation))).code).toBe('conflict');
  expect(await engine.console.pickupReservation({ id, requestKey: 'request' })).toBeNull();
  expect((await engine.getNode({ id })).session).toBe('other');
});
