import { afterEach, beforeEach, expect, test } from 'bun:test';

import type {
  AgentRunner,
  RunOutcome,
  StartBriefRunInput,
  StartBriefRunResult,
} from '../../server/agent-runner';
import { hostAgentRunnerOpener } from '../app';
import { adminFixture } from '../testing';
import type { AdminFixture } from '../testing';

let fixture: AdminFixture;
beforeEach(async () => {
  fixture = await adminFixture();
});
afterEach(async () => fixture.close());

/** A runner whose brief start answers `start`, recording what it was asked. */
function fakeRunner(start: StartBriefRunResult) {
  const asked: StartBriefRunInput[] = [];
  const runner: AgentRunner = {
    cancelRun: () => Promise.reject(new Error('brief run never cancels')),
    runtimeReady: async () => true,
    startBriefRun: async (input) => {
      asked.push(input);
      return start;
    },
    startRun: () => Promise.reject(new Error('brief run never grooms')),
    status: () => Promise.reject(new Error('brief run reads no status')),
  };
  return { agentRunner: async () => runner, asked };
}

const outcome = (fields: Partial<RunOutcome> = {}): RunOutcome => ({
  outcome: 'succeeded: saved MMR-b3 with 2 pieces (12 turns; settled 900000 tokens)',
  runId: 'run-1',
  state: 'succeeded',
  usage: { cacheReadTokens: 0, cacheWriteTokens: 0, inputTokens: 0, outputTokens: 0 },
  usageSettled: true,
  ...fields,
});

test('brief run starts the project’s brief run, waits for it, and prints its outcome', async () => {
  const { agentRunner, asked } = fakeRunner({
    finished: Promise.resolve(outcome()),
    runId: 'run-1',
    started: true,
  });
  const run = await fixture.run(['brief', 'run', 'mmr'], { agentRunner, tty: true });
  expect(run.exitCode).toBe(0);
  expect(run.stdout).toBe(
    '[ok] wrote the brief for MMR: succeeded: saved MMR-b3 with 2 pieces (12 turns; settled 900000 tokens)\n',
  );
  expect(asked).toEqual([{ kind: 'brief', project: 'MMR', trigger: 'console' }]);
});

test('brief run exits 1 with the reason when the run saves nothing', async () => {
  const failed = outcome({
    outcome: 'failed: the brief was refused: …; no brief was saved (9 turns; settled 1345 tokens)',
    state: 'failed',
  });
  const { agentRunner } = fakeRunner({
    finished: Promise.resolve(failed),
    runId: 'run-1',
    started: true,
  });
  const run = await fixture.run(['brief', 'run', 'MMR'], { agentRunner });
  expect(run.exitCode).toBe(1);
  expect(run.stderr).toContain(
    'brief run run-1 ended failed: failed: the brief was refused: …; no brief was saved (9 turns; settled 1345 tokens)',
  );
});

test('brief run says why the host refused to start, and how to fix it', async () => {
  const { agentRunner } = fakeRunner({ reason: 'brief-off', started: false });
  const run = await fixture.run(['brief', 'run', 'MMR'], { agentRunner });
  expect(run.exitCode).not.toBe(0);
  expect(run.stderr).toContain('project MMR has its brief switch off');
  expect(run.stderr).toContain('mimir update MMR --briefed');
});

test('brief run on a host without agent runs says they are not set up', async () => {
  const run = await fixture.run(['brief', 'run', 'MMR'], {
    agentRunner: hostAgentRunnerOpener(fixture.env, () => {}),
  });
  expect(run.exitCode).not.toBe(0);
  expect(run.stderr).toContain('agent runs are not set up on this host');
  expect(run.stderr).toContain('MIMIR_AGENT_TOKEN_FILE');
});

test('Ctrl-C cancels the brief run, which settles cancelled on what it used', async () => {
  const controller = new AbortController();
  const cancelled: string[] = [];
  const { promise: finished, resolve: settle } = Promise.withResolvers<RunOutcome>();
  const runner: AgentRunner = {
    cancelRun: async (runId) => {
      cancelled.push(runId);
      // The gate stops the run, which ends with a result and settles on its real usage.
      settle(
        outcome({
          outcome:
            'cancelled: the operator stopped the run from the console (2 turns; settled 1345 tokens); no brief was saved',
          state: 'cancelled',
        }),
      );
      return { answer: 'cancelling' };
    },
    runtimeReady: async () => true,
    startBriefRun: async () => {
      setTimeout(() => controller.abort(), 10);
      return { finished, runId: 'run-1', started: true };
    },
    startRun: () => Promise.reject(new Error('brief run never grooms')),
    status: () => Promise.reject(new Error('brief run reads no status')),
  };
  const run = await fixture.run(['brief', 'run', 'MMR'], {
    agentRunner: async () => runner,
    signal: controller.signal,
  });
  expect(cancelled).toEqual(['run-1']);
  expect(run.exitCode).toBe(130);
  expect(run.stderr).toContain('stopping brief run run-1');
  expect(run.stderr).toContain('brief run run-1 ended cancelled');
});
