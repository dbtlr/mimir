import { describe, expect, test } from 'bun:test';

import type { Engine } from '@mimir/contract';
import { parseSecretKey } from '@mimir/core';

import { writeDecisionAnswers } from './decision-answer-writes';
import { createT3Adapter } from './t3';
import type { T3Settings } from './t3-settings';
import { memorySecrets, stubT3 } from './t3-stub';
import { decisionTarget } from './t3-wake';

/*
 * A confirm wakes a stopped delivery (ADR 0040, MMR-756 refinement): the
 * single confirm, its Retry, and a decisions walkthrough Send.
 */

const CONSOLE = 'https://mimir.example';
const settings: T3Settings = {
  consoleUrl: CONSOLE,
  enabled: true,
  key: parseSecretKey(Buffer.alloc(32, 7).toString('base64'))!,
  problems: [],
  url: 'https://t3.example',
};
const ATTEMPT = 'attempt-0123456789';
const SINCE = '2026-12-16T10:00:00.000Z';

type Hold = 'none' | 'paused' | 'stopped';

async function setup(options: { hold?: Hold; decisionDelivery?: string | null } = {}) {
  const stub = stubT3({
    configured: 'env-valhalla',
    environments: { 'env-valhalla': { label: 'Valhalla', projects: [] } },
    links: [],
    origin: 'https://t3.example',
  });
  const state = { failRead: false, hold: options.hold ?? 'stopped' };
  const engine = {
    getDecision: async ({ id }: { id: string }) => ({
      delivery: options.decisionDelivery === undefined ? 'MMR-d3' : options.decisionDelivery,
      id,
    }),
    getDelivery: async ({ id }: { id: string }) => {
      if (state.failRead) {
        throw new Error('store down');
      }
      return { harness: 't3', hold: state.hold, host: 'env-valhalla', id, session: 'thread-1' };
    },
    getNode: async ({ id }: { id: string }) => ({ id, remote: null }),
  } as unknown as Pick<Engine, 'getBrief' | 'getNode' | 'getDelivery' | 'getDecision' | 'queue'>;
  const adapter = createT3Adapter({
    engine,
    fetch: stub.fetch,
    log: () => {},
    secrets: memorySecrets(),
    settings,
    timeoutMs: 1000,
    version: '0.33.0',
  });
  const started = await adapter.connect(CONSOLE);
  if (started.state !== 'authorize') {
    throw new Error(`connect answered ${started.state}`);
  }
  await adapter.callback(new Request(stub.approve(started.url)));
  return { adapter, state, stub };
}

type Harness = Awaited<ReturnType<typeof setup>>;

const confirmWake = (h: Harness, delivery: string | null = 'MMR-d3') =>
  h.adapter.writeAndWake(
    'confirm',
    ATTEMPT,
    async () => ({ delivery, id: 'MMR-q1' }),
    decisionTarget,
  );

describe('a single confirm', () => {
  test('on a stopped delivery sends one wake with the confirm phrase', async () => {
    const h = await setup({ hold: 'stopped' });
    const { wake } = await confirmWake(h);
    expect(wake).toEqual({ state: 'sent' });
    expect(h.stub.wakes).toHaveLength(1);
    expect(String(h.stub.wakes[0]?.message)).toContain(
      'the operator confirmed decision MMR-q1 on delivery MMR-d3.',
    );
  });

  test.each(['none', 'paused'] as const)('on a %s delivery skips not_stopped', async (hold) => {
    const h = await setup({ hold });
    const { wake } = await confirmWake(h);
    expect(wake).toEqual({ reason: 'not_stopped', state: 'skipped' });
    expect(h.stub.wakes).toHaveLength(0);
  });

  test('whose decision names no delivery skips no_delivery', async () => {
    const h = await setup();
    const { wake } = await confirmWake(h, null);
    expect(wake).toEqual({ reason: 'no_delivery', state: 'skipped' });
    expect(h.stub.wakes).toHaveLength(0);
  });

  test('a failed wake leaves the confirm committed and answers failed with a confirm retry', async () => {
    const h = await setup();
    h.state.failRead = true;
    const answer = await confirmWake(h);
    expect(answer.record).toEqual({ delivery: 'MMR-d3', id: 'MMR-q1' });
    expect(answer.wake).toMatchObject({
      retry: { action: 'confirm', attempt: ATTEMPT, decision: 'MMR-q1', delivery: 'MMR-d3' },
      state: 'failed',
    });
  });
});

const retry = (decision: string | null) => ({
  action: 'confirm',
  attempt: ATTEMPT,
  decision,
  delivery: 'MMR-d3',
  since: SINCE,
});

describe('a confirm Retry', () => {
  test('re-checks the stop on the delivery read now', async () => {
    const h = await setup({ hold: 'stopped' });
    expect(await h.adapter.wakeT3(retry('MMR-q1'))).toEqual({ state: 'sent' });
    h.state.hold = 'none';
    expect(await h.adapter.wakeT3(retry('MMR-q1'))).toEqual({
      reason: 'not_stopped',
      state: 'skipped',
    });
    expect(h.stub.wakes).toHaveLength(1);
  });

  test('reads invalid naming decision when the decision names another delivery', async () => {
    const h = await setup({ decisionDelivery: 'MMR-d9' });
    expect(await h.adapter.wakeT3(retry('MMR-q1'))).toEqual({
      field: 'decision',
      state: 'invalid',
    });
    expect(h.stub.wakes).toHaveLength(0);
  });

  test('reads invalid naming decision when the decision is null', async () => {
    const h = await setup();
    expect(await h.adapter.wakeT3(retry(null))).toEqual({ field: 'decision', state: 'invalid' });
  });
});

describe('a decisions walkthrough Send', () => {
  const answerEngine = {
    confirm: async ({ id }: { id: string }) => ({ id }),
    getDecision: async () => ({ delivery: 'MMR-d3' }),
    overturn: async ({ id }: { id: string }) => ({ id }),
  } as unknown as Pick<Engine, 'confirm' | 'getDecision' | 'overturn'>;

  const send = (h: Harness, answers: { id: string; verdict: 'confirm' | 'overturn' }[]) =>
    writeDecisionAnswers(
      { engine: answerEngine, log: () => {}, wake: h.adapter.wakeAfterAnswers },
      { answers, attempt: ATTEMPT, delivery: 'MMR-d3' },
    );

  test('of confirms only wakes a stopped delivery once', async () => {
    const h = await setup({ hold: 'stopped' });
    const answered = await send(h, [
      { id: 'MMR-q1', verdict: 'confirm' },
      { id: 'MMR-q2', verdict: 'confirm' },
    ]);
    expect(answered.wake).toEqual({ state: 'sent' });
    expect(h.stub.wakes).toHaveLength(1);
  });

  test('of confirms only skips a running delivery as not_stopped', async () => {
    const h = await setup({ hold: 'none' });
    const answered = await send(h, [{ id: 'MMR-q1', verdict: 'confirm' }]);
    expect(answered.wake).toEqual({ reason: 'not_stopped', state: 'skipped' });
    expect(h.stub.wakes).toHaveLength(0);
  });

  test('with an overturn still wakes a running delivery', async () => {
    const h = await setup({ hold: 'none' });
    const answered = await send(h, [
      { id: 'MMR-q1', verdict: 'confirm' },
      { id: 'MMR-q2', verdict: 'overturn' },
    ]);
    expect(answered.wake).toEqual({ state: 'sent' });
    expect(h.stub.wakes).toHaveLength(1);
  });

  test('that is all refused still skips no_overturn', async () => {
    const h = await setup({ hold: 'stopped' });
    const refusing = {
      ...answerEngine,
      getDecision: async () => ({ delivery: 'MMR-d8' }),
    } as unknown as Pick<Engine, 'confirm' | 'getDecision' | 'overturn'>;
    const answered = await writeDecisionAnswers(
      { engine: refusing, log: () => {}, wake: h.adapter.wakeAfterAnswers },
      { answers: [{ id: 'MMR-q1', verdict: 'confirm' }], attempt: ATTEMPT, delivery: 'MMR-d3' },
    );
    expect(answered.wake).toEqual({ reason: 'no_overturn', state: 'skipped' });
    expect(h.stub.wakes).toHaveLength(0);
  });
});
