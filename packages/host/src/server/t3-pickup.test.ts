import { afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';

import { LocalEngine, parseSecretKey, sealSecret } from '@mimir/core';
import { createTestStore } from '@mimir/core/testing';
import type { TestStore } from '@mimir/core/testing';

import { createT3Adapter, T3_SECRET_NAME } from './t3';
import { parseT3LaunchInput } from './t3-input';
import type { T3Settings } from './t3-settings';
import type { T3LaunchedThread } from './t3-states';
import { memorySecrets, STUB_ACCESS_TOKEN, stubT3 } from './t3-stub';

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
  image = seed.image();
  await seed.close();
});

beforeEach(async () => {
  fixture = await createTestStore(image);
  engine = new LocalEngine(fixture.store.withCaller('console'));
});
afterEach(() => fixture.close());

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

function launchTarget() {
  return stubT3({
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
    links: [],
    origin: T3,
  });
}

function harness(stub = launchTarget()) {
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
    engine,
    fetch: stub.fetch,
    log: (line) => logs.push(line),
    secrets,
    settings,
    timeoutMs: 1000,
    version: '0.38.0',
  });
  const launch = (attempt = 'attempt-0000000001') =>
    adapter.launch(
      parseT3LaunchInput({
        attempt,
        environmentId: 'env-valhalla',
        interactionMode: 'default',
        model: { instanceId: 'codex', model: 'sol', options: [] },
        projectId: 'p-aurora',
        runtimeMode: 'full-access',
        task: ID,
        workspace: { branch: 'aur-3/csv', type: 'worktree' },
      }),
    );
  return { launch, stub };
}

test.each(['missing', 'current', 'outdated'])(
  'one T3 launch and a restart preserve the answer (%s)',
  async (approval) => {
    if (approval !== 'missing') {
      await engine.recordAgreement({
        action: 'approve',
        members: [{ id: ID, version: (await engine.agreement({ id: ID })).version }],
        method: 'squash',
        reply: 'Yes, for later.',
        target: 'main',
        terms: 'Test CSV',
      });
      if (approval === 'outdated') {
        await engine.update({ id: ID, title: 'Read TSV' });
      }
    }
    const first = harness();
    expect(await first.launch()).toEqual({ state: 'launched', ...THREAD });
    expect(first.stub.launches[0]).not.toHaveProperty('message');
    expect(first.stub.wakes[0]?.message).toBe(
      'Work AUR-3. Before starting, check the agreement and confirm Start in T3 queued the task for this thread.',
    );
    expect(first.stub.wakes).toHaveLength(1);
    expect(await board()).toEqual({
      approval,
      authorized: false,
      lifecycle: 'queued',
      session: THREAD.threadId,
    });
    const restart = harness();
    expect(await restart.launch()).toEqual({ state: 'launched', ...THREAD });
    expect(restart.stub.launches).toHaveLength(0);
    expect(restart.stub.wakes).toHaveLength(0);
    await engine.unqueue({ id: ID, reason: 'Cancel launch' });
    expect(await harness().launch()).toEqual({ state: 'not_ready' });
    expect((await board()).lifecycle).toBe('todo');
  },
);

test('a reply lost before queueing can be recovered after the host restarts', async () => {
  const stub = launchTarget();
  stub.setLaunchReply('drop');
  expect((await harness(stub).launch()).state).toBe('unreachable');
  expect(stub.threads.size).toBe(1);
  expect(await board()).toMatchObject({ lifecycle: 'todo', session: null });

  stub.setLaunchReply('answer');
  const restarted = harness(stub);
  expect(stub.launches).toHaveLength(1);
  expect(await restarted.launch()).toEqual({ state: 'launched', ...THREAD });
  expect(stub.launches[1]).toEqual(stub.launches[0]);
  expect(stub.threads.size).toBe(1);
  expect(await board()).toEqual({
    approval: 'missing',
    authorized: false,
    lifecycle: 'queued',
    session: THREAD.threadId,
  });
});

test('a newer launch cannot revive a cancelled reservation after restart', async () => {
  const stub = launchTarget();
  const a = 'attempt-0000000001';
  const b = 'attempt-0000000002';
  for (const attempt of [a, b]) {
    expect((await harness(stub).launch(attempt)).state).toBe('launched');
    await engine.unqueue({ id: ID, reason: 'Cancelled' });
  }
  const calls = stub.requests.length;
  for (const attempt of [a, b]) {
    expect((await harness(stub).launch(attempt)).state).toBe('not_ready');
  }
  expect(stub.requests).toHaveLength(calls);
  expect(await board()).toMatchObject({ lifecycle: 'todo', session: null });
});

test('a lost send acknowledgement retries the same prompt for the queued owner only', async () => {
  const stub = launchTarget();
  stub.setWakeReply('drop');
  expect(await harness(stub).launch()).toEqual({ state: 'not_sent', ...THREAD });
  expect(await board()).toMatchObject({ lifecycle: 'queued', session: THREAD.threadId });
  expect(stub.wakes[0]).toMatchObject({
    clientRequestId: 'mimir:work:AUR-3:attempt-0000000001',
    environmentId: THREAD.environmentId,
    mode: 'auto',
    threadId: THREAD.threadId,
  });
  // A change in guidance or title cannot change the body under a reused send ID.
  await engine.update({ id: ID, title: 'Read TSV' });
  stub.setWakeReply('answer');
  expect(await harness(stub).launch()).toEqual({ state: 'launched', ...THREAD });
  expect(stub.wakes[1]).toEqual(stub.wakes[0]);
  expect(stub.launches).toHaveLength(1);
  expect((await harness(stub).launch()).state).toBe('launched');
  expect(stub.wakes).toHaveLength(2);
});

test('a failed prompt cannot reach a thread after its reservation is released', async () => {
  const stub = launchTarget();
  stub.setWakeReply('is_error');
  expect((await harness(stub).launch()).state).toBe('not_sent');
  await engine.unqueue({ id: ID, reason: 'Cancelled' });
  await engine.queue({ harness: 't3', host: 'other', id: ID, session: 'another' });
  stub.setWakeReply('answer');
  expect((await harness(stub).launch()).state).toBe('taken');
  expect(stub.wakes).toHaveLength(1);
});

test('a task opens and receives its work prompt in one MCP session', async () => {
  const { launch, stub } = harness();
  expect((await launch()).state).toBe('launched');
  const opens = stub.requests.filter(({ body }) => body.includes('"method":"initialize"'));
  expect(opens).toHaveLength(1);
  expect(stub.wakes).toHaveLength(1);
});

test('a release during reconnect stops a pending prompt before dispatch', async () => {
  const stub = launchTarget();
  stub.setWakeReply('drop');
  expect((await harness(stub).launch()).state).toBe('not_sent');
  stub.setWakeReply('answer');
  const retry = harness({
    ...stub,
    fetch: async (url, init) => {
      if (typeof init.body === 'string' && init.body.includes('"method":"initialize"')) {
        await engine.unqueue({ id: ID, reason: 'Cancelled while reconnecting' });
      }
      return stub.fetch(url, init);
    },
  });
  expect((await retry.launch()).state).toBe('not_ready');
  expect(stub.wakes).toHaveLength(1);
  expect(await board()).toMatchObject({ lifecycle: 'todo', session: null });
});
