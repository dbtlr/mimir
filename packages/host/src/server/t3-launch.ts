import { taskStandingWords } from '@mimir/contract';
import type { TaskStanding } from '@mimir/contract';

import type { T3LaunchChoiceRequest } from './t3-input';
import type { T3ChoiceField, T3LaunchedThread, T3System } from './t3-states';

/*
 * The launch's host-memory parts and pure checks: the
 * attempt registry, one launch per task at a time, the step-2 checks of a
 * choice against the system it names, and the words a launched task's thread
 * is sent. The adapter in t3.ts runs the steps.
 */

/** How long the host remembers an attempt, and how many it keeps. */
export const ATTEMPT_TTL_MS = 24 * 60 * 60 * 1000;
export const ATTEMPT_CAP = 256;

/** The launch choice an attempt is bound to: every choice field, never the task, the piece, the change, or the attempt. */
export function choiceKey(input: T3LaunchChoiceRequest): string {
  const { model, workspace } = input;
  return JSON.stringify({
    environmentId: input.environmentId,
    interactionMode: input.interactionMode,
    model: {
      instanceId: model.instanceId,
      model: model.model,
      // Order carries no meaning: the same options in another order are the same choice.
      options: model.options
        .map((option) => [option.id, option.value] as const)
        .toSorted(([a], [b]) => a.localeCompare(b)),
    },
    projectId: input.projectId,
    runtimeMode: input.runtimeMode,
    workspace: { branch: workspace.branch ?? null, type: workspace.type },
  });
}

/** A new thread's request id, first message, and title. */
export type ThreadOpening = { clientRequestId: string; message: string; title: string };

type AttemptEntry = {
  task: string;
  choice: string;
  createdAt: number;
  /** What the first send opened the thread with; a resend under its request id repeats it. */
  opening: ThreadOpening;
  /** Set once T3 answers with the thread. */
  thread?: T3LaunchedThread;
  /** T3 took the message that tells the thread its task is queued. */
  told?: boolean;
};

/**
 * The attempts the host has sent to T3, each with its task, its checked
 * choice, and the thread once T3 answers. Entries live 24 hours, at most 256
 * are kept, and a new one evicts the oldest. Nothing survives a restart.
 */
export function createAttemptRegistry(clock: () => number) {
  const attempts = new Map<string, AttemptEntry>();
  const live = (entry: AttemptEntry) => clock() - entry.createdAt < ATTEMPT_TTL_MS;
  const read = (attempt: string) => {
    const entry = attempts.get(attempt);
    if (entry !== undefined && !live(entry)) {
      attempts.delete(attempt);
      return undefined;
    }
    return entry;
  };
  return {
    /** Whether the attempt is known with another task or another choice. */
    conflicts: (attempt: string, task: string, choice: string): boolean => {
      const entry = read(attempt);
      return entry !== undefined && (entry.task !== task || entry.choice !== choice);
    },
    /** Record that T3 took the message that the attempt's task is queued. */
    markTold: (attempt: string): void => {
      const entry = read(attempt);
      if (entry !== undefined) {
        entry.told = true;
      }
    },
    /** What a known attempt opened its thread with. */
    opening: (attempt: string): ThreadOpening | undefined => read(attempt)?.opening,
    /** Remember an attempt about to be sent to T3; a known one keeps its entry. */
    remember: (attempt: string, task: string, choice: string, opening: ThreadOpening): void => {
      if (read(attempt) !== undefined) {
        return;
      }
      for (const [key, held] of attempts) {
        if (!live(held)) {
          attempts.delete(key);
        }
      }
      while (attempts.size >= ATTEMPT_CAP) {
        const oldest = attempts.keys().next().value;
        if (oldest === undefined) {
          break;
        }
        attempts.delete(oldest);
      }
      attempts.set(attempt, { choice, createdAt: clock(), opening, task });
    },
    /** Record the thread T3 answered for a remembered attempt. */
    settle: (attempt: string, thread: T3LaunchedThread): void => {
      const entry = read(attempt);
      if (entry !== undefined) {
        entry.thread = thread;
      }
    },
    /** The thread a known attempt reached, if T3 has answered it. */
    thread: (attempt: string): T3LaunchedThread | undefined => read(attempt)?.thread,
    /** Whether T3 took the message that an attempt's task is queued. An unknown attempt was never told. */
    told: (attempt: string): boolean => read(attempt)?.told === true,
  };
}

/** Run one task's launches one at a time: a second waits for the first to settle. */
export function createTaskLocks() {
  // Each task's last launch, settled either way; a new launch waits on it.
  const tails = new Map<string, Promise<void>>();
  return async <T>(task: string, run: () => Promise<T>): Promise<T> => {
    const previous = tails.get(task);
    const current = (async () => {
      await previous;
      return run();
    })();
    const tail = (async () => {
      try {
        await current;
      } catch {
        // The launch's own caller receives its failure; the next launch only waits.
      }
    })();
    tails.set(task, tail);
    try {
      return await current;
    } finally {
      if (tails.get(task) === tail) {
        tails.delete(task);
      }
    }
  };
}

/** The first message of a launched task. The launch only queues it, and `start` needs a check. */
export const workMessage = (task: string, guidance: TaskStanding | undefined): string =>
  guidance === undefined || taskStandingWords(guidance) === undefined
    ? `Work ${task}.`
    : `Work ${task}. ${checkFirst(task)}`;

const checkFirst = (task: string) =>
  `Check it against the project’s rules before you start it: mimir get ${task} --col guidance`;

/** What a thread does about its task before it is queued, and how it learns that it is. */
const waitFirst = (task: string) =>
  `but wait: a message here will say when it is queued for this thread. Then read it and its agreement, and check that it names this thread: mimir get ${task} and mimir agreement ${task}.`;

/**
 * The first message of a task whose workflow is on. The thread exists before
 * its task is queued, so an agent that reads this early is told to wait, and
 * the board, not a message, says what it may do.
 */
export function pickupMessage(
  task: string,
  approved: boolean,
  guidance: TaskStanding | undefined,
): string {
  if (!approved) {
    return `Groom ${task}, ${waitFirst(task)} Settle its text and terms with the operator, then ask for one reply that both agrees to the terms and tells you to start. This message gives neither approval nor permission.`;
  }
  const checks =
    guidance === undefined || taskStandingWords(guidance) === undefined
      ? ''
      : ` ${checkFirst(task)}`;
  return `Work ${task}, ${waitFirst(task)} Start it only while the agreement is current and gives permission to begin.${checks}`;
}

/**
 * The message that ends the wait of {@link pickupMessage}. One text for work
 * and grooming alike, so a resend repeats it exactly and the agent reads the
 * board for which it is.
 */
export const queuedMessage = (task: string): string =>
  `Mimir: ${task} is queued for this thread. Read what the board says now: mimir get ${task} and mimir agreement ${task}. Start it only if the agreement is current and gives permission to begin. Otherwise groom it with the operator first.`;

const BRANCH_TEXT = /^[A-Za-z0-9._/-]{1,200}$/;

/**
 * Whether `branch` is a branch name a launch may ask for: 1 to 200 of
 * `[A-Za-z0-9._/-]`, not starting with `-`, not `HEAD`; each `/` component
 * non-empty, starting with no `.`, ending with neither `.` nor `.lock`, and
 * holding no `..`.
 */
export function isLaunchBranch(branch: string): boolean {
  if (!BRANCH_TEXT.test(branch) || branch.startsWith('-') || branch === 'HEAD') {
    return false;
  }
  return branch
    .split('/')
    .every(
      (part) =>
        part !== '' &&
        !part.startsWith('.') &&
        !part.endsWith('.') &&
        !part.endsWith('.lock') &&
        !part.includes('..'),
    );
}

/**
 * The first field of a choice the system does not offer (step 2), or
 * undefined when every field is one it offers. `system` is the chosen
 * system's catalog entry, undefined when it has no matching project.
 */
export function invalidField(
  input: T3LaunchChoiceRequest,
  system: Extract<T3System, { status: 'reachable' }> | undefined,
): T3ChoiceField | undefined {
  if (system?.projects.some((project) => project.id === input.projectId) !== true) {
    return 'projectId';
  }
  const provider = system.providers.find(
    (offered) => offered.providerInstanceId === input.model.instanceId,
  );
  const model = provider?.models.find((offered) => offered.id === input.model.model);
  if (provider === undefined || model === undefined) {
    return 'model';
  }
  const seen = new Set<string>();
  for (const choice of input.model.options) {
    const option = model.options.find((offered) => offered.id === choice.id);
    if (seen.has(choice.id) || option === undefined || !option.values.includes(choice.value)) {
      return 'options';
    }
    seen.add(choice.id);
  }
  if (!provider.runtimeModes.includes(input.runtimeMode)) {
    return 'runtimeMode';
  }
  const { branch, type } = input.workspace;
  if (branch !== undefined && (type !== 'worktree' || !isLaunchBranch(branch))) {
    return 'branch';
  }
  return undefined;
}
