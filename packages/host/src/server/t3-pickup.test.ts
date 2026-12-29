import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import { LocalEngine, parseSecretKey, sealSecret } from '@mimir/core';
import { createTestStore, enableWorkflowForTest } from '@mimir/core/testing';
import type { TestStore } from '@mimir/core/testing';

import { createT3Adapter, T3_SECRET_NAME } from './t3';
import type { T3AdapterOptions } from './t3';
import { parseT3LaunchInput } from './t3-input';
import type { T3Settings } from './t3-settings';
import type { T3LaunchedThread } from './t3-states';
import { memorySecrets, STUB_ACCESS_TOKEN, stubT3 } from './t3-stub';
import type { StubLaunchReply } from './t3-stub';

/*
 * A launch while the project's workflow is on, over a real board and a stub
 * T3: what the operator was shown is checked before T3 is called and again
 * when the task is reserved, and permission comes only with that reservation.
 */

const T3 = 'https://t3.example';
const KEY = parseSecretKey(Buffer.alloc(32, 7).toString('base64'))!;
const NOW = Date.parse('2026-12-29T12:00:00.000Z');
const ID = 'AUR-3';
const settings: T3Settings = {
  consoleUrl: 'https://mimir.example',
  enabled: true,
  key: KEY,
  problems: [],
  url: T3,
};
const THREAD: T3LaunchedThread = {
  environmentId: 'env-valhalla',
  label: 'Valhalla',
  threadId: 'thread-1',
};
/** The handles a session outside this launch claims the task with. */
const RIVAL = { harness: 'codex', host: 'laptop', session: 'rival' };

let image: Uint8Array;
let fixture: TestStore;
let engine: LocalEngine;

beforeAll(async () => {
  const seed = await createTestStore();
  const seeded = new LocalEngine(seed.store.withCaller('console'));
  await seeded.create({
    key: 'AUR',
    name: 'Aurora',
    remote: 'git@github.com:example/aurora.git',
    type: 'project',
  });
  await seeded.create({ parent: 'AUR', title: 'File support', type: 'initiative' });
  await seeded.create({ parent: 'AUR-1', title: 'Import', type: 'phase' });
  await seeded.create({
    description: 'Read a CSV file.',
    parent: 'AUR-2',
    title: 'Read CSV',
    type: 'task',
  });
  await enableWorkflowForTest(seed.db, 'AUR');
  image = seed.image();
  await seed.close();
});

beforeEach(async () => {
  fixture = await createTestStore(image);
  engine = new LocalEngine(fixture.store.withCaller('console'));
});
afterEach(() => fixture.close());

const pickupVersion = async () => {
  const pickup = await engine.console.pickup({ id: ID });
  if (pickup === null) {
    throw new Error('the fixture has no workflow');
  }
  return pickup.version;
};

const answer = async (action: 'approve' | 'approve_and_start') =>
  engine.console.answerPickup({
    action,
    id: ID,
    merge_by: 'operator',
    method: 'squash',
    target: 'main',
    version: await pickupVersion(),
  });

const board = async () => {
  const { status } = await engine.agreement({ id: ID });
  const task = await engine.getNode({ id: ID });
  return {
    approval: status.state,
    authorized: status.authorized,
    lifecycle: task.lifecycle,
    session: task.session ?? null,
  };
};

const turnOff = () =>
  fixture.db.deleteFrom('workflow_activation').where('project_key', '=', 'AUR').execute();

type Reserve = LocalEngine['console']['reservePickup'];
const reserveForReal: Reserve = (input) => engine.console.reservePickup(input);

/** The agent in the launched thread starts the task. */
const startHere = () =>
  engine.start({ harness: 't3', host: 'env-valhalla', id: ID, session: 'thread-1' });

/**
 * The adapter over the real Engine. `during` runs while T3 makes the thread,
 * before its reply; `atWake` as T3 receives the message that the task is
 * queued; `reserve` stands in front of the Engine's own reservation; and
 * `unreadable` makes every task read fail.
 */
function harness(launchReply: StubLaunchReply = 'answer') {
  const stub = stubT3({
    configured: 'env-valhalla',
    environments: {
      'env-valhalla': {
        label: 'Valhalla',
        projects: [{ id: 'p-aurora', remoteUrl: 'git@github.com:example/aurora.git', title: 'A' }],
        providers: [
          {
            displayName: 'Codex',
            models: [{ id: 'sol', options: [] }],
            providerInstanceId: 'codex',
          },
        ],
      },
    },
    launchReply,
    links: [],
    origin: T3,
  });
  const control: {
    atCatalog?: () => Promise<unknown>;
    atWake?: () => Promise<unknown>;
    during?: () => Promise<unknown>;
    reservations: number;
    reserve?: (input: Parameters<Reserve>[0], real: Reserve) => ReturnType<Reserve>;
    unreadable: boolean;
  } = { reservations: 0, unreadable: false };
  const seen = {
    console: {
      pickup: (input: { id: string }) => engine.console.pickup(input),
      pickupReservation: (input: { id: string; requestKey: string }) =>
        engine.console.pickupReservation(input),
      reservePickup: (input: Parameters<Reserve>[0]) => {
        control.reservations += 1;
        return (control.reserve ?? ((sent, reserve) => reserve(sent)))(input, reserveForReal);
      },
    },
    getDelivery: (input: { id: string }) => engine.getDelivery(input),
    getNode: (input: Parameters<LocalEngine['getNode']>[0]) => {
      if (control.unreadable) {
        throw new Error('store down');
      }
      return engine.getNode(input);
    },
    queue: (input: Parameters<LocalEngine['queue']>[0]) => engine.queue(input),
  } as unknown as T3AdapterOptions['engine'];
  const secrets = memorySecrets();
  secrets.rows.set(
    T3_SECRET_NAME,
    sealSecret(
      KEY,
      T3_SECRET_NAME,
      JSON.stringify({
        accessToken: STUB_ACCESS_TOKEN,
        expiresAt: new Date(NOW + 1_000_000).toISOString(),
        issuer: T3,
      }),
    ),
  );
  const logs: string[] = [];
  const adapter = createT3Adapter({
    clock: () => NOW,
    engine: seen,
    fetch: async (input, init) => {
      const body = typeof init.body === 'string' ? init.body : '';
      if (body.includes('"name":"t3_project_list"')) {
        await control.atCatalog?.();
      }
      if (body.includes('"name":"t3_thread_launch"')) {
        await control.during?.();
      }
      if (body.includes('"name":"t3_thread_send"')) {
        await control.atWake?.();
      }
      return stub.fetch(input, init);
    },
    log: (line) => logs.push(line),
    secrets,
    settings,
    timeoutMs: 1000,
    version: '0.38.0',
  });
  /** Launch with the version the operator was shown; none sends no version. */
  const launch = (version: string | undefined, change: Record<string, unknown> = {}) =>
    adapter.launch(
      parseT3LaunchInput({
        attempt: 'attempt-0000000001',
        environmentId: 'env-valhalla',
        interactionMode: 'default',
        model: { instanceId: 'codex', model: 'sol', options: [] },
        projectId: 'p-aurora',
        runtimeMode: 'full-access',
        task: ID,
        workspace: { branch: 'aur-3/csv', type: 'worktree' },
        ...(version === undefined ? {} : { pickupVersion: version }),
        ...change,
      }),
    );
  return { control, launch, logs, stub };
}

const queuedHere = { lifecycle: 'queued', session: 'thread-1' } as const;
const untouched = { lifecycle: 'todo', session: null } as const;

describe('a launch from what the operator was shown', () => {
  test('of approved work gives permission with the reservation, then tells the thread', async () => {
    await answer('approve');
    const h = harness();
    expect(await h.launch(await pickupVersion())).toEqual({ state: 'launched', ...THREAD });
    // Launching never starts the task: the agent does.
    expect(await board()).toEqual({ approval: 'current', authorized: true, ...queuedHere });
    expect(await engine.getNode({ id: ID })).toMatchObject({
      branch: 'aur-3/csv',
      harness: 't3',
      host: 'env-valhalla',
    });
    const [opening] = h.stub.launches;
    expect(opening).toMatchObject({ clientRequestId: `mimir:${ID}:attempt-0000000001` });
    expect(String(opening?.message)).toStartWith(`Work ${ID}, but wait`);
    expect(h.stub.wakes).toEqual([
      {
        clientRequestId: `mimir:queued:${ID}:attempt-0000000001`,
        environmentId: 'env-valhalla',
        message: expect.stringContaining(`${ID} is queued for this thread`),
        mode: 'auto',
        threadId: 'thread-1',
      },
    ]);
  });

  test('of work with no agreement opens grooming and gives neither approval nor permission', async () => {
    const h = harness();
    expect(await h.launch(await pickupVersion())).toEqual({ state: 'launched', ...THREAD });
    expect(await board()).toEqual({ approval: 'missing', authorized: false, ...queuedHere });
    const message = String(h.stub.launches[0]?.message);
    expect(message).toStartWith(`Groom ${ID}`);
    expect(message).toContain('one reply that both agrees to the terms and tells you to start');
    expect(h.stub.wakes).toHaveLength(1);
  });

  test('an edit while T3 checks the destination stops the launch before a thread opens', async () => {
    await answer('approve');
    const h = harness();
    h.control.atCatalog = () => engine.update({ id: ID, title: 'Read JSON' });
    expect(await h.launch(await pickupVersion())).toEqual({ state: 'changed' });
    expect(h.stub.launches).toHaveLength(0);
    expect(h.control.reservations).toBe(0);
    expect(await board()).toEqual({ approval: 'outdated', authorized: false, ...untouched });
  });

  test('stops before T3 when the task, the terms, or the workflow is not what was shown', async () => {
    const shown = await pickupVersion();
    const cases: [string, () => Promise<unknown>, string | undefined][] = [
      ['no version sent', async () => {}, undefined],
      ['the title changed', () => engine.update({ id: ID, title: 'Read JSON' }), shown],
      [
        'the terms changed',
        async () => {
          await engine.update({ id: ID, title: 'Read CSV' });
          await answer('approve');
        },
        shown,
      ],
      ['the workflow went off', turnOff, shown],
    ];
    for (const [name, change, version] of cases) {
      await change();
      const before = await board();
      const h = harness();
      expect(await h.launch(version), name).toEqual({ state: 'changed' });
      expect(h.stub.requests, name).toEqual([]);
      expect(h.control.reservations, name).toBe(0);
      expect(await board(), name).toEqual(before);
    }
    // With the workflow off and no version shown, a launch queues as it always has.
    const off = harness();
    expect(await off.launch(undefined)).toEqual({ state: 'launched', ...THREAD });
    expect(off.stub.launches[0]?.message).toBe(`Work ${ID}.`);
    expect(off.stub.wakes).toEqual([]);
    expect(off.control.reservations).toBe(0);
  });
});

describe('a change while T3 makes the thread', () => {
  test.each<[string, () => Promise<unknown>]>([
    ['the text', () => engine.update({ description: 'Read any file.', id: ID })],
    ['the workflow going off', turnOff],
  ])('%s reserves nothing and names the thread', async (_name, change) => {
    await answer('approve');
    const h = harness();
    h.control.during = change;
    expect(await h.launch(await pickupVersion())).toEqual({ state: 'changed', thread: THREAD });
    expect(await board()).toMatchObject({ authorized: false, ...untouched });
    expect(h.stub.wakes).toEqual([]);
  });

  test('choosing again with the new version uses the thread the attempt already made', async () => {
    await answer('approve');
    const h = harness();
    const shown = await pickupVersion();
    h.control.during = () => engine.update({ id: ID, title: 'Read JSON' });
    expect((await h.launch(shown)).state).toBe('changed');
    // The old click still stands for nothing.
    expect(await h.launch(shown)).toEqual({ state: 'changed', thread: THREAD });
    expect(await h.launch(await pickupVersion())).toEqual({ state: 'launched', ...THREAD });
    expect(h.stub.launches).toHaveLength(1);
    expect(await board()).toEqual({ approval: 'outdated', authorized: false, ...queuedHere });
  });

  test('another session taking the task keeps it, and gains no permission from this launch', async () => {
    await answer('approve');
    const h = harness();
    h.control.during = () => engine.queue({ id: ID, ...RIVAL });
    const taken = { ...RIVAL, state: 'taken', thread: THREAD } as const;
    const shown = await pickupVersion();
    expect(await h.launch(shown)).toEqual(taken);
    expect(await h.launch(shown)).toEqual(taken);
    expect(await board()).toMatchObject({
      authorized: false,
      lifecycle: 'queued',
      session: 'rival',
    });
    expect(h.stub.launches).toHaveLength(1);
    expect(h.stub.wakes).toEqual([]);
  });

  test('a task assigned to another session before it is queued is taken, before T3 or during', async () => {
    await answer('approve');
    const shown = await pickupVersion();
    const assign = () => engine.update({ id: ID, ...RIVAL });
    const during = harness();
    during.control.during = assign;
    expect(await during.launch(shown)).toEqual({ ...RIVAL, state: 'taken', thread: THREAD });
    const before = harness();
    expect(await before.launch(shown)).toEqual({ ...RIVAL, state: 'taken' });
    expect(before.stub.requests).toEqual([]);
    expect(await board()).toMatchObject({ authorized: false, lifecycle: 'todo', session: 'rival' });
  });

  test('a hold keeps the task off the queue, without permission, until a retry finds it lifted', async () => {
    await answer('approve');
    const h = harness();
    h.control.during = () => engine.park({ id: ID, reason: 'later' });
    const shown = await pickupVersion();
    for (let tries = 0; tries < 2; tries += 1) {
      expect(await h.launch(shown)).toMatchObject({ state: 'not_queued', ...THREAD });
      expect(await board()).toMatchObject({ authorized: false, ...untouched });
    }
    await engine.unpark({ id: ID });
    expect(await h.launch(shown)).toEqual({ state: 'launched', ...THREAD });
    expect(h.stub.launches).toHaveLength(1);
  });
});

describe('an agent that acts before it is told', () => {
  test('cannot start before the reservation, and can once the message arrives', async () => {
    await answer('approve');
    const h = harness();
    let early: unknown;
    h.control.during = async () => {
      early = await startHere().catch((error: unknown) => error);
    };
    h.control.atWake = startHere;
    expect((await h.launch(await pickupVersion())).state).toBe('launched');
    expect(early).toMatchObject({ code: 'conflict' });
    expect((await board()).lifecycle).toBe('in_progress');
  });

  test('that already had permission keeps its start, and is not told to begin again', async () => {
    await answer('approve_and_start');
    const h = harness();
    h.control.during = startHere;
    const shown = await pickupVersion();
    expect(await h.launch(shown)).toEqual({ state: 'launched', ...THREAD });
    expect(await h.launch(shown)).toEqual({ state: 'launched', ...THREAD });
    expect((await board()).lifecycle).toBe('in_progress');
    expect(h.stub.wakes).toEqual([]);
  });
});

describe('a lost answer', () => {
  test('from T3 is retried as the same request and reserves once', async () => {
    await answer('approve');
    const h = harness('drop');
    const shown = await pickupVersion();
    expect(await h.launch(shown)).toEqual({ state: 'unreachable' });
    expect(await board()).toMatchObject({ authorized: false, ...untouched });
    h.stub.setLaunchReply('answer');
    expect(await h.launch(shown)).toEqual({ state: 'launched', ...THREAD });
    expect(h.stub.launches[1]).toEqual(h.stub.launches[0]);
    expect(h.stub.threads.size).toBe(1);
    expect(h.control.reservations).toBe(1);
  });

  test('from a reservation that landed is settled by reading the board', async () => {
    await answer('approve');
    const h = harness();
    h.control.reserve = async (input, real) => {
      await real(input);
      throw new Error('connection lost');
    };
    expect(await h.launch(await pickupVersion())).toEqual({ state: 'launched', ...THREAD });
    expect(h.stub.wakes).toHaveLength(1);
  });

  test('that the board cannot settle reads unconfirmed, and a retry repeats no write that landed', async () => {
    await answer('approve');
    const h = harness();
    const shown = await pickupVersion();
    h.control.reserve = async (input, real) => {
      await real(input);
      h.control.unreadable = true;
      throw new Error('connection lost');
    };
    expect(await h.launch(shown)).toEqual({ state: 'unconfirmed', ...THREAD });
    expect(h.stub.wakes).toEqual([]);
    expect(h.logs.some((line) => line.includes('t3_reserve_fault'))).toBe(true);
    expect(h.logs.join('\n')).not.toContain('connection lost');
    h.control.unreadable = false;
    expect(await h.launch(shown)).toEqual({ state: 'launched', ...THREAD });
    expect(h.control.reservations).toBe(1);
    expect(h.stub.launches).toHaveLength(1);
    expect(h.stub.wakes).toHaveLength(1);
  });

  test('from a reservation that did not land is retried for the same thread', async () => {
    await answer('approve');
    const h = harness();
    const shown = await pickupVersion();
    h.control.reserve = async () => {
      h.control.reserve = undefined;
      throw new Error('connection lost');
    };
    expect(await h.launch(shown)).toEqual({ state: 'unconfirmed', ...THREAD });
    expect(await board()).toMatchObject({ authorized: false, ...untouched });
    expect(await h.launch(shown)).toEqual({ state: 'launched', ...THREAD });
    expect(h.stub.launches).toHaveLength(1);
  });

  test('is not mistaken for a reservation when the agent only put its thread on the task', async () => {
    await answer('approve');
    const h = harness();
    const shown = await pickupVersion();
    h.control.during = () =>
      engine.update({ harness: 't3', host: 'env-valhalla', id: ID, session: 'thread-1' });
    h.control.reserve = async () => {
      h.control.reserve = undefined;
      throw new Error('connection lost');
    };
    expect(await h.launch(shown)).toEqual({ state: 'unconfirmed', ...THREAD });
    expect(await h.launch(shown)).toEqual({ state: 'launched', ...THREAD });
    expect(await board()).toEqual({ approval: 'current', authorized: true, ...queuedHere });
  });
});

describe('the message that the task is queued', () => {
  test.each<StubLaunchReply>(['drop', 'is_error'])(
    'that fails (%s) leaves the reservation, and a retry sends only the message',
    async (failure) => {
      await answer('approve');
      const h = harness();
      h.stub.setWakeReply(failure);
      const shown = await pickupVersion();
      expect(await h.launch(shown)).toEqual({ state: 'untold', ...THREAD });
      const reserved = await board();
      expect(reserved).toMatchObject({ authorized: true, ...queuedHere });
      const { version } = await engine.agreement({ id: ID });
      h.stub.setWakeReply('answer');
      expect(await h.launch(shown)).toEqual({ state: 'launched', ...THREAD });
      // Once told, the attempt has nothing left to send.
      expect(await h.launch(shown)).toEqual({ state: 'launched', ...THREAD });
      expect(h.stub.wakes).toHaveLength(2);
      expect(h.stub.wakes[1]).toEqual(h.stub.wakes[0]);
      expect(h.stub.launches).toHaveLength(1);
      expect(h.control.reservations).toBe(1);
      expect(await board()).toEqual(reserved);
      expect((await engine.agreement({ id: ID })).version).toBe(version);
    },
  );

  test('is not repeated by two clicks of one attempt', async () => {
    await answer('approve');
    const h = harness();
    const shown = await pickupVersion();
    const both = await Promise.all([h.launch(shown), h.launch(shown)]);
    expect(both).toEqual([
      { state: 'launched', ...THREAD },
      { state: 'launched', ...THREAD },
    ]);
    expect(h.stub.launches).toHaveLength(1);
    expect(h.stub.wakes).toHaveLength(1);
    expect(h.control.reservations).toBe(1);
  });
});

test('a missed notification never restores a cancelled reservation, even after restart', async () => {
  await answer('approve_and_start');
  const first = harness();
  first.stub.setWakeReply('drop');
  const shown = await pickupVersion();
  expect(await first.launch(shown)).toEqual({ state: 'untold', ...THREAD });
  await engine.unqueue({ id: ID, reason: 'Release the thread' });
  const retry = harness();
  for (const h of [first, retry]) {
    const sent = h.stub.wakes.length;
    const created = h.stub.launches.length;
    const writes = h.control.reservations;
    expect(await h.launch(shown, { notifyOnly: true })).toEqual({
      released: true,
      state: 'not_ready',
    });
    expect(await h.launch(shown)).toEqual({ released: true, state: 'not_ready' });
    expect(h.stub.wakes).toHaveLength(sent);
    expect(h.stub.launches).toHaveLength(created);
    expect(h.control.reservations).toBe(writes);
  }
  expect(await board()).toMatchObject({ ...untouched, authorized: true });
});

test('a missed grooming wake survives a later approval and restart with its original receipt', async () => {
  const first = harness();
  first.stub.setWakeReply('drop');
  const shown = await pickupVersion();
  expect(await first.launch(shown)).toEqual({ state: 'untold', ...THREAD });
  await answer('approve_and_start');
  const before = await board();
  const retry = harness();
  expect(await retry.launch(shown, { notifyOnly: true })).toEqual({ state: 'launched', ...THREAD });
  expect(retry.stub.wakes).toEqual(first.stub.wakes);
  expect(retry.stub.launches).toHaveLength(0);
  expect(retry.control.reservations).toBe(0);
  expect(await board()).toEqual(before);
});

test('after a host restart only the original attempt can recover a missed reservation wake', async () => {
  await answer('approve');
  const first = harness();
  first.stub.setWakeReply('drop');
  const shown = await pickupVersion();
  expect(await first.launch(shown)).toEqual({ state: 'untold', ...THREAD });
  const before = await board();
  const retry = harness();
  expect((await retry.launch(shown, { attempt: 'another-attempt-001' })).state).toBe('taken');
  expect(retry.stub.wakes).toHaveLength(0);
  expect(await retry.launch(shown)).toEqual({ state: 'launched', ...THREAD });
  expect(retry.stub.wakes).toEqual(first.stub.wakes);
  expect(retry.stub.launches).toHaveLength(0);
  expect(retry.control.reservations).toBe(0);
  expect(await board()).toEqual(before);
});

test.each([false, true])(
  'switch-off keeps a missed wake recoverable (host restarted: %s)',
  async (restart) => {
    await answer('approve');
    const first = harness();
    first.stub.setWakeReply('drop');
    const shown = await pickupVersion();
    expect(await first.launch(shown)).toEqual({ state: 'untold', ...THREAD });
    const project = 'AUR';
    const { generation, version, revision } = await engine.workflow({ project });
    await engine.console.setWorkflowEnabled({
      enabled: false,
      generation,
      project,
      revision,
      version,
    });
    expect(await engine.console.pickup({ id: ID })).toBeNull();
    const before = await engine.agreement({ history: true, id: ID });
    const retry = restart ? harness() : first;
    const { reservations } = retry.control;
    const { length: launches } = retry.stub.launches;
    const { length: wakes } = retry.stub.wakes;
    retry.stub.setWakeReply('answer');
    expect(await retry.launch(shown, { notifyOnly: true })).toEqual({
      state: 'launched',
      ...THREAD,
    });
    expect(retry.stub.wakes).toHaveLength(wakes + 1);
    expect(retry.stub.wakes.at(-1)).toEqual(first.stub.wakes[0]);
    expect(retry.control.reservations).toBe(reservations);
    expect(retry.stub.launches).toHaveLength(launches);
    expect(await engine.agreement({ history: true, id: ID })).toEqual(before);
    expect(await board()).toMatchObject(queuedHere);
    await engine.unqueue({ id: ID, reason: 'Another session takes over' });
    if (restart) {
      await engine.queue({ id: ID, ...RIVAL });
    }
    const stale = harness();
    expect(await stale.launch(shown, { notifyOnly: true })).toEqual({
      released: true,
      state: 'not_ready',
    });
    expect(stale.stub.wakes).toHaveLength(0);
    expect(stale.stub.launches).toHaveLength(0);
    expect(stale.control.reservations).toBe(0);
  },
);
