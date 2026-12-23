import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { encodeCaller } from '@mimir/contract';
import type { Engine } from '@mimir/contract';
import { LocalEngine } from '@mimir/core';
import { backends, bootPglite, WINDOW_VERSION } from '@mimir/core/testing';
import type { Instance } from '@mimir/core/testing';

import { RemoteEngine } from './client';
import { createEngineHandler } from './server';

// The caller is a column each backend's own DDL adds and its driver writes, so this runs on both.

const TOKEN = 'laptop-token';

beforeAll(bootPglite);

/** The callers on one history, in log order. */
const callers = (history: readonly { caller: string | null }[] | undefined) =>
  history?.map((entry) => entry.caller);

describe.each(backends)('history callers ($name)', (backend) => {
  let instance: Instance;
  let engine: Engine;
  let consoleEngine: Engine;
  let remote: Engine;

  beforeAll(async () => {
    instance = await backend.make();
    engine = new LocalEngine(instance.store);
    consoleEngine = new LocalEngine(instance.store.withCaller('console'));
    const forDevice = (name: string) =>
      new LocalEngine(instance.store.withCaller(encodeCaller({ kind: 'device', name })));
    const handle = createEngineHandler(forDevice, {
      verifyToken: async (token) => (token === TOKEN ? 'laptop' : null),
      version: WINDOW_VERSION,
    });
    remote = new RemoteEngine({
      fetch: async (input, init) => {
        const response = await handle(new Request(input, init));
        return { json: () => response.json(), ok: response.ok };
      },
      headers: { authorization: `Bearer ${TOKEN}` },
      url: 'http://engine.test/trpc',
      version: WINDOW_VERSION,
    });
    await engine.create({ key: 'CAL', name: 'Callers', type: 'project' });
    await engine.create({ parent: 'CAL', title: 'Plan', type: 'initiative' });
    await engine.create({ parent: 'CAL-1', title: 'Phase', type: 'phase' });
    await engine.create({ parent: 'CAL-2', title: 'Task', type: 'task' });
  });

  afterAll(async () => instance.close());

  test('each write stores the device that sent it, or the console', async () => {
    const seed = await remote.seedCreate({ kind: 'idea', project: 'CAL', title: 'Seed' });
    await remote.park({ id: seed.id });
    const delivery = await remote.deliveryCreate({
      agreement: 'Do it',
      phase: 'CAL-2',
      tasks: ['CAL-3'],
      title: 'Attempt',
    });
    await remote.deliveryStart({ id: delivery.id });
    const decided = await remote.decide({
      class: 'other',
      options: ['A', 'B'],
      project: 'CAL',
      question: 'Which?',
      recommended: 1,
      tasks: ['CAL-3'],
    });
    await remote.start({ id: 'CAL-3' });
    await consoleEngine.submit({ id: 'CAL-3' });
    await consoleEngine.unpark({ id: seed.id });
    await consoleEngine.deliveryPark({ id: delivery.id, reason: 'later' });
    const confirmed = await consoleEngine.confirm({ id: decided.id });

    const change = await remote.guidanceOpen({
      drafts: [
        {
          action: 'add',
          applies_to: 'All work',
          kind: 'principle',
          title: 'Rule',
          why: 'It matters',
          wording: 'Do it.',
        },
      ],
      project: 'CAL',
      reason: 'Start',
      session: 's-1',
      title: 'Rules',
    });
    await consoleEngine.guidanceDecline({ id: change.id, reason: 'No', revision: 1 });

    // The echo of a write reads as a later read does.
    expect(callers(decided.history)).toEqual(['device:laptop']);
    expect(callers(confirmed.history)).toEqual(['device:laptop', 'console']);
    expect(callers((await engine.getNode({ facets: ['history'], id: 'CAL-3' })).history)).toEqual([
      'device:laptop',
      'console',
    ]);
    expect(callers((await engine.getSeed({ id: seed.id })).history)).toEqual([
      'device:laptop',
      'console',
    ]);
    // The member's join, the start, then the console's hold.
    expect(callers((await engine.getDelivery({ id: delivery.id })).history)).toEqual([
      'device:laptop',
      'device:laptop',
      'console',
    ]);
    expect(callers((await engine.getDecision({ id: decided.id })).history)).toEqual([
      'device:laptop',
      'console',
    ]);
    expect(
      callers((await engine.getGuidanceChange({ history: true, id: change.id })).history),
    ).toEqual(['device:laptop', 'console']);
  });

  test('a write with no caller stores null', async () => {
    await engine.create({ parent: 'CAL-2', title: 'Unnamed', type: 'task' });
    await engine.start({ id: 'CAL-4' });
    expect(callers((await engine.getNode({ facets: ['history'], id: 'CAL-4' })).history)).toEqual([
      null,
    ]);
  });
});
