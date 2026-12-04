import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import type { BriefPiece } from '@mimir/contract';
import {
  archiveProject,
  createInitiative,
  createPhase,
  createProject,
  createRunStore,
  createTask,
  LocalEngine,
  sqliteDialect,
  updateProject,
} from '@mimir/core';
import type { RunStore } from '@mimir/core';
import { createSqliteTestStore } from '@mimir/core/testing';
import type { SqliteTestStore } from '@mimir/core/testing';

import { STRUCTURED_OUTPUT_TOOL } from './agent-gate';
import { assistant, result, scriptedQuery } from './agent-run-fixtures';
import type { Script } from './agent-run-fixtures';
import { BRIEF_MAX_TURNS, BRIEF_SYSTEM_PROMPT, createAgentRunner } from './agent-runner';
import type { AgentRunner, AgentRunnerOptions, RunQuery, StartBriefRunInput } from './agent-runner';
import { createAgentConnection } from './agent-settings';
import type { EnabledAgentSettings } from './agent-settings';

/*
 * A brief run (ADR 0048, MMR-865) from admission to its saved brief, against
 * a real store, the real gate and brief grant, and a scripted SDK stream in
 * place of Claude Code. A brief is saved only when the run ends well and the
 * host's checks accept what the writer returned; otherwise the project's last
 * good brief stays its latest, and the run's row says why.
 */

const GROOM_MODEL = 'claude-opus-5-5';
const BRIEF_MODEL = 'claude-fable-5-2';

let root: string;
let dataDirectory: string;
let tokenFile: string;
let fixture: SqliteTestStore;
let engine: LocalEngine;
let runs: RunStore;
let time: Date;
let task: string;
let syncs: number;

const settings = (): EnabledAgentSettings => ({
  briefModel: BRIEF_MODEL,
  briefSchedule: { at: '07:00', minuteOfDay: 420, timezone: 'UTC' },
  budget: { dailyTokens: 10_000_000, maxTurns: 50, runTokens: 4_000_000, timezone: 'UTC' },
  claudePath: undefined,
  dataDirectory,
  enabled: true,
  fallbacks: [],
  hostFiltering: true,
  model: GROOM_MODEL,
  problems: [],
  tokenFile,
});

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'mimir-brief-run-')));
  dataDirectory = join(root, 'data');
  await mkdir(dataDirectory);
  tokenFile = join(root, 'token');
  await writeFile(tokenFile, 'sk-ant-oat01-test\n');
  fixture = await createSqliteTestStore();
  engine = new LocalEngine(fixture.store);
  time = new Date('2026-11-08T09:00:00.000Z');
  runs = createRunStore({
    clock: () => time.toISOString(),
    databaseClock: () => time.toISOString(),
    db: fixture.db,
    dialect: sqliteDialect,
  });
  await createProject(fixture.store, {
    description: 'The engine that runs everything.\nMore detail.',
    key: 'ENG',
    name: 'Engine',
    remote: 'https://github.com/acme/eng',
  });
  await updateProject(fixture.store, 'ENG', { briefed: true });
  await createProject(fixture.store, { key: 'OFF', name: 'Switched off' });
  const initiative = await createInitiative(fixture.store, { projectId: 'ENG', title: 'Agents' });
  const phase = await createPhase(fixture.store, { parentId: initiative.id, title: 'Briefs' });
  task = (await createTask(fixture.store, { parentId: phase.id, title: 'Write the run' })).id;
  syncs = 0;
});

afterEach(async () => {
  await fixture.close();
  await rm(root, { force: true, recursive: true });
});

/** A runner over the fixture whose SDK stream `script` writes. */
function runner(script: Script, overrides: Partial<AgentRunnerOptions> = {}) {
  const scripted = scriptedQuery(script);
  const lines: string[] = [];
  const created: AgentRunner = createAgentRunner({
    clock: () => time,
    connection: createAgentConnection(),
    engine,
    gitCredentials: { configured: false },
    log: (line) => lines.push(line),
    managedPolicy: async () => [],
    query: scripted.query,
    runnerId: 'host-a',
    runs,
    settings: settings(),
    syncClone: async () => {
      syncs += 1;
      throw new Error('a brief run never syncs a clone');
    },
    timing: {
      briefTimeLimitMs: 60_000,
      cancelGraceMs: 60_000,
      heartbeatMs: 60_000,
      recordEveryMs: 0,
      staleAfterMs: 120_000,
    },
    ...overrides,
  });
  return { calls: scripted.calls, lines, runner: created };
}

const BRIEF_START: StartBriefRunInput = { kind: 'brief', project: 'ENG', trigger: 'console' };

/** Start a brief run that must be admitted. */
async function started(created: AgentRunner, input: Partial<StartBriefRunInput> = {}) {
  const start = await created.startBriefRun({ ...BRIEF_START, ...input });
  if (!start.started) {
    throw new Error(`refused: ${start.reason}`);
  }
  return start;
}

/** One piece that passes the host's checks, citing the fixture's task. */
const piece = (fields: Partial<BriefPiece> = {}): BriefPiece => ({
  action_prompt: `Start work on ${task}.`,
  action_statement: 'Write the run',
  brief: 'The run is the last piece of the brief before its schedule.',
  related_records: [task],
  theme: 'momentum',
  title: 'The brief run is the next step.',
  ...fields,
});

/** A result whose structured output is `answer`, as Claude Code ends a run that answered. */
const answered = (answer: unknown): SDKMessage => result({ structured_output: answer });

/** A script that streams one turn and ends with `last`. */
const ending = (last: SDKMessage): Script =>
  async function* script() {
    yield assistant('m1', { input: 1_000 });
    yield last;
  };

/** The row the run left. */
const row = async (runId: string) => {
  const found = await runs.get(runId);
  if (found === undefined) {
    throw new Error(`run ${runId} has no row`);
  }
  return found;
};

/** Save a brief for ENG directly, as an earlier run would have. */
const earlierBrief = async () => {
  const saved = await engine.saveBrief({
    brief: { pieces: [piece({ title: 'An earlier brief.' })], project: 'ENG' },
    model: BRIEF_MODEL,
    page_read_at: new Date('2026-11-07T09:00:00.000Z'),
    project: 'ENG',
  });
  return engine.markBriefRead({ id: saved.id });
};

describe('refusals', () => {
  test('a project whose brief switch is off gets no run', async () => {
    const { calls, runner: created } = runner(ending(answered({})));
    expect(await created.startBriefRun({ ...BRIEF_START, project: 'OFF' })).toEqual({
      reason: 'brief-off',
      started: false,
    });
    expect(calls).toEqual([]);
    expect(await runs.running()).toBeUndefined();
  });

  test('an archived project gets no run, whatever its switch says', async () => {
    await archiveProject(fixture.store, 'ENG');
    const { calls, runner: created } = runner(ending(answered({})));
    expect(await created.startBriefRun(BRIEF_START)).toEqual({
      reason: 'project-archived',
      started: false,
    });
    expect(calls).toEqual([]);
  });

  test('an unknown project, or a key that names a task, gets no run', async () => {
    const { runner: created } = runner(ending(answered({})));
    for (const project of ['NOPE', task]) {
      expect(await created.startBriefRun({ ...BRIEF_START, project })).toEqual({
        reason: 'project-not-found',
        started: false,
      });
    }
  });

  test('a brief run that names a task is refused, not run without it', async () => {
    const { calls, runner: created } = runner(ending(answered({})));
    expect(await created.startBriefRun({ ...BRIEF_START, task })).toEqual({
      reason: 'brief-names-task',
      started: false,
    });
    expect(calls).toEqual([]);
    expect(await runs.running()).toBeUndefined();
  });

  test('one brief run per project at a time: a second start is busy and names the first', async () => {
    const { promise: release, resolve } = Promise.withResolvers<void>();
    const { runner: created } = runner(async function* script() {
      await release;
      yield answered({ pieces: [], project: 'ENG' });
    });
    const first = await started(created);
    expect(await created.startBriefRun(BRIEF_START)).toEqual({
      reason: 'busy',
      running: {
        id: first.runId,
        kind: 'brief',
        project: 'ENG',
        startedAt: time.toISOString(),
        task: null,
      },
      started: false,
    });
    // The slot is the one every run shares, so a groom run waits too.
    const groom = await created.startRun({
      brief: { prompt: 'p', systemPrompt: 's' },
      kind: 'groom',
      project: 'ENG',
      task,
      trigger: 'console',
    });
    expect(groom).toMatchObject({ reason: 'busy', running: { id: first.runId, kind: 'brief' } });
    resolve();
    expect((await first.finished).state).toBe('succeeded');
  });
});

describe('a saved brief', () => {
  test('the run packs the page, asks for the brief in its schema, and saves what comes back', async () => {
    const { calls, runner: created } = runner(
      ending(answered({ pieces: [piece()], project: 'ENG' })),
    );
    const start = await started(created);
    const outcome = await start.finished;
    expect(outcome.state).toBe('succeeded');
    const latest = await engine.latestBrief({ project: 'ENG' });
    expect(latest).toMatchObject({
      id: 'ENG-b1',
      model: BRIEF_MODEL,
      page_read_at: time,
      pieces: [piece()],
      read_at: null,
    });
    expect(outcome.outcome).toMatch(
      /^succeeded: saved ENG-b1 with 1 piece \(1 turn; settled \d+ tokens[;)]/,
    );
    // The schedule's pass reads which brief the run saved (MMR-872).
    expect(outcome.brief).toEqual({ id: 'ENG-b1', pieces: 1 });
    const saved = await row(start.runId);
    expect(saved).toMatchObject({
      kind: 'brief',
      model: BRIEF_MODEL,
      outcome: outcome.outcome,
      project: 'ENG',
      state: 'succeeded',
      task: null,
    });
    // The prompt is the brief's, with the project's one line and its packed page.
    const [call] = calls;
    expect(call?.prompt).toContain("write today's project brief for ENG");
    expect(call?.prompt).toContain('Today is 2026-11-08.');
    expect(call?.prompt).toContain('ENG (The engine that runs everything.)');
    expect(call?.prompt).toContain(task);
    expect(call?.options.systemPrompt).toBe(BRIEF_SYSTEM_PROMPT);
    expect(call?.options.model).toBe(BRIEF_MODEL);
    expect(call?.options.maxTurns).toBe(BRIEF_MAX_TURNS);
    expect(call?.options.outputFormat).toMatchObject({
      schema: { properties: { project: { const: 'ENG' } } },
      type: 'json_schema',
    });
    expect(syncs).toBe(0);
  });

  test("the writer's day is the brief schedule's, not the budget's", async () => {
    time = new Date('2026-11-08T22:30:00.000Z');
    const { calls, runner: created } = runner(
      ending(answered({ pieces: [piece()], project: 'ENG' })),
      {
        settings: {
          ...settings(),
          briefSchedule: { at: '07:00', minuteOfDay: 420, timezone: 'Asia/Tokyo' },
        },
      },
    );
    await (
      await started(created)
    ).finished;
    expect(calls[0]?.prompt).toContain('Today is 2026-11-09.');
  });

  test('a brief with no pieces is saved, already read', async () => {
    const { runner: created } = runner(ending(answered({ pieces: [], project: 'ENG' })));
    const outcome = await (await started(created)).finished;
    expect(outcome.outcome).toMatch(/^succeeded: saved ENG-b1 with 0 pieces/);
    expect(outcome.brief).toEqual({ id: 'ENG-b1', pieces: 0 });
    expect((await engine.latestBrief({ project: 'ENG' }))?.read_at).toBeInstanceOf(Date);
  });
});

describe('a result ends the stream', () => {
  test('a run whose stream never closes after its result still settles and saves', async () => {
    const never = Promise.withResolvers<void>();
    const { runner: created } = runner(async function* script() {
      yield assistant('m1', { input: 1_000 });
      yield answered({ pieces: [piece()], project: 'ENG' });
      // The stream hangs after its result rather than ending.
      await never.promise;
    });
    const start = await started(created);
    const outcome = await start.finished;
    expect(outcome.state).toBe('succeeded');
    expect(outcome.brief).toEqual({ id: 'ENG-b1', pieces: 1 });
  });
});

describe('the read-only grant', () => {
  test('the writer may read the board and answer, and nothing else', async () => {
    const decisions: Record<string, string> = {};
    const grantCalls: Record<string, boolean> = {};
    const { calls, runner: created } = runner(async function* script(context) {
      for (const [tool, input] of [
        ['mcp__mimir__get', { id: task }],
        ['mcp__mimir__search', { query: 'run' }],
        [STRUCTURED_OUTPUT_TOOL, { pieces: [], project: 'ENG' }],
        ['Read', { file_path: '/etc/passwd' }],
        ['Glob', { pattern: '**/*' }],
        ['Agent', { description: 'd', prompt: 'p', subagent_type: 'reader' }],
        ['Bash', { command: 'id' }],
        ['mcp__mimir__annotate', { content: 'a note', id: task }],
        ['mcp__mimir__groom', { ids: [task], state: 'groomed' }],
      ] as const) {
        decisions[tool] = await context.gate(tool, input);
      }
      grantCalls.get = (await context.grant('get', { id: task })).refused;
      for (const write of ['annotate', 'groom', 'attach']) {
        grantCalls[write] = await context
          .grant(write, { content: 'x', id: task, ids: [task], state: 'groomed', title: 't' })
          .then(
            (answer) => answer.refused,
            () => true,
          );
      }
      yield answered({ pieces: [], project: 'ENG' });
    });
    await (
      await started(created)
    ).finished;
    expect(decisions).toEqual({
      Agent: 'deny',
      Bash: 'deny',
      Glob: 'deny',
      Read: 'deny',
      [STRUCTURED_OUTPUT_TOOL]: 'allow',
      mcp__mimir__annotate: 'deny',
      mcp__mimir__get: 'allow',
      mcp__mimir__groom: 'deny',
      mcp__mimir__search: 'allow',
    });
    expect(grantCalls).toEqual({ annotate: true, attach: true, get: false, groom: true });
    const options = calls[0]?.options;
    expect(options?.tools).toEqual([]);
    expect(options?.agents).toBeUndefined();
    // Its cwd is the run's own empty work directory, not a clone.
    expect(options?.cwd).toStartWith(join(dataDirectory, 'agent', 'runs'));
    expect(options?.cwd).toEndWith('/work');
    const node = await engine.getNode({ facets: ['annotations'], id: task });
    expect(node.annotations).toEqual([]);
    expect(node.grooming).toBe('not_groomed');
  });
});

/** Run `script` after an earlier brief; the run's row, and the latest brief still the earlier one. */
/**
 * A query that hands over a valid answer once the run is stopped, as the SDK
 * can with a result it queued just before the stop; the stub refuses after one.
 */
const answersAfterStop: RunQuery = ({ options }) =>
  (async function* stream() {
    yield assistant('m1', { input: 1_000 });
    const stopped = Promise.withResolvers<void>();
    options.abortController?.signal.addEventListener('abort', () => stopped.resolve(), {
      once: true,
    });
    await stopped.promise;
    yield answered({ pieces: [piece()], project: 'ENG' });
  })();

async function failedRun(script: Script, overrides: Partial<AgentRunnerOptions> = {}) {
  const earlier = await earlierBrief();
  const { runner: created } = runner(script, overrides);
  const start = await started(created);
  const outcome = await start.finished;
  expect(await engine.latestBrief({ project: 'ENG' })).toEqual(earlier);
  const ended = await row(start.runId);
  expect(ended.outcome).toBe(outcome.outcome);
  expect(ended.outcome).toContain('no brief was saved');
  expect(outcome.brief).toBeUndefined();
  return { ended, outcome };
}

describe('failure paths: nothing saved, the last good brief kept, the reason on the run', () => {
  test('a run that fails saves nothing', async () => {
    const { ended } = await failedRun(
      ending(result({ is_error: true, subtype: 'error_during_execution' })),
    );
    expect(ended.state).toBe('failed');
    expect(ended.outcome).toMatch(/^failed: error_during_execution .*; no brief was saved$/);
  });

  test('a run whose answer never met the schema saves nothing', async () => {
    const { ended } = await failedRun(
      ending(result({ is_error: true, subtype: 'error_max_structured_output_retries' })),
    );
    expect(ended.state).toBe('failed');
    expect(ended.outcome).toContain('error_max_structured_output_retries');
  });

  test('a run that passes its time limit is stopped and saves nothing', async () => {
    const { ended } = await failedRun(
      async function* script(context) {
        yield assistant('m1', { input: 1_000 });
        await context.aborted;
        yield answered({ pieces: [piece()], project: 'ENG' });
      },
      {
        timing: {
          briefTimeLimitMs: 30,
          cancelGraceMs: 60_000,
          heartbeatMs: 60_000,
          recordEveryMs: 0,
          staleAfterMs: 120_000,
        },
      },
    );
    expect(ended.state).toBe('failed');
    expect(ended.outcome).toBe(
      'failed: the run did not finish within its time limit (0 seconds) and was stopped; no brief was saved',
    );
  });

  test('an answer the stream had buffered when the time limit passed saves nothing', async () => {
    const { ended } = await failedRun(async function* unused() {}, {
      query: answersAfterStop,
      timing: {
        briefTimeLimitMs: 30,
        cancelGraceMs: 60_000,
        heartbeatMs: 60_000,
        recordEveryMs: 0,
        staleAfterMs: 120_000,
      },
    });
    expect(ended.state).toBe('failed');
    expect(ended.outcome).toContain('time limit');
  });

  test('a store fault before the writer starts charges nothing, not the reservation', async () => {
    engine.packedPage = async () => {
      throw new Error('disk I/O error');
    };
    const { calls, runner: created } = runner(
      ending(answered({ pieces: [piece()], project: 'ENG' })),
    );
    const start = await started(created);
    const outcome = await start.finished;
    expect(calls).toHaveLength(0);
    expect(outcome.state).toBe('failed');
    expect(outcome.outcome).toContain('disk I/O error');
    expect(outcome.usageSettled).toBe(true);
    expect(Object.values(outcome.usage).every((tokens) => tokens === 0)).toBe(true);
    expect((await row(start.runId)).usage_settled).toBe(true);
  });

  test('a save the store faults on keeps the run’s settled usage and cost', async () => {
    const earlier = await earlierBrief();
    engine.saveBrief = async () => {
      throw new Error('database is locked');
    };
    const { runner: created } = runner(ending(answered({ pieces: [piece()], project: 'ENG' })));
    const start = await started(created);
    const outcome = await start.finished;
    expect(await engine.latestBrief({ project: 'ENG' })).toEqual(earlier);
    const ended = await row(start.runId);
    expect(ended.state).toBe('failed');
    expect(ended.outcome).toContain('database is locked');
    expect(ended.outcome).toContain('no brief was saved');
    expect(ended.usage_settled).toBe(true);
    expect(ended.cost_estimate_usd).toBe(1.5);
    expect(outcome.brief).toBeUndefined();
  });

  test('a brief the checks refuse is not saved, and the run says which checks failed', async () => {
    const { ended } = await failedRun(
      ending(answered({ pieces: [piece({ related_records: ['ENG-999'] })], project: 'ENG' })),
    );
    expect(ended.state).toBe('failed');
    expect(ended.outcome).toMatch(
      /^failed: the brief was refused: the brief fails 1 check: piece 1: .*related_record_unresolved.*; no brief was saved \(1 turn; settled \d+ tokens[;)]/,
    );
  });

  test('a run that ends well with no answer saves nothing', async () => {
    const { ended } = await failedRun(ending(result()));
    expect(ended.state).toBe('failed');
    expect(ended.outcome).toMatch(/^failed: the writer returned no brief; no brief was saved \(/);
  });

  test('a switch turned off while the run writes saves nothing', async () => {
    const { ended } = await failedRun(async function* script() {
      yield assistant('m1', { input: 1_000 });
      await updateProject(fixture.store, 'ENG', { briefed: false });
      yield answered({ pieces: [piece()], project: 'ENG' });
    });
    expect(ended.state).toBe('failed');
    expect(ended.outcome).toMatch(
      /^failed: the brief was refused: project ENG has its brief switch off/,
    );
  });

  test('a run the operator cancels saves nothing', async () => {
    let runId = '';
    const { runner: created } = runner(async function* script(context) {
      yield assistant('m1', { input: 1_000 });
      await created.cancelRun(runId);
      await context.gate('mcp__mimir__get', { id: task });
      yield answered({ pieces: [piece()], project: 'ENG' });
    });
    const earlier = await earlierBrief();
    const start = await started(created);
    runId = start.runId;
    const outcome = await start.finished;
    expect(outcome.state).toBe('cancelled');
    expect(outcome.outcome).toEndWith('; no brief was saved');
    expect(await engine.latestBrief({ project: 'ENG' })).toEqual(earlier);
  });
});
