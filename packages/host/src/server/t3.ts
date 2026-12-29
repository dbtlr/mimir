import { createHash } from 'node:crypto';

import type { Engine } from '@mimir/contract';
import { isDeliveryMember, openSecret, sealSecret, tryNormalizeRemote } from '@mimir/core';
import type { HostSecretStore, SecretKey } from '@mimir/core';
import { codePointLength, hasHiddenCharacters, isBlankText } from '@mimir/helpers';
import { z } from 'zod';

import { isEngineRefusal, refusedByHost } from '../api/errors';
import { blockedThread } from '../lib/blocked-thread';
import { logEvent } from './log-event';
import { isLoopbackHostname } from './origin-settings';
import { openMcpSession, T3RequestError } from './t3-http';
import type { McpSession, T3Fetch, T3Http } from './t3-http';
import type {
  T3ChangeLaunchRequest,
  T3LaunchChoiceRequest,
  T3LaunchRequest,
  T3PieceLaunchRequest,
} from './t3-input';
import {
  choiceKey,
  createAttemptRegistry,
  createTaskLocks,
  invalidField,
  pickupMessage,
  queuedMessage,
  workMessage,
} from './t3-launch';
import type { ThreadOpening } from './t3-launch';
import {
  authorizationUrl,
  createPendingAuthorizations,
  discoverAuthServer,
  exchangeCode,
  mcpResource,
  randomToken,
  registerClient,
  T3_OPERATE_SCOPE,
} from './t3-oauth';
import type { T3Settings } from './t3-settings';
import { T3_MESSAGE_LIMIT, T3_RUNTIME_MODES } from './t3-states';
import type {
  T3CallbackReason,
  T3Catalog,
  T3ChoiceField,
  T3ConnectResult,
  T3LaunchedThread,
  T3LaunchResult,
  T3Origin,
  T3ChangeLaunchResult,
  T3PieceLaunchResult,
  T3Provider,
  T3RuntimeMode,
  T3Status,
  T3System,
  T3Unavailable,
  T3TaskWakeInput,
  T3WakeAction,
  T3WakeInput,
  T3WakeState,
  T3WakeThread,
  T3Woken,
} from './t3-states';
import { parseWakeInput, sinceBefore, wakeMessage } from './t3-wake';

/*
 * The T3 Code adapter: Connect, its callback, the Connections page's
 * status, one project's launch catalog, a task's launch, and the Open in T3
 * origin. It reaches work state only through the Engine and its credential
 * only through the host-secret store, and it re-reads T3 on every call
 * instead of mirroring it. Every T3 failure becomes
 * a tagged state here, before the fault boundary.
 */

/** The host secret holding the sealed access token, its expiry, and its issuer. */
export const T3_SECRET_NAME = 't3.oauth';

/** The path T3 returns the browser to. */
export const T3_CALLBACK_PATH = '/auth/t3/callback';

const DEFAULT_TIMEOUT_MS = 10_000;
/** The launch call's timeout: creating a worktree can be slow. */
export const T3_LAUNCH_TIMEOUT_MS = 60_000;
const PROJECT_PAGE_LIMIT = 100;
/** A bound on `t3_project_list` pages, so a cursor that never ends cannot loop forever. */
const MAX_PROJECT_PAGES = 100;

export type T3AdapterOptions = {
  settings: T3Settings;
  secrets: HostSecretStore;
  /**
   * The Engine reads the catalog, launch, the starts with the operator's own
   * message, and wake use, and the write a launch ends with: the queue, or
   * the reservation when the project's workflow is on.
   */
  engine: Pick<
    Engine,
    'getBrief' | 'getGuidanceChange' | 'getNode' | 'getDelivery' | 'getDecision' | 'queue'
  > & { console: Pick<Engine['console'], 'pickup' | 'reservePickup'> };
  /** The host build, sent as the MCP client version. */
  version: string;
  fetch?: T3Fetch;
  log?: (line: string) => void;
  clock?: () => number;
  timeoutMs?: number;
  /** The launch call's timeout; {@link T3_LAUNCH_TIMEOUT_MS} unless set. */
  launchTimeoutMs?: number;
};

/**
 * What the decisions walkthrough's wake takes:
 * the Send's attempt, the delivery it names (null for a project's decisions
 * with no delivery), the since read before the first answer's read, and
 * whether any answer's outcome is `overturned` and whether any is `confirmed`
 * (MMR-756 refinement).
 */
export type T3AnswersWake = {
  attempt: string;
  delivery: string | null;
  since: string;
  overturned: boolean;
  confirmed: boolean;
};

const sealedSchema = z.strictObject({
  accessToken: z.string().min(1),
  expiresAt: z.iso.datetime(),
  issuer: z.string(),
});

const environmentSchema = z.looseObject({
  environmentId: z.string().min(1),
  label: z.string(),
  preferences: z.looseObject({ defaultThreadEnvMode: z.string().nullish() }).nullish(),
});

const linksSchema = z.looseObject({
  links: z.array(
    z.looseObject({ environmentId: z.string().min(1), label: z.string(), status: z.string() }),
  ),
});

const projectPageSchema = z.looseObject({
  nextCursor: z.number().int().nonnegative().nullish(),
  projects: z.array(
    z.looseObject({
      defaultModelSelection: z.looseObject({ instanceId: z.string(), model: z.string() }).nullish(),
      id: z.string(),
      repositoryIdentity: z
        .looseObject({
          locator: z.looseObject({ remoteUrl: z.string().nullish() }).nullish(),
        })
        .nullish(),
      title: z.string(),
    }),
  ),
});

const optionValue = z.union([z.string(), z.number(), z.boolean()]);

const capabilitiesSchema = z.looseObject({
  providers: z.array(
    z.looseObject({
      constraints: z.array(z.unknown()).nullish(),
      displayName: z.string(),
      models: z.array(
        z.looseObject({
          id: z.string(),
          label: z.string().nullish(),
          options: z
            .array(
              z.looseObject({
                default: optionValue.nullish(),
                id: z.string(),
                values: z.array(optionValue).nullish(),
              }),
            )
            .nullish(),
        }),
      ),
      providerInstanceId: z.string(),
      runtimeModes: z.array(z.string()).nullish(),
    }),
  ),
  runtimeMode: z.enum(T3_RUNTIME_MODES),
});

/** Check a tool's reply against its schema; a reply that fails reads as unreachable. */
function parseReply<T>(schema: z.ZodType<T>, payload: unknown, tool: string): T {
  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    throw new T3RequestError('unreachable', `/mcp ${tool}`);
  }
  return parsed.data;
}

/** The runtime modes a provider may launch with: its own (or all four), no broader than the ceiling. */
function launchModes(listed: string[] | null | undefined, ceiling: T3RuntimeMode): T3RuntimeMode[] {
  const limit = T3_RUNTIME_MODES.indexOf(ceiling);
  const offered = new Set(listed ?? T3_RUNTIME_MODES);
  return T3_RUNTIME_MODES.filter((mode, rank) => rank <= limit && offered.has(mode));
}

function enabledProviders(capabilities: z.output<typeof capabilitiesSchema>): T3Provider[] {
  return capabilities.providers
    .filter((provider) => (provider.constraints ?? []).length === 0)
    .map((provider) => ({
      displayName: provider.displayName,
      models: provider.models.map((model) => ({
        id: model.id,
        label: model.label ?? null,
        options: (model.options ?? []).map((option) => ({
          default: option.default ?? null,
          id: option.id,
          values: option.values ?? [],
        })),
      })),
      providerInstanceId: provider.providerInstanceId,
      runtimeModes: launchModes(provider.runtimeModes, capabilities.runtimeMode),
    }));
}

/** A disconnected or unreachable state for a T3 failure; anything else is a fault and rethrows. */
function failureState(error: unknown): T3Unavailable {
  if (error instanceof T3RequestError) {
    return error.kind === 'rejected'
      ? { reason: 'rejected', state: 'disconnected' }
      : { state: 'unreachable' };
  }
  throw error;
}

/** A shared unavailable state as the wake answers it: only `unreachable` carries the retry. */
function wakeStateOf(unavailable: T3Unavailable, retry: T3WakeInput): T3WakeState {
  if (unavailable.state === 'unconfigured') {
    return { reason: 'unconfigured', state: 'skipped' };
  }
  return unavailable.state === 'unreachable' ? { retry, state: 'unreachable' } : unavailable;
}

/** Every page of one system's projects that match `remote`. */
async function matchingProjects(mcp: McpSession, environmentId: string, remote: string) {
  const matches: z.output<typeof projectPageSchema>['projects'] = [];
  let cursor: number | undefined;
  for (let page = 0; page < MAX_PROJECT_PAGES; page += 1) {
    const reply = parseReply(
      projectPageSchema,
      await mcp.call('t3_project_list', {
        environmentId,
        limit: PROJECT_PAGE_LIMIT,
        ...(cursor === undefined ? {} : { cursor }),
      }),
      't3_project_list',
    );
    matches.push(
      ...reply.projects.filter((project) => {
        const remoteUrl = project.repositoryIdentity?.locator?.remoteUrl;
        return typeof remoteUrl === 'string' && tryNormalizeRemote(remoteUrl) === remote;
      }),
    );
    if (reply.nextCursor === null || reply.nextCursor === undefined) {
      return matches;
    }
    cursor = reply.nextCursor;
  }
  throw new T3RequestError('unreachable', '/mcp t3_project_list');
}

/**
 * One system's catalog entry, or undefined when it has no matching project.
 * A failed read marks only this system unreachable; a `401` rethrows, since
 * it rejects the token everywhere.
 */
async function readSystem(
  mcp: McpSession,
  system: { environmentId: string; label: string },
  configured: boolean,
  remote: string,
  defaultThreadEnvMode: () => Promise<string | null>,
): Promise<T3System | undefined> {
  try {
    const [projects, capabilities, envMode] = await Promise.all([
      matchingProjects(mcp, system.environmentId, remote),
      mcp
        .call('orchestrator_capabilities', { environmentId: system.environmentId })
        .then((reply) => parseReply(capabilitiesSchema, reply, 'orchestrator_capabilities')),
      defaultThreadEnvMode(),
    ]);
    if (projects.length === 0) {
      return undefined;
    }
    return {
      configured,
      defaultThreadEnvMode: envMode,
      environmentId: system.environmentId,
      label: system.label,
      projects: projects.map((project) => ({
        defaultModelSelection:
          project.defaultModelSelection === null || project.defaultModelSelection === undefined
            ? null
            : {
                instanceId: project.defaultModelSelection.instanceId,
                model: project.defaultModelSelection.model,
              },
        id: project.id,
        title: project.title,
      })),
      providers: enabledProviders(capabilities),
      status: 'reachable',
    };
  } catch (error) {
    if (error instanceof T3RequestError && error.kind !== 'rejected') {
      return {
        configured,
        environmentId: system.environmentId,
        label: system.label,
        status: 'unreachable',
      };
    }
    throw error;
  }
}

/**
 * The linked peers, each once by `environmentId` and never the configured
 * server itself. With linked environments off the tool is absent, which reads
 * as none; any other failure is a failed read of the configured server.
 */
async function readPeers(mcp: McpSession, configuredId: string) {
  let links: z.output<typeof linksSchema>['links'];
  try {
    links = parseReply(
      linksSchema,
      await mcp.call('t3_environment_links', {}),
      't3_environment_links',
    ).links;
  } catch (error) {
    if (error instanceof T3RequestError && error.kind === 'unknown_tool') {
      return [];
    }
    throw error;
  }
  const seen = new Set([configuredId]);
  return links.filter((link) => {
    if (seen.has(link.environmentId)) {
      return false;
    }
    seen.add(link.environmentId);
    return true;
  });
}

type Environment = z.output<typeof environmentSchema>;
type Peer = z.output<typeof linksSchema>['links'][number];

/** The configured server's catalog entry: its preferences came with its environment read. */
const readConfigured = (mcp: McpSession, configured: Environment, remote: string) =>
  readSystem(
    mcp,
    configured,
    true,
    remote,
    async () => configured.preferences?.defaultThreadEnvMode ?? null,
  );

/** A peer's catalog entry: read when T3 reports it reachable, else listed unreachable unread. */
const readPeer = async (
  mcp: McpSession,
  peer: Peer,
  remote: string,
): Promise<T3System | undefined> =>
  peer.status === 'reachable'
    ? readSystem(
        mcp,
        peer,
        false,
        remote,
        async () =>
          (await readEnvironment(mcp, peer.environmentId)).preferences?.defaultThreadEnvMode ??
          null,
      )
    : {
        configured: false,
        environmentId: peer.environmentId,
        label: peer.label,
        status: 'unreachable',
      };

const launchSchema = z.looseObject({ threadId: z.string().min(1) });

/** What starting a thread answers short of a thread, whatever it starts for. */
type ThreadRefusal =
  | T3Unavailable
  | { state: 'invalid'; field: T3ChoiceField }
  | { state: 'refused' };

/** What a start with the operator's own message is for: the thread's title, and the project whose repository it works in. */
type MessageSubject = { title: string; project: string };

/** The `t3_thread_launch` arguments for a checked choice and the thread's opening. */
function launchArguments(input: T3LaunchChoiceRequest, opening: ThreadOpening) {
  const { branch, type } = input.workspace;
  return {
    clientRequestId: opening.clientRequestId,
    environmentId: input.environmentId,
    interactionMode: input.interactionMode,
    message: opening.message,
    modelSelection: {
      instanceId: input.model.instanceId,
      model: input.model.model,
      options: input.model.options.map((option) => ({ id: option.id, value: option.value })),
    },
    projectId: input.projectId,
    runtimeMode: input.runtimeMode,
    title: opening.title,
    workspaceStrategy:
      type === 'root' ? { type } : { type, ...(branch === undefined ? {} : { branch }) },
  };
}

/**
 * Step 2: read the chosen system as the catalog reads one, and check the
 * choice against it. Answers the system's label when every field passes.
 */
async function checkChoice(
  mcp: McpSession,
  input: T3LaunchChoiceRequest,
  remote: string | null | undefined,
): Promise<{ label: string } | ThreadRefusal> {
  const configured = await readEnvironment(mcp);
  let system: T3System | undefined;
  let label: string;
  if (input.environmentId === configured.environmentId) {
    label = configured.label;
    system =
      remote === null || remote === undefined
        ? undefined
        : await readConfigured(mcp, configured, remote);
  } else {
    const peer = (await readPeers(mcp, configured.environmentId)).find(
      (listed) => listed.environmentId === input.environmentId,
    );
    if (peer === undefined) {
      return { field: 'environmentId', state: 'invalid' };
    }
    label = peer.label;
    if (peer.status !== 'reachable') {
      return { state: 'unreachable' };
    }
    system =
      remote === null || remote === undefined ? undefined : await readPeer(mcp, peer, remote);
  }
  if (system?.status === 'unreachable') {
    return { state: 'unreachable' };
  }
  const field = invalidField(input, system);
  return field === undefined ? { label } : { field, state: 'invalid' };
}

/** Lifecycles a task's main session stays its own in: anything not terminal. */
const OPEN_LIFECYCLES: ReadonlySet<string> = new Set([
  'todo',
  'queued',
  'in_progress',
  'under_review',
  'staged',
]);

async function readEnvironment(mcp: McpSession, environmentId?: string) {
  return parseReply(
    environmentSchema,
    await mcp.call('t3_environment_read', environmentId === undefined ? {} : { environmentId }),
    't3_environment_read',
  );
}

/**
 * The console origin T3 returns the browser to: `MIMIR_URL`, or a loopback
 * request origin when it is unset (T3 accepts HTTPS or loopback redirects only).
 */
function consoleOrigin(consoleUrl: string | undefined, requestOrigin: string): string | undefined {
  if (consoleUrl !== undefined) {
    return consoleUrl;
  }
  const url = URL.parse(requestOrigin);
  return url !== null && isLoopbackHostname(url.hostname) ? url.origin : undefined;
}

const MIMIR_URL_UNSET: T3Unavailable = {
  problem: 'unset',
  setting: 'MIMIR_URL',
  state: 'misconfigured',
};

/** Match a committed reservation after a restart without recording the model options themselves. */
const requestKey = (input: T3LaunchRequest) =>
  createHash('sha256')
    .update(JSON.stringify([input.task, input.attempt, choiceKey(input), input.pickupVersion]))
    .digest('hex');

/** Build the T3 adapter over its settings, the host-secret store, and an Engine read. */
export function createT3Adapter(options: T3AdapterOptions) {
  const { settings, secrets, engine, version } = options;
  const http: T3Http = {
    clock: options.clock ?? Date.now,
    fetch: options.fetch ?? ((input, init) => globalThis.fetch(input, init)),
    log: options.log ?? ((line) => console.error(line)),
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  };
  const pending = createPendingAuthorizations(http.clock);
  const attempts = createAttemptRegistry(http.clock);
  const oneLaunchPerTask = createTaskLocks();
  const launchTimeoutMs = options.launchTimeoutMs ?? T3_LAUNCH_TIMEOUT_MS;

  type Ready = { t3: string; key: SecretKey; consoleUrl: string | undefined };

  /** The settings when the feature is usable, or the state that says why not. */
  const ready = (): Ready | T3Unavailable => {
    if (!settings.enabled) {
      return { state: 'unconfigured' };
    }
    const [problem] = settings.problems;
    if (problem !== undefined || settings.url === undefined || settings.key === undefined) {
      return {
        state: 'misconfigured',
        ...(problem ?? { problem: 'malformed', setting: 'MIMIR_T3_URL' }),
      };
    }
    return { consoleUrl: settings.consoleUrl, key: settings.key, t3: settings.url };
  };

  type Connection = { token: string; expiresAt: string };

  /** The sealed token, or why there is none to send. A row that fails to open reads as absent. */
  const readConnection = async (setup: Ready): Promise<Connection | T3Unavailable> => {
    const sealed = await secrets.read(T3_SECRET_NAME);
    if (sealed === undefined) {
      return { reason: 'none', state: 'disconnected' };
    }
    const opened = openSecret(setup.key, T3_SECRET_NAME, sealed);
    if (opened === undefined) {
      logEvent(http, 'host_secret_unopenable', {
        cause: 'the row failed authentication: the key changed or the row was altered',
        name: T3_SECRET_NAME,
      });
      return { reason: 'none', state: 'disconnected' };
    }
    let saved: z.output<typeof sealedSchema>;
    try {
      saved = sealedSchema.parse(JSON.parse(opened));
    } catch {
      logEvent(http, 'host_secret_unreadable', { name: T3_SECRET_NAME });
      return { reason: 'none', state: 'disconnected' };
    }
    // A token issued by another server is never sent to this one.
    if (saved.issuer !== setup.t3) {
      return { reason: 'rejected', state: 'disconnected' };
    }
    if (Date.parse(saved.expiresAt) <= http.clock()) {
      return { reason: 'expired', state: 'disconnected' };
    }
    return { expiresAt: saved.expiresAt, token: saved.accessToken };
  };

  const session = (setup: Ready, connection: Connection) =>
    openMcpSession(http, new URL(mcpResource(setup.t3)), connection.token, version);

  const redirectTo = (reason: T3CallbackReason) => {
    logEvent(http, 't3_connect_callback', { outcome: reason });
    return new Response(null, {
      headers: {
        'cache-control': 'no-store',
        location: `/settings/connections?t3=${reason}`,
        'referrer-policy': 'no-referrer',
      },
      status: 303,
    });
  };

  /** The callback's outcome; `callback` below turns any throw into `failed`. */
  const settleCallback = async (request: Request): Promise<Response> => {
    const setup = ready();
    if ('state' in setup) {
      return redirectTo('misconfigured');
    }
    const query = new URL(request.url).searchParams;
    const entry = pending.take(query.get('state') ?? '');
    if (entry === undefined) {
      return redirectTo('stale');
    }
    if (query.get('iss') !== setup.t3) {
      return redirectTo('issuer');
    }
    const error = query.get('error');
    if (error !== null) {
      return redirectTo(error === 'access_denied' ? 'denied' : 'failed');
    }
    const code = query.get('code');
    if (code === null || code === '') {
      return redirectTo('failed');
    }
    let grant;
    try {
      grant = await exchangeCode(http, setup.t3, entry, code);
    } catch (failure) {
      if (failure instanceof T3RequestError) {
        return redirectTo('failed');
      }
      throw failure;
    }
    // A grant that cannot launch is discarded, not kept for reads.
    if (!grant.scopes.includes(T3_OPERATE_SCOPE)) {
      return redirectTo('read_only');
    }
    // An expiry the row could not be read back with fails here, before any write.
    const expiry = new Date(grant.expiresAt);
    const saved = sealedSchema.safeParse({
      accessToken: grant.accessToken,
      expiresAt: Number.isNaN(expiry.getTime()) ? '' : expiry.toISOString(),
      issuer: setup.t3,
    });
    if (!saved.success) {
      return redirectTo('failed');
    }
    const sealed = sealSecret(setup.key, T3_SECRET_NAME, JSON.stringify(saved.data));
    try {
      await secrets.write(T3_SECRET_NAME, sealed);
    } catch {
      logEvent(http, 'host_secret_write_fault', { name: T3_SECRET_NAME });
      return redirectTo('failed');
    }
    return redirectTo('connected');
  };

  type Task = Awaited<ReturnType<typeof engine.getNode>>;

  /** Whether the thread is the open task's main session. */
  const isHeldBy = (task: Task, thread: T3LaunchedThread): boolean =>
    task.type === 'task' &&
    task.lifecycle !== undefined &&
    OPEN_LIFECYCLES.has(task.lifecycle) &&
    task.session === thread.threadId;

  /** Whether the thread's reservation landed. Its handles on a `todo` task are not one. */
  const isReservedFor = (task: Task, thread: T3LaunchedThread): boolean =>
    task.lifecycle !== 'todo' &&
    task.harness === 't3' &&
    task.host === thread.environmentId &&
    isHeldBy(task, thread);

  /** Whether another session has the task: queued, started, or assigned before either. */
  const isClaimed = (task: Task, thread: T3LaunchedThread | undefined): boolean =>
    task.lifecycle === 'queued' ||
    task.lifecycle === 'in_progress' ||
    (task.lifecycle === 'todo' &&
      typeof task.session === 'string' &&
      task.session !== thread?.threadId);

  /** The `taken` answer, naming the session that has the task. */
  const takenBy = (task: Task) =>
    ({
      harness: task.harness ?? null,
      host: task.host ?? null,
      session: task.session ?? null,
      state: 'taken',
    }) as const;

  /**
   * Step 1: whether this attempt already launched (its thread is the task's
   * main session), or the task may be queued; otherwise `taken` or `not_ready`.
   */
  const checkTask = async (input: T3LaunchRequest, task: Task): Promise<'go' | T3LaunchResult> => {
    // A member is reserved for its delivery, so launch cannot queue it.
    if (task.delivery && isDeliveryMember(task, await engine.getDelivery({ id: task.delivery }))) {
      return { state: 'not_ready' };
    }
    const thread = attempts.thread(input.attempt);
    if (thread !== undefined && isHeldBy(task, thread)) {
      return { state: 'launched', ...thread };
    }
    if (task.type === 'task' && task.lifecycle === 'todo' && task.hold === 'none') {
      return 'go';
    }
    if (task.type === 'task' && task.lifecycle === 'queued') {
      return takenBy(task);
    }
    return { state: 'not_ready' };
  };

  /**
   * Step 3: create the thread, or find the one this attempt already made. A T3
   * build without the launch tool fails on every try, so it reads `refused`.
   */
  const launchThread = async (
    mcp: McpSession,
    input: T3LaunchChoiceRequest,
    opening: ThreadOpening,
  ): Promise<string> => {
    try {
      return parseReply(
        launchSchema,
        await mcp.call('t3_thread_launch', launchArguments(input, opening), launchTimeoutMs),
        't3_thread_launch',
      ).threadId;
    } catch (error) {
      if (error instanceof T3RequestError && error.kind === 'unknown_tool') {
        throw new T3RequestError('refused', '/mcp t3_thread_launch');
      }
      throw error;
    }
  };

  /**
   * Step 4: queue the task for the thread. A task whose main session is
   * already the thread (an earlier try queued it, or the agent started it
   * first) is launched; another Engine refusal is `not_queued`.
   */
  const queueTask = async (
    input: T3LaunchRequest,
    thread: T3LaunchedThread,
  ): Promise<T3LaunchResult> => {
    const { branch } = input.workspace;
    try {
      await engine.queue({
        harness: 't3',
        host: thread.environmentId,
        id: input.task,
        session: thread.threadId,
        ...(branch === undefined ? {} : { branch }),
      });
      return { state: 'launched', ...thread };
    } catch (error) {
      if (!isEngineRefusal(error)) {
        throw error;
      }
      const task = await rereadTask(input.task);
      const holds =
        task?.session === thread.threadId &&
        (task.lifecycle === 'queued' || task.lifecycle === 'in_progress');
      return holds
        ? { state: 'launched', ...thread }
        : { message: error.message, state: 'not_queued', ...thread };
    }
  };

  /** The task as the board has it now, or undefined when the Engine refuses the read. */
  const rereadTask = async (id: string): Promise<Task | undefined> => {
    try {
      return await engine.getNode({ id });
    } catch (error) {
      if (isEngineRefusal(error)) {
        return undefined;
      }
      throw error;
    }
  };

  /** Send a thread one message under its own request id; throws a {@link T3RequestError}. */
  const sendMessage = async (
    setup: Ready,
    connection: Connection,
    thread: T3WakeThread,
    sent: { clientRequestId: string; message: string },
  ): Promise<void> => {
    const mcp = await session(setup, connection);
    // A reply that cannot be read throws `unreachable` before this returns.
    await mcp.call('t3_thread_send', {
      clientRequestId: sent.clientRequestId,
      environmentId: thread.host,
      message: sent.message,
      mode: 'auto',
      threadId: thread.session,
    });
  };

  /**
   * End a pickup whose task is the thread's: tell the thread once that it is,
   * unless its agent has already moved the task on. The reservation stands
   * whatever becomes of the message, so nothing here throws.
   */
  const tellQueued = async (
    setup: Ready,
    connection: Connection,
    input: T3LaunchRequest,
    thread: T3LaunchedThread,
    lifecycle: string | undefined,
  ): Promise<T3LaunchResult> => {
    if (lifecycle !== 'queued' || attempts.told(input.attempt)) {
      return { state: 'launched', ...thread };
    }
    try {
      await sendMessage(
        setup,
        connection,
        { host: thread.environmentId, session: thread.threadId },
        {
          clientRequestId: `mimir:queued:${input.task}:${input.attempt}`,
          message: queuedMessage(input.task),
        },
      );
    } catch {
      // The error's text may hold T3's words.
      logEvent(http, 't3_queued_message_fault', { task: input.task });
      return { state: 'untold', ...thread };
    }
    attempts.markTold(input.attempt);
    return { state: 'launched', ...thread };
  };

  /** Whether the pickup is still the one the operator was shown; both are absent with the workflow off. */
  const isAsShown = async (input: T3LaunchRequest): Promise<boolean> =>
    (await engine.console.pickup({ id: input.task }))?.version === input.pickupVersion;

  /** What a failed reservation left on the board, and so what the launch answers. */
  const settleReservation = async (
    setup: Ready,
    connection: Connection,
    input: T3LaunchRequest & { pickupVersion: string },
    thread: T3LaunchedThread,
    failure: unknown,
  ): Promise<T3LaunchResult> => {
    // Anything but the host's own refusal leaves it unknown whether the write landed.
    const refused = refusedByHost(failure);
    if (!refused) {
      logEvent(http, 't3_reserve_fault', { task: input.task });
    }
    try {
      const task = await rereadTask(input.task);
      if (task !== undefined && isReservedFor(task, thread)) {
        return await tellQueued(setup, connection, input, thread, task.lifecycle);
      }
      if (task !== undefined && isClaimed(task, thread)) {
        return { ...takenBy(task), thread };
      }
      if (refused && !(await isAsShown(input))) {
        return { state: 'changed', thread };
      }
    } catch {
      logEvent(http, 't3_reserve_reread_fault', { task: input.task });
    }
    return refused
      ? { message: failure.message, state: 'not_queued', ...thread }
      : { state: 'unconfirmed', ...thread };
  };

  /**
   * Step 4 with the workflow on: reserve the task for the thread at the
   * version the operator was shown, which gives any new permission in the same
   * write, then tell the thread. A failed write is settled by reading the
   * board, never by repeating it.
   */
  const reserveTask = async (
    setup: Ready,
    connection: Connection,
    input: T3LaunchRequest & { pickupVersion: string },
    thread: T3LaunchedThread,
  ): Promise<T3LaunchResult> => {
    const { branch } = input.workspace;
    try {
      await engine.console.reservePickup({
        environmentId: thread.environmentId,
        id: input.task,
        receipt: { label: thread.label, requestKey: requestKey(input) },
        threadId: thread.threadId,
        version: input.pickupVersion,
        ...(branch === undefined ? {} : { branch }),
      });
    } catch (error) {
      return settleReservation(setup, connection, input, thread, error);
    }
    return tellQueued(setup, connection, input, thread, 'queued');
  };

  /** Steps 1 to 4, run while this task's launch holds the task. */
  const launchTask = async (
    setup: Ready,
    connection: Connection,
    input: T3LaunchRequest,
  ): Promise<T3LaunchResult> => {
    const choice = choiceKey(input);
    if (attempts.conflicts(input.attempt, input.task, choice)) {
      return { field: 'attempt', state: 'invalid' };
    }
    const task = await engine.getNode({ facets: ['home'], id: input.task });
    const { pickupVersion } = input;
    const known = attempts.thread(input.attempt);
    // A receipt survives both a restart and an explicit unqueue. Once this
    // attempt reserved the task, it can only notify the original owner.
    const saved =
      pickupVersion === undefined
        ? undefined
        : await engine.console.pickup({ id: input.task, requestKey: requestKey(input) });
    if (saved?.reservation) {
      const thread = { ...saved.reservation, environmentId: input.environmentId };
      if (isReservedFor(task, thread)) {
        return tellQueued(setup, connection, input, thread, task.lifecycle);
      }
      if (task.lifecycle === 'todo') {
        return { released: true, state: 'not_ready' };
      }
    }
    if (input.notifyOnly) {
      return { released: true, state: 'not_ready' };
    }
    if (pickupVersion === undefined || known === undefined) {
      const step1 = await checkTask(input, task);
      if (step1 !== 'go') {
        return step1;
      }
    } else if (isReservedFor(task, known)) {
      // An earlier try reserved the task, maybe without telling its thread.
      return tellQueued(setup, connection, input, known, task.lifecycle);
    }
    if (pickupVersion !== undefined && isClaimed(task, known)) {
      return { ...takenBy(task), ...(known === undefined ? {} : { thread: known }) };
    }
    // With the thread known, a hold or a delivery is the reservation's to refuse, by name.
    // Read after the task, so an edit between the two reads as changed.
    const pickup = saved === undefined ? await engine.console.pickup({ id: input.task }) : saved;
    if (pickup?.version !== pickupVersion) {
      return { state: 'changed', ...(known === undefined ? {} : { thread: known }) };
    }
    if (pickupVersion !== undefined && known !== undefined) {
      return reserveTask(setup, connection, { ...input, pickupVersion }, known);
    }
    const project = task.home?.projectKey;
    if (project === undefined) {
      throw new Error(`the Engine read ${input.task} without its project`);
    }
    const { remote } = await engine.getNode({ id: project });
    const thread = await startThread(setup, connection, {
      // Checking the destination can take several round trips. The click must
      // still name the displayed terms when we ask T3 to create the thread.
      beforeLaunch: async () =>
        (await isAsShown(input)) ? undefined : { state: 'changed' as const },
      choice,
      input,
      opening: (pickup === null ? undefined : attempts.opening(input.attempt)) ?? {
        clientRequestId: `mimir:${input.task}:${input.attempt}`,
        message:
          pickup === null
            ? workMessage(input.task, task.guidance)
            : pickupMessage(input.task, pickup.approved, task.guidance),
        title: `${input.task} ${task.title}`,
      },
      remote,
      target: input.task,
    });
    if ('state' in thread) {
      return thread;
    }
    return pickupVersion === undefined
      ? queueTask(input, thread)
      : reserveTask(setup, connection, { ...input, pickupVersion }, thread);
  };

  /**
   * Steps 2 and 3 of a launch, shared with a start that carries the operator's
   * message: check the choice against the system read fresh, remember the
   * attempt as sent to its target (a task, a brief's piece, or a guidance
   * change), and create the thread, or find the
   * one this attempt already made.
   */
  const startThread = async <Stop = never>(
    setup: Ready,
    connection: Connection,
    sent: {
      beforeLaunch?: () => Promise<Stop | undefined>;
      input: T3LaunchChoiceRequest & { attempt: string };
      target: string;
      choice: string;
      remote: string | null | undefined;
      opening: ThreadOpening;
    },
  ): Promise<T3LaunchedThread | ThreadRefusal | Stop> => {
    const { input, target, choice } = sent;
    let thread: T3LaunchedThread;
    try {
      const mcp = await session(setup, connection);
      const step2 = await checkChoice(mcp, input, sent.remote);
      if ('state' in step2) {
        return step2;
      }
      const stop = await sent.beforeLaunch?.();
      if (stop !== undefined) {
        return stop;
      }
      // Remembered as sent before the call: a lost reply is retried under the same request id.
      if (attempts.conflicts(input.attempt, target, choice)) {
        return { field: 'attempt', state: 'invalid' };
      }
      attempts.remember(input.attempt, target, choice, sent.opening);
      thread = {
        environmentId: input.environmentId,
        label: step2.label,
        threadId: await launchThread(mcp, input, sent.opening),
      };
    } catch (error) {
      if (error instanceof T3RequestError && error.kind === 'refused') {
        return { state: 'refused' };
      }
      return failureState(error);
    }
    attempts.settle(input.attempt, thread);
    return thread;
  };

  /**
   * A start with the operator's own message: check the text (not blank, no
   * hidden characters, within the limit), read what it is for, answer a known
   * attempt's thread, then steps 2 and 3 with that text as the first message.
   * The attempt is bound to the target, the choice, and the text, so a changed
   * text is a new attempt. `subject` reads the record, or answers the field
   * that has nothing to start. Nothing is written to the board.
   */
  const startMessage = async <Field extends 'change' | 'piece'>(
    setup: Ready,
    connection: Connection,
    input: T3LaunchChoiceRequest & { attempt: string; message: string },
    target: string,
    subject: () => Promise<MessageSubject | { missing: Field }>,
  ): Promise<
    | ThreadRefusal
    | { state: 'invalid'; field: Field | 'message' }
    | ({ state: 'launched' } & T3LaunchedThread)
  > => {
    const choice = JSON.stringify([choiceKey(input), input.message]);
    if (attempts.conflicts(input.attempt, target, choice)) {
      return { field: 'attempt', state: 'invalid' };
    }
    // Hidden characters reach the agent but not the operator's eyes in the field.
    if (
      isBlankText(input.message) ||
      hasHiddenCharacters(input.message) ||
      codePointLength(input.message) > T3_MESSAGE_LIMIT
    ) {
      return { field: 'message', state: 'invalid' };
    }
    const about = await subject();
    if ('missing' in about) {
      return { field: about.missing, state: 'invalid' };
    }
    const known = attempts.thread(input.attempt);
    if (known !== undefined) {
      return { state: 'launched', ...known };
    }
    const { remote } = await engine.getNode({ id: about.project });
    const thread = await startThread(setup, connection, {
      choice,
      input,
      opening: {
        clientRequestId: `mimir:${target}:${input.attempt}`,
        message: input.message,
        title: about.title,
      },
      remote,
      target,
    });
    return 'state' in thread ? thread : { state: 'launched', ...thread };
  };

  /** Run a start that needs T3 set up and connected, or answer which of the two is missing. */
  const whenConnected = async <T>(
    start: (setup: Ready, connection: Connection) => Promise<T>,
  ): Promise<T | T3Unavailable> => {
    const setup = ready();
    if ('state' in setup) {
      return setup;
    }
    const connection = await readConnection(setup);
    return 'state' in connection ? connection : start(setup, connection);
  };

  type Wake = {
    action: T3WakeAction;
    /** The delivery the write names; null for an overturn or confirm of a decision with none. */
    delivery: string | null;
    decision: string | null;
    attempt: string;
    since: string;
    /** Skip `not_stopped` unless the delivery is stopped: a confirm always, a Send of confirms by this flag. */
    requireStopped?: boolean;
  };

  /**
   * Send a wake to the thread its record names: `t3_thread_send` with the
   * fixed message, and the outcome as a state.
   */
  const sendWake = async (
    setup: Ready,
    connection: Connection,
    retry: T3WakeInput,
    thread: { host: string; session: string },
  ): Promise<T3WakeState> => {
    try {
      await sendMessage(setup, connection, thread, {
        clientRequestId: `mimir:wake:${retry.attempt}`,
        message: wakeMessage(retry),
      });
      return { state: 'sent' };
    } catch (error) {
      if (error instanceof T3RequestError) {
        if (error.kind === 'refused' || error.kind === 'unknown_tool') {
          return { state: 'refused', thread };
        }
        return wakeStateOf(failureState(error), retry);
      }
      throw error;
    }
  };

  /** The last checks of any wake, that T3 is set up and connected, then its send. */
  const wakeThread = async (retry: T3WakeInput, thread: T3WakeThread): Promise<T3WakeState> => {
    const setup = ready();
    if ('state' in setup) {
      return wakeStateOf(setup, retry);
    }
    const connection = await readConnection(setup);
    if ('state' in connection) {
      return wakeStateOf(connection, retry);
    }
    return sendWake(setup, connection, retry, thread);
  };

  /**
   * A delivery's wake: its ordered checks, then its send. The
   * first check that fails ends it; a skip never reads the host secret.
   */
  const runWake = async (wake: Wake & { delivery: string }): Promise<T3WakeState> => {
    const { requireStopped, ...retry } = wake;
    const delivery = await engine.getDelivery({ id: wake.delivery });
    const { harness, host, session: thread } = delivery;
    // Check 3 of a confirm's wake: only a stopped agent is waiting on it.
    if ((wake.action === 'confirm' || requireStopped === true) && delivery.hold !== 'stopped') {
      return { reason: 'not_stopped', state: 'skipped' };
    }
    if (harness !== 't3' || !host?.trim() || !thread?.trim()) {
      return { reason: 'no_thread', state: 'skipped' };
    }
    return wakeThread(retry, { host, session: thread });
  };

  /** A cleared block's wake, to the thread that waited on it. */
  const runTaskWake = async (retry: T3TaskWakeInput): Promise<T3WakeState> => {
    const thread = blockedThread(await engine.getNode({ facets: ['history'], id: retry.task }));
    return thread === null ? { reason: 'no_thread', state: 'skipped' } : wakeThread(retry, thread);
  };

  /**
   * Run one wake after its write: log its outcome with the record's id and
   * never the message, and answer every failure as a state, never a throw.
   */
  const settleWake = async (
    record: { delivery: string } | { task: string },
    retry: T3WakeInput,
    run: () => Promise<T3WakeState>,
  ): Promise<T3WakeState> => {
    try {
      const state = await run();
      if (state.state !== 'skipped') {
        logEvent(http, 't3_wake', { ...record, outcome: state.state });
      }
      return state;
    } catch {
      // Whatever failed, the write stands; the error's text may hold T3's words.
      logEvent(http, 't3_wake_fault', record);
      return { retry, state: 'failed' };
    }
  };

  /** Wake a cleared task's thread. */
  const wakeTask = async (retry: T3TaskWakeInput): Promise<T3WakeState> =>
    settings.enabled
      ? settleWake({ task: retry.task }, retry, () => runTaskWake(retry))
      : { reason: 'unconfigured', state: 'skipped' };

  /** Wake the delivery's thread after its write. */
  const wake = async (request: Wake): Promise<T3WakeState> => {
    if (!settings.enabled) {
      return { reason: 'unconfigured', state: 'skipped' };
    }
    const { delivery } = request;
    if (delivery === null) {
      return { reason: 'no_delivery', state: 'skipped' };
    }
    const { requireStopped: _checked, ...resend } = request;
    return settleWake({ delivery }, { ...resend, delivery }, () =>
      runWake({ ...request, delivery }),
    );
  };

  return {
    /**
     * `GET /auth/t3/callback`: consume the pending authorization `state`
     * names, check `iss`, exchange the code, and seal the grant as
     * `t3.oauth`. Every outcome redirects to `/settings/connections?t3=<reason>`; only
     * `connected` writes.
     */
    callback: async (request: Request): Promise<Response> => {
      try {
        return await settleCallback(request);
      } catch {
        // Whatever failed, the browser still gets its redirect; the error's text may hold input.
        logEvent(http, 't3_connect_fault');
        return redirectTo('failed');
      }
    },

    /** One Mimir project's launch catalog: the systems holding a project with its remote. */
    catalog: async (project: string): Promise<T3Catalog> => {
      const setup = ready();
      if ('state' in setup) {
        return setup;
      }
      const connection = await readConnection(setup);
      if ('state' in connection) {
        return connection;
      }
      const { remote } = await engine.getNode({ id: project });
      try {
        const mcp = await session(setup, connection);
        const configured = await readEnvironment(mcp);
        const connected = { expiresAt: connection.expiresAt, state: 'connected' } as const;
        if (remote === null || remote === undefined) {
          return { ...connected, noRemote: true, systems: [] };
        }
        const peers = await readPeers(mcp, configured.environmentId);
        const systems = await Promise.all([
          readConfigured(mcp, configured, remote),
          ...peers.map(async (peer) => readPeer(mcp, peer, remote)),
        ]);
        return {
          ...connected,
          noRemote: false,
          systems: systems.filter((system) => system !== undefined),
        };
      } catch (error) {
        return failureState(error);
      }
    },

    /**
     * Connect T3: discover and pin T3's authorization server, register a
     * client, hold the pending authorization, and answer the URL to send the
     * browser to. Every refusal comes before the browser is sent anywhere.
     */
    connect: async (requestOrigin: string): Promise<T3ConnectResult> => {
      const setup = ready();
      if ('state' in setup) {
        return setup;
      }
      const origin = consoleOrigin(setup.consoleUrl, requestOrigin);
      if (origin === undefined) {
        return MIMIR_URL_UNSET;
      }
      const redirectUri = `${origin}${T3_CALLBACK_PATH}`;
      try {
        const server = await discoverAuthServer(http, setup.t3);
        const clientId = await registerClient(http, server, redirectUri);
        const entry = {
          clientId,
          createdAt: http.clock(),
          redirectUri,
          state: randomToken(),
          tokenEndpoint: server.tokenEndpoint,
          verifier: randomToken(),
        };
        pending.add(entry);
        return { state: 'authorize', url: authorizationUrl(setup.t3, server, entry) };
      } catch (error) {
        // Any failed check or answer here, a 401 included, is T3's metadata failing.
        if (error instanceof T3RequestError) {
          return { state: 'unreachable' };
        }
        throw error;
      }
    },

    /**
     * Launch a task in a new T3 thread and queue it there:
     * check the task, then the choice against the system read fresh, then
     * create the thread under `mimir:<task>:<attempt>`, then queue. With the
     * project's workflow on, the version the operator was shown is checked
     * first and again as the task is reserved, and the thread is then told.
     * One launch per task runs at a time; each refusal comes before anything
     * after it.
     */
    launch: async (input: T3LaunchRequest): Promise<T3LaunchResult> =>
      whenConnected(async (setup, connection) =>
        oneLaunchPerTask(input.task, async () => launchTask(setup, connection, input)),
      ),

    /**
     * Send a guidance change to an agent in a new T3 thread: the operator's
     * text as the first message, under `mimir:<change>:<attempt>`, titled with
     * the change. A closed change has nothing left to check. Nothing is filed.
     */
    launchChange: async (input: T3ChangeLaunchRequest): Promise<T3ChangeLaunchResult> =>
      whenConnected(async (setup, connection) =>
        startMessage<'change'>(setup, connection, input, input.change, async () => {
          const change = await engine.getGuidanceChange({ id: input.change });
          return change.lifecycle === 'open'
            ? { project: change.project_key, title: `${change.id} ${change.title}` }
            : { missing: 'change' };
        }),
      ),

    /**
     * Start a daily brief piece's action in a new T3 thread: the operator's text as the first message, under
     * `mimir:<brief>:<piece>:<attempt>`, titled with the action statement. Nothing is queued or filed.
     */
    launchPiece: async (input: T3PieceLaunchRequest): Promise<T3PieceLaunchResult> =>
      whenConnected(async (setup, connection) =>
        startMessage<'piece'>(
          setup,
          connection,
          input,
          `${input.brief}:${String(input.piece)}`,
          async () => {
            const brief = await engine.getBrief({ id: input.brief });
            const title = brief.pieces[input.piece - 1]?.action_statement ?? null;
            return title === null ? { missing: 'piece' } : { project: brief.project_key, title };
          },
        ),
      ),

    /** The Open in T3 origin: `MIMIR_T3_URL` when configured; it reads no secret and calls nothing. */
    origin: (): T3Origin => ({
      origin: settings.enabled && settings.url !== undefined ? settings.url : null,
    }),

    /** The Connections page's read: the configured server's label and the token's expiry. */
    status: async (requestOrigin: string): Promise<T3Status> => {
      const setup = ready();
      if ('state' in setup) {
        return setup;
      }
      if (consoleOrigin(setup.consoleUrl, requestOrigin) === undefined) {
        return MIMIR_URL_UNSET;
      }
      const connection = await readConnection(setup);
      if ('state' in connection) {
        return connection;
      }
      try {
        const environment = await readEnvironment(await session(setup, connection));
        return { expiresAt: connection.expiresAt, label: environment.label, state: 'connected' };
      } catch (error) {
        return failureState(error);
      }
    },

    /**
     * Clear a task's block, then wake the thread that waited on it. The write
     * throws as it would alone; once it returns, nothing throws.
     */
    unblockAndWake: async <R extends { id: string }>(
      attempt: string,
      write: () => Promise<R>,
    ): Promise<T3Woken<R>> => {
      const record = await write();
      return { record, wake: await wakeTask({ action: 'unblock', attempt, task: record.id }) };
    },

    /**
     * The decisions walkthrough's one wake,
     * once the console function has written its answers: skipped
     * `unconfigured`, then `no_delivery`, then `no_overturn` when no answer
     * overturned or confirmed, then (for confirms alone) `not_stopped` unless
     * the delivery read now is stopped, then the wake's own checks. Every
     * failure is a state, never a throw.
     */
    wakeAfterAnswers: async (request: T3AnswersWake): Promise<T3WakeState> => {
      if (!settings.enabled) {
        return { reason: 'unconfigured', state: 'skipped' };
      }
      const { attempt, delivery, since } = request;
      if (delivery === null) {
        return { reason: 'no_delivery', state: 'skipped' };
      }
      if (!request.overturned && !request.confirmed) {
        return { reason: 'no_overturn', state: 'skipped' };
      }
      // A Send of confirms alone wakes only a stopped delivery, read after the writes.
      return wake({
        action: 'answerDecisions',
        attempt,
        decision: null,
        delivery,
        requireStopped: !request.overturned,
        since,
      });
    },

    /**
     * Resend one wake from its `retry` input: the checks run
     * again on the delivery read now, and nothing is written. A field that
     * fails its check reads `invalid`, and an overturn or confirm naming another
     * delivery's decision reads `invalid` naming `decision`.
     */
    wakeT3: async (input: unknown): Promise<T3WakeState> => {
      const parsed = parseWakeInput(input);
      if ('field' in parsed) {
        return { field: parsed.field, state: 'invalid' };
      }
      if (parsed.action === 'unblock') {
        return wakeTask(parsed);
      }
      // Check 1 runs first on a Retry too, before the decision read.
      if (!settings.enabled) {
        return { reason: 'unconfigured', state: 'skipped' };
      }
      if (
        (parsed.action === 'overturn' || parsed.action === 'confirm') &&
        parsed.decision !== null
      ) {
        let named: string | null;
        try {
          named = (await engine.getDecision({ id: parsed.decision })).delivery;
        } catch (error) {
          if (!isEngineRefusal(error)) {
            logEvent(http, 't3_wake_fault', { delivery: parsed.delivery });
            return { retry: parsed, state: 'failed' };
          }
          return { field: 'decision', state: 'invalid' };
        }
        if (named !== parsed.delivery) {
          return { field: 'decision', state: 'invalid' };
        }
      }
      return wake(parsed);
    },

    /**
     * Run an operator's Engine write, then wake the delivery's thread. The
     * write throws as it would alone; once it returns, nothing throws. `since`
     * is this process's clock read just before the write, less a millisecond,
     * so the since read the message names shows the write's events.
     * `target` names the delivery and decision the write's record belongs to.
     */
    writeAndWake: async <R>(
      action: T3WakeAction,
      attempt: string,
      write: () => Promise<R>,
      target: (record: R) => { delivery: string | null; decision: string | null },
    ): Promise<T3Woken<R>> => {
      const since = sinceBefore(http.clock());
      const record = await write();
      return { record, wake: await wake({ action, attempt, since, ...target(record) }) };
    },
  };
}

export type T3Adapter = ReturnType<typeof createT3Adapter>;
