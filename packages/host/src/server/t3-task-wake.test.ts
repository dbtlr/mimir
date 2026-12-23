import { describe, expect, test } from 'bun:test';

import { parseSecretKey } from '@mimir/core';

import { blockedThread } from '../lib/blocked-thread';
import type { BlockedTask } from '../lib/blocked-thread';
import { createT3Adapter } from './t3';
import type { T3AdapterOptions } from './t3';
import type { T3Settings } from './t3-settings';
import { memorySecrets, stubT3 } from './t3-stub';

/*
 * Clearing a task's block in the console wakes the T3 thread the block came
 * from (docs/glossary.md, Wake).
 */

const CONSOLE = 'https://mimir.example';
const ATTEMPT = 'attempt-0123456789';
const THREAD = { host: 'env-valhalla', session: 'thread-1' };
const T3_RUN = { harness: 't3', ...THREAD };
const settings: T3Settings = {
  consoleUrl: CONSOLE,
  enabled: true,
  key: parseSecretKey(Buffer.alloc(32, 7).toString('base64'))!,
  problems: [],
  url: 'https://t3.example',
};

type Entry = NonNullable<BlockedTask['history']>[number];

const started: Entry = { handles: T3_RUN, kind: 'lifecycle', to: 'in_progress' };
const blocked = (handles?: Entry['handles']): Entry => ({ handles, kind: 'hold', to: 'blocked' });
const cleared: Entry = { kind: 'hold', to: 'none' };

describe('the thread a block came from', () => {
  test.each<[string, BlockedTask, typeof THREAD | null]>([
    ['the one the block cleared', { history: [started, blocked(T3_RUN), cleared] }, THREAD],
    [
      'the first block’s, when the agent blocked again without restating its handles',
      { history: [started, blocked(T3_RUN), cleared, blocked(), cleared] },
      THREAD,
    ],
    [
      'the live one, over the one a block cleared',
      { ...T3_RUN, history: [started, blocked({ ...T3_RUN, session: 'old' })], session: 'live' },
      { host: 'env-valhalla', session: 'live' },
    ],
    [
      'none while a session outside T3 holds the task',
      { harness: 'codex', history: [started, blocked(T3_RUN)], session: 'c-1' },
      null,
    ],
    [
      'none once a block by a session outside T3 followed',
      {
        history: [blocked(T3_RUN), cleared, blocked({ harness: 'codex', session: 'c-1' }), cleared],
      },
      null,
    ],
    [
      'none once an update moved the handles',
      { history: [blocked(T3_RUN), cleared, { handles: {}, kind: 'assignment', to: null }] },
      null,
    ],
    [
      'none once a park followed, even one that cleared nothing',
      { history: [blocked(T3_RUN), cleared, { kind: 'hold', to: 'parked' }, cleared, blocked()] },
      null,
    ],
    [
      'none once the task’s progress changed',
      {
        history: [blocked(T3_RUN), cleared, { kind: 'lifecycle', to: 'under_review' }, blocked()],
      },
      null,
    ],
    [
      'the one the block cleared, past a dependency and a move',
      {
        history: [
          blocked(T3_RUN),
          { kind: 'dependency', to: 'MMR-2' },
          { kind: 'move', to: 'MMR-9' },
        ],
      },
      THREAD,
    ],
    ['none for a task nobody ran', { history: [blocked()] }, null],
    [
      'none when the T3 host is missing',
      { history: [blocked({ harness: 't3', session: 's' })] },
      null,
    ],
    ['none when the history was not read', {}, null],
  ])('is %s', (_name, task, thread) => {
    expect(blockedThread(task)).toEqual(thread);
  });
});

async function setup(options: { enabled?: boolean; history?: Entry[] } = {}) {
  const stub = stubT3({
    configured: 'env-valhalla',
    environments: { 'env-valhalla': { label: 'Valhalla', projects: [] } },
    links: [],
    origin: 'https://t3.example',
  });
  const state = { failRead: false };
  const engine = {
    getNode: async ({ id }: { id: string }) => {
      if (state.failRead) {
        throw new Error('store down');
      }
      return { history: options.history ?? [started, blocked(T3_RUN), cleared], id };
    },
  } as unknown as T3AdapterOptions['engine'];
  const adapter = createT3Adapter({
    engine,
    fetch: stub.fetch,
    log: () => {},
    secrets: memorySecrets(),
    settings: options.enabled === false ? { enabled: false } : settings,
    timeoutMs: 1000,
    version: '0.35.0',
  });
  if (options.enabled !== false) {
    const authorize = await adapter.connect(CONSOLE);
    if (authorize.state !== 'authorize') {
      throw new Error(`connect answered ${authorize.state}`);
    }
    await adapter.callback(new Request(stub.approve(authorize.url)));
  }
  return { adapter, state, stub };
}

const reply = (h: Awaited<ReturnType<typeof setup>>) =>
  h.adapter.unblockAndWake(ATTEMPT, async () => ({ id: 'MMR-7', secret: 'the operator’s words' }));

describe('clearing a block', () => {
  test('sends the thread one fixed message that names the task and how to read the reply', async () => {
    const h = await setup();
    const { record, wake } = await reply(h);
    expect(record).toMatchObject({ id: 'MMR-7' });
    expect(wake).toEqual({ state: 'sent' });
    expect(h.stub.wakes).toEqual([
      expect.objectContaining({
        environmentId: 'env-valhalla',
        message:
          'Mimir: the operator cleared the block on MMR-7. Read the reply, if there is one, then carry on: mimir get MMR-7 --col history',
        threadId: 'thread-1',
      }),
    ]);
  });

  test('skips quietly with no thread on record, and on a host without T3', async () => {
    const none = await setup({ history: [blocked(), cleared] });
    expect((await reply(none)).wake).toEqual({ reason: 'no_thread', state: 'skipped' });
    const off = await setup({ enabled: false });
    expect((await reply(off)).wake).toEqual({ reason: 'unconfigured', state: 'skipped' });
    expect([...none.stub.wakes, ...off.stub.wakes]).toEqual([]);
  });

  test('that is refused throws and wakes nothing', async () => {
    const h = await setup();
    const refused = h.adapter.unblockAndWake(ATTEMPT, () =>
      Promise.reject(new Error('task is not blocked')),
    );
    expect(await refused.catch((error: Error) => error.message)).toBe('task is not blocked');
    expect(h.stub.wakes).toEqual([]);
  });

  test('stands when the wake fails, and its retry sends the message', async () => {
    const h = await setup();
    h.state.failRead = true;
    const { record, wake } = await reply(h);
    expect(record).toMatchObject({ id: 'MMR-7' });
    const retry = { action: 'unblock', attempt: ATTEMPT, task: 'MMR-7' } as const;
    expect(wake).toEqual({ retry, state: 'failed' });
    h.state.failRead = false;
    expect(await h.adapter.wakeT3(retry)).toEqual({ state: 'sent' });
    expect(h.stub.wakes).toHaveLength(1);
  });

  test('refuses a retry that names no task', async () => {
    const h = await setup();
    const input = { action: 'unblock', attempt: ATTEMPT, task: 'MMR-d7' };
    expect(await h.adapter.wakeT3(input)).toEqual({ field: 'task', state: 'invalid' });
  });
});
