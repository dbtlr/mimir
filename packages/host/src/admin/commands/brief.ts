/**
 * `brief run <KEY>`: write one project's daily brief now (ADR 0048), as a brief
 * run of the host's agent runtime. The command runs the brief run in its own
 * process against the host's store and waits for it; the runs table's one
 * running slot holds across this process and the serving host. It is the
 * manual trigger until the console's Refresh and the schedule arrive.
 */
import { Command, FatalError } from '@loomcli/core';
import { helpCommand } from '@loomcli/plugins/help/extension';
import { defaultFormat } from '@mimir/cli/src/default-format';
import { proseViews } from '@mimir/cli/src/render/machine';
import { okLine, presentationOf } from '@mimir/cli/src/render/presentation';
import type { Presentation } from '@mimir/cli/src/render/presentation';
import { MimirError } from '@mimir/contract';

import type { BriefRunRefusal, RunOutcome } from '../../server/agent-runner';
import type { AdminBriefRun, AdminPorts } from '../ports';

type BriefRunValue = { project: string; outcome: RunOutcome; presentation: Presentation };

/** Why the host refused to start the brief run, as one sentence and what to do about it. */
export function refusalOf(project: string, refusal: BriefRunRefusal): MimirError {
  switch (refusal.reason) {
    case 'unconfigured': {
      return new MimirError(
        'conflict',
        'agent runs are not set up on this host',
        'set MIMIR_AGENT_TOKEN_FILE to a file holding a claude setup-token token',
      );
    }
    case 'misconfigured': {
      return new MimirError(
        'conflict',
        `agent runs are not set up: ${refusal.setting} is ${refusal.problem}`,
      );
    }
    case 'disconnected': {
      return new MimirError(
        'conflict',
        'the agent token was refused',
        'replace the file MIMIR_AGENT_TOKEN_FILE names with a fresh token',
      );
    }
    case 'managed-policy': {
      return new MimirError(
        'conflict',
        `Claude Code managed settings exist on the host (${refusal.paths.join(', ')}) and would override the run's limits`,
        'remove them to run agents',
      );
    }
    case 'budget': {
      return new MimirError(
        'conflict',
        `a run reserves ${refusal.runTokens} tokens and ${Math.max(0, refusal.dailyTokens - refusal.usedTokens)} are left today`,
        `the budget resets at ${refusal.resetsAt.toISOString()} (midnight ${refusal.timezone})`,
      );
    }
    case 'busy': {
      const { running } = refusal;
      const holder =
        running === null
          ? 'another run was holding the slot and has just ended'
          : `run ${running.id} (${running.kind} of ${running.task ?? running.project}) holds the one running slot`;
      return new MimirError('conflict', `agents run one at a time: ${holder}`, 'try again later');
    }
    case 'brief-names-task': {
      return new MimirError('validation', 'a brief run belongs to a project, so it takes no task');
    }
    case 'project-not-found': {
      return new MimirError('not_found', `${project} doesn't exist`);
    }
    case 'project-archived': {
      return new MimirError(
        'conflict',
        `${project} is archived, and an archived project gets no brief`,
        `unarchive it first: mimir unarchive ${project}`,
      );
    }
    case 'brief-off': {
      return new MimirError(
        'conflict',
        `project ${project} has its brief switch off`,
        `turn it on first: mimir update ${project} --briefed`,
      );
    }
    default: {
      const _exhaustive: never = refusal;
      return _exhaustive;
    }
  }
}

/**
 * Wait for a started brief run. Ctrl-C or SIGTERM cancels it and keeps
 * waiting, so the run stops at its gate and settles `cancelled` on what it
 * used; leaving it to die would hold the running slot until it went stale.
 */
async function finishedOrCancelled(
  start: Extract<AdminBriefRun, { started: true }>,
  signal: AbortSignal,
  warn: (line: string) => void,
): Promise<RunOutcome> {
  const stop = async () => {
    warn(`stopping brief run ${start.runId}; press Ctrl-C again to quit without waiting`);
    try {
      await start.cancel();
    } catch (error) {
      warn(`the cancel failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  if (signal.aborted) {
    void stop();
    return start.finished;
  }
  const onAbort = () => void stop();
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    return await start.finished;
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

export function briefCommand(ports: AdminPorts) {
  const views = proseViews<BriefRunValue>(
    ({ outcome, presentation, project }) =>
      okLine(presentation, `wrote the brief for ${project}: ${outcome.outcome}`),
    { json: ({ outcome }) => outcome, jsonl: 'compact' },
  );
  return new Command('brief', {
    description: "Write a project's daily brief.",
  }).command(
    new Command('run', {
      description:
        "Write one project's daily brief now, as a brief run of the host's agent runtime, and wait for it. The project's brief switch must be on. A run that fails, runs out of time, or returns a brief the host's checks refuse saves nothing, and exits 1 with the reason. Ctrl-C stops the run and waits while it closes on the tokens it used; a second Ctrl-C quits at once.",
      extensions: [
        defaultFormat({ piped: 'json', terminal: 'records' }),
        helpCommand({
          examples: [{ command: 'brief run MMR', note: "write MMR's brief now" }],
        }),
      ],
    })
      .argument('project', { description: 'The project key.', required: true })
      .result<BriefRunValue>({ views })
      .views({ records: views.records }, { default: 'records' })
      .action(async ({ args, host, out, signal }) => {
        const project = args.project.toUpperCase();
        const start = await ports.briefRun(project);
        if (!start.started) {
          throw refusalOf(project, start);
        }
        const outcome = await finishedOrCancelled(start, signal, (line) => out.warn(line));
        if (outcome.state !== 'succeeded') {
          throw new FatalError(
            `brief run ${outcome.runId} ended ${outcome.state}: ${outcome.outcome}`,
          );
        }
        await out.results({ outcome, presentation: presentationOf(host, false), project });
      }),
  );
}
