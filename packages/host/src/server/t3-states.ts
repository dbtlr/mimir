/*
 * The T3 Code integration's tagged states, shared by the console
 * server and the Connections page: types, and the plain constant lists they are
 * built from. The console's server-function module and the browser both read
 * this file, so it imports nothing.
 */

/** A setting the T3 integration depends on. */
export type T3Setting =
  | 'MIMIR_HOSTS'
  | 'MIMIR_SECRET_KEY'
  | 'MIMIR_SECRET_KEY_FILE'
  | 'MIMIR_T3_URL'
  | 'MIMIR_URL';

/** What is wrong with that setting; never its value. */
export type T3Problem = 'malformed' | 'missing' | 'not HTTPS' | 'unreadable' | 'unset';

/** One configuration problem: the setting and the problem kind. */
export type T3Misconfiguration = { setting: T3Setting; problem: T3Problem };

/** Why no usable connection exists: none saved, past its expiry, or refused by T3. */
export type T3Disconnection = 'expired' | 'none' | 'rejected';

/** The states every T3 read shares before it reaches T3's data. */
export type T3Unavailable =
  | { state: 'unconfigured' }
  | ({ state: 'misconfigured' } & T3Misconfiguration)
  | { state: 'disconnected'; reason: T3Disconnection }
  | { state: 'unreachable' };

/** The Connections page's read: the configured server's label and the token's expiry. */
export type T3Status = T3Unavailable | { state: 'connected'; label: string; expiresAt: string };

/** What Connect T3 answers: the authorization URL to send the browser to, or why it cannot. */
export type T3ConnectResult = T3Unavailable | { state: 'authorize'; url: string };

/** A model a provider offers, with its launch options. */
export type T3Model = {
  id: string;
  /** T3 may list a model without a label. */
  label: string | null;
  options: {
    id: string;
    values: (boolean | number | string)[];
    default: boolean | number | string | null;
  }[];
};

/** The runtime modes, narrowest first. */
export const T3_RUNTIME_MODES = [
  'approval-required',
  'auto-accept-edits',
  'auto',
  'full-access',
] as const;
export type T3RuntimeMode = (typeof T3_RUNTIME_MODES)[number];

/** An enabled provider on a system, with the runtime modes a launch may use. */
export type T3Provider = {
  providerInstanceId: string;
  displayName: string;
  models: T3Model[];
  runtimeModes: T3RuntimeMode[];
};

/** A T3 project whose repository matches the Mimir project's remote. */
export type T3Project = {
  id: string;
  title: string;
  defaultModelSelection: { instanceId: string; model: string } | null;
};

/**
 * One T3 environment a project can launch onto, or one that could not be
 * read. `configured` marks the `MIMIR_T3_URL` server itself; peers are false.
 */
export type T3System =
  | { configured: boolean; environmentId: string; label: string; status: 'unreachable' }
  | {
      configured: boolean;
      environmentId: string;
      label: string;
      status: 'reachable';
      projects: T3Project[];
      defaultThreadEnvMode: string | null;
      providers: T3Provider[];
    };

/** The launch catalog for one Mimir project. */
export type T3Catalog =
  | T3Unavailable
  | { state: 'connected'; expiresAt: string; noRemote: boolean; systems: T3System[] };

/** Where the OAuth callback sends the browser: `/settings/connections?t3=<reason>`. */
export const T3_CALLBACK_REASONS = [
  'connected',
  'denied',
  'failed',
  'issuer',
  'misconfigured',
  'read_only',
  'stale',
] as const;
export type T3CallbackReason = (typeof T3_CALLBACK_REASONS)[number];

/** A launch attempt id: one launch of one task with one choice. */
export const T3_ATTEMPT_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

/** A model option's chosen value, in T3's `{ id, value }` form. */
export type T3OptionChoice = { id: string; value: boolean | number | string };

/** Where the thread works: the project checkout, or a new worktree with an optional new branch. */
export type T3Workspace = { type: 'root' } | { type: 'worktree'; branch?: string };

/** The launch server function's input: a choice, never a T3 operation. */
export type T3LaunchInput = {
  task: string;
  environmentId: string;
  projectId: string;
  model: { instanceId: string; model: string; options: T3OptionChoice[] };
  runtimeMode: T3RuntimeMode;
  interactionMode: 'default' | 'plan';
  workspace: T3Workspace;
  attempt: string;
  /** The version of the pickup the operator was shown; absent when the page showed none. */
  pickupVersion?: string;
  /** A missed notification can only wake an existing reservation. */
  notifyOnly?: boolean;
};

/** The input field an `invalid` launch names. */
export type T3LaunchField =
  | 'attempt'
  | 'branch'
  | 'environmentId'
  | 'interactionMode'
  | 'model'
  | 'options'
  | 'projectId'
  | 'runtimeMode'
  | 'task'
  | 'workspace';

/** The thread a launch reached. */
export type T3LaunchedThread = { threadId: string; environmentId: string; label: string };

/**
 * What a launch answers. `unreachable`, `not_queued`, `unconfirmed`, and
 * `untold` are retried with the same attempt. The last three variants belong to
 * a project whose workflow is on:
 *
 * - `changed`: the task or its merge terms are not the ones the operator was
 *   shown, so nothing was reserved. `thread` is there when T3 had already
 *   started one.
 * - `unconfirmed`: the thread is known, but the host cannot tell whether the
 *   task was reserved for it.
 * - `untold`: the task is reserved for the thread, but the message that tells
 *   the agent so did not go through. A retry sends only that message.
 *
 * There, `thread` on `changed` and `taken` is the one this attempt already
 * made, which the task is not reserved for; and `taken` can also name a session
 * that has started the task, or is assigned to it.
 */
export type T3LaunchResult =
  | T3Unavailable
  | { state: 'not_ready'; released?: true }
  | {
      state: 'taken';
      harness: string | null;
      session: string | null;
      host: string | null;
      thread?: T3LaunchedThread;
    }
  | { state: 'invalid'; field: T3LaunchField }
  | { state: 'refused' }
  | ({ state: 'launched' } & T3LaunchedThread)
  | ({ state: 'not_queued'; message: string } & T3LaunchedThread)
  | { state: 'changed'; thread?: T3LaunchedThread }
  | ({ state: 'unconfirmed' } & T3LaunchedThread)
  | ({ state: 'untold' } & T3LaunchedThread);

/** The most code points a thread's first message may hold, when the operator writes it: a brief piece's, or a guidance change's. */
export const T3_MESSAGE_LIMIT = 8000;

/**
 * A daily brief piece's start: the brief, the
 * piece's position in it (1 to 4), the text the operator started, and a
 * launch choice. Nothing names a task: nothing is filed.
 */
export type T3PieceLaunchInput = Omit<T3LaunchInput, 'notifyOnly' | 'pickupVersion' | 'task'> & {
  brief: string;
  piece: number;
  message: string;
};

/** A choice field step 2 may name: every launch field but the task. */
export type T3ChoiceField = Exclude<T3LaunchField, 'task'>;

/** The input field an `invalid` piece start names. */
export type T3PieceLaunchField = T3ChoiceField | 'brief' | 'message' | 'piece';

/**
 * What a piece's start answers. Only `unreachable` is retried with the same
 * attempt; a `refused` start goes again as a new one.
 */
export type T3PieceLaunchResult =
  | T3Unavailable
  | { state: 'invalid'; field: T3PieceLaunchField }
  | { state: 'refused' }
  | ({ state: 'launched' } & T3LaunchedThread);

/**
 * A guidance change sent to an agent: the change, the text the operator sent,
 * and a launch choice. Nothing on the board records it.
 */
export type T3ChangeLaunchInput = Omit<T3LaunchInput, 'notifyOnly' | 'pickupVersion' | 'task'> & {
  change: string;
  message: string;
};

/** The input field an `invalid` send names; `change` is one that has closed. */
export type T3ChangeLaunchField = T3ChoiceField | 'change' | 'message';

/** What sending a change answers, on the terms of {@link T3PieceLaunchResult}. */
export type T3ChangeLaunchResult =
  | T3Unavailable
  | { state: 'invalid'; field: T3ChangeLaunchField }
  | { state: 'refused' }
  | ({ state: 'launched' } & T3LaunchedThread);

/** The Open in T3 origin: `MIMIR_T3_URL` when the feature is configured, else null. */
export type T3Origin = { origin: string | null };

/**
 * The operator actions that wake a delivery's T3 thread,
 * named for the console function that wakes. Most share the name of the one
 * Engine method they call; `answerDecisions` has no single Engine method (it
 * writes several answers, then wakes once). A `confirm` wakes only a stopped
 * delivery (MMR-756 refinement).
 */
export const T3_WAKE_ACTIONS = [
  'answerDecisions',
  'confirm',
  'deliveryAbandon',
  'deliveryPark',
  'deliveryReturn',
  'deliveryUnblock',
  'deliveryUnpark',
  'deliveryUpdate',
  'overturn',
] as const;
export type T3WakeAction = (typeof T3_WAKE_ACTIONS)[number];

/**
 * The input that resends a delivery's wake. `decision` is a
 * decision id for an overturn or a confirm and null for every other action; `since` is
 * the cursor the message used, ISO 8601 with milliseconds.
 */
export type T3DeliveryWakeInput = {
  delivery: string;
  action: T3WakeAction;
  decision: string | null;
  attempt: string;
  since: string;
};

/** The input that resends the wake of a task whose block the operator cleared. */
export type T3TaskWakeInput = { action: 'unblock'; attempt: string; task: string };

/** What `wakeT3` takes: the input that resends one wake. */
export type T3WakeInput = T3DeliveryWakeInput | T3TaskWakeInput;

/** The input an `invalid` wake names. */
export type T3WakeField = 'action' | 'attempt' | 'decision' | 'delivery' | 'since' | 'task';

/**
 * Why a wake was skipped: no feature, no delivery to read, a Send that
 * overturned nothing, a confirm of a delivery that is not stopped, or a
 * delivery or task with no T3 thread to tell.
 */
export type T3WakeSkip =
  | 'no_delivery'
  | 'no_overturn'
  | 'no_thread'
  | 'not_stopped'
  | 'unconfigured';

/** The T3 thread a record's handles name, as Open in T3 builds its link. */
export type T3WakeThread = { host: string; session: string };

/**
 * What a wake answers. Only `unreachable` and `failed`
 * carry the input that resends it; `refused` carries the thread to open.
 */
export type T3WakeState =
  | { state: 'sent' }
  | { state: 'skipped'; reason: T3WakeSkip }
  | ({ state: 'misconfigured' } & T3Misconfiguration)
  | { state: 'disconnected'; reason: T3Disconnection }
  | { state: 'unreachable'; retry: T3WakeInput }
  | { state: 'refused'; thread: T3WakeThread }
  | { state: 'failed'; retry: T3WakeInput }
  | { state: 'invalid'; field: T3WakeField };

/** A waking console function's answer: the Engine method's output and the wake. */
export type T3Woken<Record> = { record: Record; wake: T3WakeState };
