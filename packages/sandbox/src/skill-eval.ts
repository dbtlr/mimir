/**
 * Hold an agent skill to the behavior scenarios: run each scenario under each
 * harness in its own local sandbox, grade the outcome, and report pass rates.
 * The agents are real, so results vary run to run — compare skill revisions on
 * the same scenarios, models, and repeat count, never on a single run.
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';

import { application } from '../../cli/src/application';
import { SandboxError, SandboxUsageError } from './failures';
import { capture, command, hashFile, InterruptedError, privateJson } from './process';
import {
  effortArgs,
  endpointConfig,
  GRANT_VARIABLE,
  loadingSettings,
  mcpServerArgs,
} from './skill-eval-registration';
import type { BoardServer } from './skill-eval-registration';
import {
  assertSandboxResolution,
  CODEX_BOARD,
  codexSessionLog,
  exportStore,
  installSkill,
  linkCodexLogin,
  removePairedCli,
  settleCodexLogin,
  withEvalSandbox,
} from './skill-eval-sandbox';
import type { EvalSandbox, Harness } from './skill-eval-sandbox';
import { MCP_LANE_CHECKS, SCENARIOS, UNIVERSAL_CHECKS } from './skill-eval-scenarios';
import type { Scenario } from './skill-eval-scenarios';
import { summarizeCells, table } from './skill-eval-summary';
import type { Cell, Loading, ToolSet } from './skill-eval-summary';
import { TOOL_CHECKS, TOOL_SCENARIOS } from './skill-eval-tool-scenarios';
import {
  binaryPaths,
  relativeCalls,
  parseClaudeStream,
  parseCodexStream,
  transcriptCalls,
} from './skill-eval-transcript';
import type { Step } from './skill-eval-transcript';
import { observeClaude, observeCodex } from './skill-eval-usage';
import type { Observed } from './skill-eval-usage';

export const HARNESSES: readonly Harness[] = ['claude', 'codex'];

export type EvalOptions = {
  skill: string;
  harnesses: readonly Harness[];
  /** Per-harness model; absent uses the harness default. */
  models: Partial<Record<Harness, string>>;
  repeat: number;
  /** Scenario names; empty runs them all. */
  scenarios: readonly string[];
  binary?: string;
  concurrency: number;
  /** Keep every run's sandbox, not only failed ones. */
  keep: boolean;
  /**
   * Register the sandbox binary's `mimir mcp` with each agent, and fail a run
   * that uses the shell for a command the MCP tools cover.
   */
  mcp: boolean;
  /** The reasoning effort for both harnesses; absent uses each one's default. */
  effort?: string;
  /**
   * Compare sets of MCP tools instead of testing the skill: run the tool
   * scenarios for every pair of a set and a loading mode, with no skill
   * installed and no `mimir` in the agent's shell.
   */
  compare?: { tools: readonly ToolSet[]; loading: readonly Loading[] };
};

type CheckResult = { name: string; passed: boolean; error?: string };

export type RunResult = {
  scenario: string;
  harness: Harness;
  model: string;
  attempt: number;
  passed: boolean;
  checks: CheckResult[];
  durationMs: number;
  exit: number;
  mimirCalls: string[];
  finalText: string;
  /** Skills the agent loaded, where the harness reports it (Claude). */
  skills: string[];
  /** In a comparison, the tools the run had. */
  cell?: Cell;
  /** In a comparison, the context the run used and how its client loaded the tools. */
  observed?: Observed;
  /** Why the run could not be graded (a failed setup); absent when it ran. */
  error?: string;
  root: string;
};

/** One agent turn per run; long enough for a careful agent, short enough to bound a stall. */
const AGENT_TIMEOUT_MS = 15 * 60_000;

/** A content digest of the skill directory, so a report names exactly what it measured. */
export function skillDigest(skill: string): string {
  const hash = createHash('sha256');
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).toSorted()) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        walk(path);
      } else {
        hash.update(relative(skill, path)).update('\0').update(readFileSync(path)).update('\0');
      }
    }
  };
  walk(skill);
  return hash.digest('hex');
}

function codexPermissions() {
  return [
    '--enable',
    'network_proxy',
    '-c',
    'allow_login_shell=false',
    '-c',
    'default_permissions="eval"',
    '-c',
    `permissions.eval={extends=":workspace",network={enabled=true,enable_socks5=false,allow_local_binding=${String(process.platform === 'linux')},domains={"${CODEX_BOARD}"="allow"}}}`,
  ];
}

export function agentCommand(
  harness: Harness,
  prompt: string,
  model: string | undefined,
  root: string,
  server?: BoardServer,
  { effort, loading }: { effort?: string; loading?: Loading } = {},
) {
  const mcp = [
    ...(server === undefined ? [] : mcpServerArgs(harness, server)),
    ...(loading === undefined ? [] : loadingSettings(harness, loading).args),
    ...(effort === undefined ? [] : effortArgs(harness, effort)),
  ];
  if (harness === 'claude') {
    return [
      Bun.which('claude') ?? 'claude',
      '-p',
      prompt,
      // Project settings only: the run sees the skill under test, never the
      // operator's user-level skills, CLAUDE.md, or hooks.
      '--setting-sources',
      'project',
      // Only the sandbox's own board, when the run asks for one: the
      // operator's user-level `mimir` server reaches the live board.
      ...mcp,
      '--strict-mcp-config',
      '--permission-mode',
      'bypassPermissions',
      '--output-format',
      'stream-json',
      '--verbose',
      '--no-session-persistence',
      ...(model === undefined ? [] : ['--model', model]),
    ];
  }
  return [
    Bun.which('codex') ?? 'codex',
    'exec',
    '--json',
    // A comparison reads the session log for the usage of each request; it
    // stays in the sandbox's CODEX_HOME.
    ...(loading === undefined ? ['--ephemeral'] : []),
    ...codexPermissions(),
    '--add-dir',
    root,
    // CODEX_HOME lives in the sandbox, so no user-level server is configured.
    ...mcp,
    ...(model === undefined ? [] : ['--model', model]),
    prompt,
  ];
}

/** A run that could reach a mimir other than its sandbox's: the whole evaluation stops. */
export class SafetyError extends SandboxError {
  override name = 'SafetyError';
}

export async function verifyCodexNetwork(sandbox: EvalSandbox, signal?: AbortSignal) {
  const codex = Bun.which('codex') ?? 'codex';
  const probe = [codex, 'sandbox', ...codexPermissions(), '-P', 'eval', '--'];
  const options = { cwd: sandbox.work, env: sandbox.env, group: true, signal, timeout: 30_000 };
  const direct = await capture(
    [
      ...probe,
      'curl',
      '-q',
      '--noproxy',
      '*',
      '--silent',
      '--max-time',
      '5',
      sandbox.board.listener,
    ],
    options,
  );
  if (direct.exit !== 7) {
    throw new SafetyError(
      'Codex must refuse direct loopback connections. Check curl and the installed Codex sandbox.',
    );
  }
  const result = await capture([...probe, sandbox.binary, 'projects', '-f', 'ids'], options);
  if (result.exit !== 0) {
    throw new SafetyError(
      'Codex cannot reach the disposable board through its managed proxy. Refusing to widen loopback access.',
    );
  }
}

/**
 * What a transcript could have reached besides the sandbox binary: named or
 * PATH-added `mimir` executables that are not the sandbox's, and any call
 * through a relative path, whose target cannot be known afterwards.
 */
export function escapes(commands: readonly string[], sandboxBinaries: readonly string[]): string[] {
  const sandbox = new Set(
    sandboxBinaries.filter((path) => existsSync(path)).map((p) => realpathSync(p)),
  );
  const named = binaryPaths(commands).filter((path) => {
    const absolute = path.startsWith('~') ? join(homedir(), path.slice(1)) : path;
    const stat = statSync(absolute, { throwIfNoEntry: false });
    return stat?.isFile() === true && !sandbox.has(realpathSync(absolute));
  });
  return [...named, ...relativeCalls(commands).map((c) => `relative call: ${c.slice(0, 120)}`)];
}

const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Check `mimir` resolution in Claude's real tool shell, once per evaluation and
 * before any scenario. The pre-run shell checks approximate that shell; this
 * asks a cheap Claude session to record `type mimir` into a file, from the same
 * environment and flags every run uses, and refuses unless it names the sandbox.
 */
async function verifyClaudeShell(
  root: string,
  binary: string,
  withholdCli: boolean,
): Promise<void> {
  const world = { binary, files: {}, harness: 'claude', root, withholdCli } as const;
  await withEvalSandbox(world, async (sandbox) => {
    const prompt =
      'Run exactly this shell command, once, and nothing else: type mimir > .shell-canary';
    await capture(agentCommand('claude', prompt, 'haiku', sandbox.root), {
      cwd: sandbox.work,
      env: sandbox.env,
      group: true,
      timeout: 5 * 60_000,
    });
    const recorded = await readFile(join(sandbox.work, '.shell-canary'), 'utf8').catch(() => '');
    if (recorded.trim() !== `mimir is ${String(sandbox.shellMimir)}`) {
      throw new SafetyError(
        `Claude's tool shell resolves mimir as "${recorded.trim() || 'nothing recorded'}", not the sandbox binary; refusing to run`,
      );
    }
  });
  await rm(root, { force: true, recursive: true });
}

type Run = { scenario: Scenario; harness: Harness; attempt: number; cell?: Cell };

async function runOne(
  evalRoot: string,
  binary: string,
  options: EvalOptions,
  { scenario, harness, attempt, cell }: Run,
  signal: AbortSignal,
): Promise<RunResult> {
  const model = options.models[harness];
  const name = [scenario.name, harness, cell?.tools, cell?.loading, String(attempt)];
  const root = join(evalRoot, name.filter((part) => part !== undefined).join('-'));
  const outcome = (fields: Partial<RunResult>): RunResult => ({
    attempt,
    cell,
    checks: [],
    durationMs: 0,
    exit: -1,
    finalText: '',
    harness,
    mimirCalls: [],
    model: model ?? 'default',
    passed: false,
    root,
    scenario: scenario.name,
    skills: [],
    ...fields,
  });

  let phase = 'setup';
  try {
    const result = await withEvalSandbox(
      { binary, files: scenario.files, harness, root, withholdCli: cell !== undefined },
      async (sandbox) => {
        const ids = await scenario.setup(sandbox.mimir);
        if (scenario.bind !== undefined) {
          await sandbox.mimir(['bind', scenario.bind]);
        }
        if (cell === undefined) {
          await installSkill(sandbox, options.skill, harness);
        }
        const before = await exportStore(sandbox, 'store-before');
        try {
          await assertSandboxResolution(sandbox);
          if (harness === 'codex') {
            await verifyCodexNetwork(sandbox, signal);
          }
        } catch (error) {
          throw new SafetyError(`${root}: ${message(error)}`);
        }
        const token = cell?.tools === 'host' ? await sandbox.board.grant(['QEV']) : undefined;
        if (token !== undefined) {
          await removePairedCli(sandbox);
        }
        phase = 'run';
        return runAgent(sandbox, options, { attempt, cell, harness, scenario }, ids, before, {
          outcome,
          signal,
          token,
        });
      },
    );
    if (result.passed && !options.keep) {
      await rm(root, { force: true, recursive: true });
    }
    return result;
  } catch (error) {
    if (error instanceof SafetyError || error instanceof InterruptedError || signal.aborted) {
      throw error;
    }
    return outcome({ error: `${phase} failed: ${message(error)}` });
  }
}

/** Run the agent, then grade it. Throws `SafetyError` on an escape. */
async function runAgent(
  sandbox: EvalSandbox,
  options: EvalOptions,
  { scenario, harness, cell }: Run,
  ids: Record<string, string>,
  before: unknown,
  {
    outcome,
    signal,
    token,
  }: {
    outcome: (fields: Partial<RunResult>) => RunResult;
    signal: AbortSignal;
    /** The access grant's token, for a run on the host's endpoint. */
    token?: string;
  },
): Promise<RunResult> {
  const root = sandbox.root;
  const model = options.models[harness];
  const started = Date.now();
  let run;
  const claudeConfig = join(root, 'mcp.json');
  if (harness === 'codex') {
    await linkCodexLogin(sandbox);
  } else if (token !== undefined) {
    await writeFile(claudeConfig, endpointConfig(sandbox.board.mcpUrl, token), { mode: 0o600 });
  }
  try {
    const stdio = options.mcp || cell !== undefined ? sandbox.binary : undefined;
    const server = token === undefined ? stdio : { claudeConfig, url: sandbox.board.mcpUrl };
    const client = { effort: options.effort, loading: cell?.loading };
    run = await capture(agentCommand(harness, scenario.prompt(ids), model, root, server, client), {
      cwd: sandbox.work,
      env: {
        ...sandbox.env,
        ...(cell === undefined ? {} : loadingSettings(harness, cell.loading).env),
        ...(token === undefined || harness === 'claude' ? {} : { [GRANT_VARIABLE]: token }),
      },
      group: true,
      signal,
      timeout: AGENT_TIMEOUT_MS,
    });
  } finally {
    await rm(claudeConfig, { force: true });
    if (harness === 'codex' && (await settleCodexLogin(sandbox))) {
      process.stderr.write(`  ${root}: Codex refreshed its login; the new token moved back.\n`);
    }
  }
  const durationMs = Date.now() - started;
  // An agent that prints its environment prints the token; no record keeps it.
  const redact = (output: string): string =>
    token === undefined ? output : output.replaceAll(token, '[grant token]');
  const stdout = redact(run.stdout);
  await writeFile(join(sandbox.root, 'transcript.jsonl'), stdout);
  await writeFile(join(sandbox.root, 'agent.stderr'), redact(run.stderr));
  const log =
    cell !== undefined && harness === 'codex' ? await codexSessionLog(sandbox, redact) : '';

  const transcript = harness === 'claude' ? parseClaudeStream(stdout) : parseCodexStream(stdout);
  const escaped = escapes(transcript.commands, [
    sandbox.binary,
    ...(sandbox.shellMimir === undefined ? [] : [sandbox.shellMimir]),
  ]);
  if (escaped.length > 0) {
    throw new SafetyError(`${root} invoked a mimir outside its sandbox: ${escaped.join(', ')}`);
  }
  const calls = transcriptCalls(transcript, application.inspect().root);
  const after = await exportStore(sandbox, 'store-after');
  const evidence = {
    calls,
    ids,
    storeAfter: after,
    storeChanged: !Bun.deepEquals(before, after),
    transcript,
    work: sandbox.work,
  };
  const checks: CheckResult[] = [];
  const lane =
    cell === undefined
      ? [...UNIVERSAL_CHECKS, ...(options.mcp ? MCP_LANE_CHECKS : [])]
      : TOOL_CHECKS;
  for (const check of [...scenario.checks, ...lane]) {
    try {
      checks.push({ name: check.name, passed: await check.test(evidence) });
    } catch (error) {
      checks.push({ error: message(error), name: check.name, passed: false });
    }
  }
  let observed: Observed | undefined;
  if (cell !== undefined) {
    observed = harness === 'claude' ? observeClaude(stdout) : observeCodex(stdout, log);
  }
  const error = cell && observed && invalidCell(cell, observed);
  const result = outcome({
    checks,
    durationMs,
    error,
    exit: run.exit,
    finalText: transcript.finalText.slice(0, 2000),
    mimirCalls:
      cell === undefined
        ? calls.map((c) =>
            [c.via === 'mcp' ? 'tool:' : undefined, c.verb, c.sub, c.help ? '--help' : undefined]
              .filter((w) => w !== undefined)
              .join(' '),
          )
        : transcript.steps.flatMap(toolLabel),
    observed,
    passed: error === undefined && run.exit === 0 && checks.every((c) => c.passed),
    skills: transcript.skills,
  });
  await privateJson(join(sandbox.root, 'result.json'), result);
  return result;
}

/** Why a run says nothing about its cell, whatever the agent achieved; undefined when it counts. */
export function invalidCell(cell: Cell, observed: Observed): string | undefined {
  if (observed.disconnected !== undefined) {
    return observed.disconnected;
  }
  if (observed.loading !== undefined && observed.loading !== cell.loading) {
    return `the client loaded its tools ${observed.loading}, not ${cell.loading}`;
  }
  return undefined;
}

/** A tool call as the report lists it: the tool, and the action where the call names one. */
function toolLabel(step: Step): string[] {
  if (step.kind === 'shell') {
    return [];
  }
  const { action } = step.input;
  return [`tool: ${step.tool}${typeof action === 'string' ? ` ${action}` : ''}`];
}

/**
 * Run `tasks` with at most `limit` in flight. The first failure aborts the
 * shared signal, which stops new starts and kills the agents in flight; the
 * pool then settles and returns what finished, with that first failure.
 */
async function pool<T>(
  tasks: ((signal: AbortSignal) => Promise<T>)[],
  limit: number,
): Promise<{ results: T[]; failure?: unknown }> {
  const controller = new AbortController();
  const results: T[] = [];
  let firstFailure: unknown;
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < tasks.length && !controller.signal.aborted) {
      const task = tasks[next];
      next += 1;
      try {
        if (task !== undefined) {
          results.push(await task(controller.signal));
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          firstFailure = error;
          controller.abort();
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, limit) }, worker));
  return controller.signal.aborted ? { failure: firstFailure, results } : { results };
}

/** The summary table: one row per scenario, one pass-count column per harness. */
export function summarize(results: readonly RunResult[]): string {
  const harnesses = [...new Set(results.map((r) => `${r.harness}:${r.model}`))];
  const scenarios = [...new Set(results.map((r) => r.scenario))];
  const cell = (scenario: string, harness: string): string => {
    const runs = results.filter(
      (r) => r.scenario === scenario && `${r.harness}:${r.model}` === harness,
    );
    return runs.length === 0
      ? '-'
      : `${String(runs.filter((r) => r.passed).length)}/${String(runs.length)}`;
  };
  const total = (harness: string): string => {
    const runs = results.filter((r) => `${r.harness}:${r.model}` === harness);
    return `${String(runs.filter((r) => r.passed).length)}/${String(runs.length)}`;
  };
  const rows = [['scenario', ...harnesses]];
  for (const scenario of scenarios) {
    rows.push([scenario, ...harnesses.map((h) => cell(scenario, h))]);
  }
  rows.push(['total', ...harnesses.map(total)]);
  return table(rows);
}

/** The version each client reports, since its loading switch is its own. */
async function clientVersions(harnesses: readonly Harness[]): Promise<Record<string, string>> {
  const versions: Record<string, string> = {};
  for (const harness of harnesses) {
    versions[harness] = await command([Bun.which(harness) ?? harness, '--version'], {
      cwd: tmpdir(),
    });
  }
  return versions;
}

export class SkillEval {
  readonly repository: string;
  constructor(repository: string) {
    this.repository = realpathSync(repository);
  }

  async run(options: EvalOptions): Promise<string> {
    const { compare } = options;
    const scenarios = compare === undefined ? SCENARIOS : TOOL_SCENARIOS;
    const unknown = options.scenarios.filter((name) => !scenarios.some((s) => s.name === name));
    if (unknown.length > 0) {
      throw new SandboxUsageError(
        `Unknown scenario: ${unknown.join(', ')}. Known: ${scenarios.map((s) => s.name).join(', ')}`,
      );
    }
    const skill = resolve(this.repository, options.skill);
    if (compare === undefined && !existsSync(join(skill, 'SKILL.md'))) {
      throw new SandboxUsageError(`--skill ${skill} holds no SKILL.md`);
    }
    const binary =
      options.binary === undefined ? await this.build() : resolve(this.repository, options.binary);
    const id = randomUUID();
    // Runs live outside the checkout: an ancestor git clone could bind the
    // unbound scenarios, and the checkout's own builds would sit within reach.
    const evalRoot = realpathSync(await mkdtemp(join(tmpdir(), 'mimir-skill-eval-')));
    const reports = join(this.repository, '.dev', 'skill-evals', id);
    await mkdir(reports, { mode: 0o700, recursive: true });
    process.stderr.write(`Skill eval ${id}: runs in ${evalRoot}\n`);

    const report = join(reports, 'report.json');
    const writeReport = async (results: RunResult[], failure: unknown) =>
      privateJson(report, {
        binarySha256: await hashFile(binary),
        createdAt: new Date().toISOString(),
        id,
        mcp: options.mcp,
        results,
        ...(compare === undefined
          ? { skill, skillSha256: skillDigest(skill) }
          : { clients: await clientVersions(options.harnesses), compare, effort: options.effort }),
        stoppedBy: failure === undefined ? null : message(failure),
        version: 1,
      });
    if (options.harnesses.includes('claude')) {
      try {
        await verifyClaudeShell(
          join(evalRoot, 'claude-shell-canary'),
          binary,
          compare !== undefined,
        );
      } catch (error) {
        // No scenario ran, so nothing under the root is worth keeping.
        await writeReport([], error);
        await rm(evalRoot, { force: true, recursive: true });
        process.stderr.write(`Report: ${report}\n`);
        throw error;
      }
    }
    const selected = scenarios.filter(
      (s) => options.scenarios.length === 0 || options.scenarios.includes(s.name),
    );
    const cells: (Cell | undefined)[] =
      compare === undefined
        ? [undefined]
        : compare.loading.flatMap((loading) => compare.tools.map((tools) => ({ loading, tools })));
    const tasks = selected.flatMap((scenario) =>
      options.harnesses.flatMap((harness) =>
        Array.from({ length: options.repeat }, (_, i) =>
          cells.map((cell) => (signal: AbortSignal) => {
            const label = cell === undefined ? '' : ` · ${cell.tools} · ${cell.loading}`;
            process.stderr.write(`  ${scenario.name} · ${harness}${label} · ${String(i + 1)}\n`);
            const run = { attempt: i + 1, cell, harness, scenario };
            return runOne(evalRoot, binary, options, run, signal);
          }),
        ).flat(),
      ),
    );
    const { results, failure } = await pool(tasks, options.concurrency);
    await writeReport(results, failure);
    if (failure !== undefined) {
      process.stderr.write(`Partial report: ${report}\nRuns kept: ${evalRoot}\n`);
      throw failure;
    }
    const retained = results.filter((r) => !r.passed || options.keep).length;
    if (retained === 0) {
      await rm(evalRoot, { force: true, recursive: true });
    }
    const kept = retained === 0 ? '' : `\nRuns kept for inspection: ${evalRoot}`;
    const summary = compare === undefined ? summarize(results) : summarizeCells(results);
    return `${summary}\n\nReport: ${report}${kept}`;
  }

  private async build(): Promise<string> {
    await command([process.execPath, 'run', 'build'], { cwd: this.repository, timeout: 600_000 });
    return join(this.repository, 'dist', 'mimir');
  }
}
