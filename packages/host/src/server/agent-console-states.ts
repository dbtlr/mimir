import type { AgentDisconnection, AgentMisconfiguration } from './agent-states';

/*
 * What the console reads from and gets back from the agent runtime (ADR 0041,
 * MMR-633), in the T3 integration's pattern: tagged states, never a thrown
 * failure for something the operator can fix. The console's client bundle
 * loads this file, so it imports types only.
 */

/** A run's lifecycle as the runs table records it. */
export type AgentRunState = 'running' | 'succeeded' | 'failed' | 'cancelled' | 'interrupted';

/** One run as the console shows it. */
export type AgentRunView = {
  id: string;
  project: string;
  task: string;
  kind: 'groom';
  state: AgentRunState;
  /** The model id the run used. */
  model: string;
  /**
   * Tokens processed so far, or the settled total once the run ended: input,
   * cache reads, cache writes, and output.
   */
  usedTokens: number;
  /** The run's token ceiling, reserved against the day's budget at admission. */
  reservedTokens: number;
  /**
   * What the run counts against the day's budget: its settled total, or,
   * while it runs or when its usage never settled, the larger of its
   * reservation and its streamed usage.
   */
  chargedTokens: number;
  startedAt: Date;
  endedAt: Date | null;
  heartbeatAt: Date;
  /** The one line the runner recorded when the run ended; null while it runs. */
  outcome: string | null;
  /** The run ended cancelled because the operator stopped it from the console, not at its ceiling. */
  stoppedFromConsole: boolean;
  /**
   * What a run stopped from the console ended on besides the stop, such as
   * its usage summary or a failure's reason; null for any other run, or when
   * its outcome says nothing more.
   */
  stopDetail: string | null;
  /** A running run whose heartbeat is older than the stale window: its host most likely stopped. */
  stale: boolean;
  /** A cancel is recorded on the running run: the console shows "Stopping" until its row closes. */
  stopping: boolean;
  /**
   * The console may offer Stop: the serving process holds the run, its
   * stream has not ended, no cancel is recorded yet, and it is not stale.
   */
  cancellable: boolean;
};

/** The day's agent budget. */
export type AgentBudgetView = {
  dailyTokens: number;
  /** What one run reserves at admission: a start needs this much left. */
  runTokens: number;
  usedTokens: number;
  remainingTokens: number;
  /** The next midnight in `timezone`. */
  resetsAt: Date;
  timezone: string;
};

/**
 * The agent card on one task's page. `unconfigured` hides the card. The card
 * shows only on `todo` tasks; the page decides that from the task itself.
 */
export type GroomCard =
  | { state: 'unconfigured' }
  | ({ state: 'misconfigured' } & AgentMisconfiguration)
  /** The API refused the token; `tokenModifiedAt` is the refused file's modification time. */
  | { state: 'disconnected'; reason: AgentDisconnection; tokenModifiedAt: Date }
  /** Claude Code managed settings exist on the host, so every start would be refused. */
  | { state: 'managed-policy'; paths: string[] }
  | {
      state: 'ready';
      /** The model a new run uses. */
      model: string;
      /** When the token file last changed: the card shows its age, since a setup-token token lasts one year. */
      tokenModifiedAt: Date;
      budget: AgentBudgetView;
      /** The groom run holding the one running slot, on this task or another; null when none does. */
      running: AgentRunView | null;
      /**
       * A run of another kind holding the one running slot, such as a brief
       * run; null when none does. The groom views name it but do not show it.
       */
      otherRun: OtherRunView | null;
      /** This task's most recent run that has ended; null when it has none. */
      lastRun: AgentRunView | null;
      /** The task's project has a remote for the host to clone. */
      hasRemote: boolean;
    };

/** A run of another kind than groom, as the groom views name it: a brief run of one project. */
export type OtherRunView = {
  id: string;
  kind: 'brief';
  project: string;
  startedAt: Date;
  /** Its heartbeat is older than the stale window, so the next start clears it. */
  stale: boolean;
};

/** The run holding the slot, as a busy refusal names it. */
export type SlotHolderView =
  | { kind: 'groom'; id: string; task: string; startedAt: Date }
  | { kind: 'brief'; id: string; project: string; startedAt: Date };

/** A project's brief run as the Brief tab shows it: its state, how it started, and how it ended. */
export type BriefRunView = {
  id: string;
  state: AgentRunState;
  /** `console` for Refresh or `mimir-host brief run`; `schedule` for the morning's pass. */
  trigger: 'console' | 'schedule';
  startedAt: Date;
  endedAt: Date | null;
  /** The one line the runner recorded when the run ended; null while it runs. */
  outcome: string | null;
  /** A running run whose heartbeat is older than the stale window: its host most likely stopped. */
  stale: boolean;
};

/**
 * What a project's Brief tab reads of the agent runtime (MMR-871).
 * `unconfigured` shows no Refresh; `unavailable` names why no run can start.
 */
export type BriefRunCard =
  | { state: 'unconfigured' }
  | { state: 'unavailable'; reason: 'misconfigured' | 'disconnected' | 'managed-policy' }
  | {
      state: 'ready';
      /** The day's budget: Refresh is held while it cannot cover a run's reservation. */
      budget: AgentBudgetView;
      /** The project's most recent brief run, running or ended; null when it has none. */
      latest: BriefRunView | null;
      /** Another run holding the one running slot; null when none does or this project's brief run does. */
      otherRun: SlotHolderView | null;
    };

/** The running run for a work page's Now, with its task's title. */
export type AgentActivity = {
  running: (AgentRunView & { taskTitle: string | null }) | null;
};

/** Why a start did not happen: the runner's refusal, with its instants as `Date`s. */
export type GroomRefusal =
  | { reason: 'unconfigured' }
  | ({ reason: 'misconfigured' } & AgentMisconfiguration)
  | { reason: 'disconnected' }
  /** Claude Code managed settings exist on the host and would override the run's options. */
  | { reason: 'managed-policy'; paths: string[] }
  | { reason: 'task-not-found' }
  | { reason: 'task-not-todo'; lifecycle: string }
  | { reason: 'no-remote' }
  | {
      reason: 'budget';
      usedTokens: number;
      runTokens: number;
      dailyTokens: number;
      resetsAt: Date;
      /** The budget day's IANA time zone, whose midnight `resetsAt` is. */
      timezone: string;
    }
  /** Another run holds the slot; `running` is null when it ended before it could be read. */
  | { reason: 'busy'; running: SlotHolderView | null };

/** Why a brief run did not start: the refusals every run shares, and the brief's own. */
export type BriefRefusal =
  | Exclude<GroomRefusal, { reason: 'task-not-found' | 'task-not-todo' | 'no-remote' }>
  /** A brief run belongs to its project alone. */
  | { reason: 'brief-names-task' }
  | { reason: 'project-not-found' }
  /** An archived project never gets a brief. */
  | { reason: 'project-archived' }
  /** The project's brief switch is off. */
  | { reason: 'brief-off' };

/** One project: what a brief run is started for. */
export type BriefTarget = { project: string };

/** What starting a brief run answers. A started run settles in the background. */
export type BriefStartResult =
  | { state: 'started'; runId: string }
  | { state: 'refused'; refusal: BriefRefusal };

/** What Groom with agent answers. A started run settles in the background. */
export type GroomStartResult =
  | { state: 'started'; runId: string }
  | { state: 'refused'; refusal: GroomRefusal };

/** One task in one project: what the card reads and what a start acts on. */
export type GroomTarget = { project: string; task: string };

/** The run a cancel names. */
export type GroomCancelTarget = { runId: string };

/**
 * What Cancel answers (ADR 0041's 2026-11-09 refinement). Only `cancelling`
 * recorded a cancel; every other answer changed nothing.
 */
export type GroomCancelResult =
  /** The serving process holds the run and recorded the cancel; a repeat answers the same. */
  | { state: 'cancelling' }
  /** The run's stream already ended; it closes as it would have. */
  | { state: 'ending' }
  /** No run has that id. */
  | { state: 'unknown' }
  /** The run is no longer running; `runState` is the state it ended in. */
  | { state: 'ended'; runState: Exclude<AgentRunState, 'running'> }
  /** The serving process's close of the run failed; the row goes stale and is interrupted. */
  | { state: 'closing' }
  /** The run's host stopped reporting; the next admission interrupts it. */
  | { state: 'stale' }
  /** Another host process holds the run, which this one cannot reach. */
  | { state: 'another-host' };

/**
 * The host's console-facing agent surface (MMR-633), beside the Engine like
 * the T3 adapter. Each method answers a tagged state.
 */
export type AgentConsole = {
  card: (target: GroomTarget) => Promise<GroomCard>;
  activity: () => Promise<AgentActivity>;
  startGroom: (target: GroomTarget) => Promise<GroomStartResult>;
  cancelGroom: (target: GroomCancelTarget) => Promise<GroomCancelResult>;
  /** Start one project's brief run (ADR 0048): started, or why not. */
  startBrief: (target: BriefTarget) => Promise<BriefStartResult>;
  /** A project's Brief tab: whether runs can start, its latest brief run, and another run holding the slot. */
  briefRun: (target: BriefTarget) => Promise<BriefRunCard>;
};
