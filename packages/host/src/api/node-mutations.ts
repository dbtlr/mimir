import { PRIORITY_VALUES, SIZE_VALUES } from '@mimir/contract';
import type { EngineInput, EngineNode, Grooming, Priority, Size } from '@mimir/contract';
import { onlineManager, useMutation, useMutationState } from '@tanstack/react-query';
import type { Mutation, MutationFilters } from '@tanstack/react-query';

import { toast } from '../components/patterns/notice';
import { replySent } from '../lib/reply-drafts';
import { newAttempt } from '../lib/t3-attempt';
import type { TransitionVerb } from '../lib/transitions';
import {
  abandon,
  annotate,
  block,
  depend,
  done,
  groom,
  move,
  park,
  reopen,
  returnTask,
  stage,
  start,
  submit,
  tag,
  unblock,
  undepend,
  unpark,
  unqueue,
  untag,
  update,
} from './fns/nodes';
import { create, updateProject } from './fns/shell';
import { reasonBody, useInvalidateOnWrite } from './mutations';
import { useWakeAnnouncer } from './wake-announcer';

/*
 * A node's writes (MMR-539): verbs, grooming, authoring, links, direction,
 * notes, and tags. Each goes through its Engine method's server function. A
 * write invalidates the shared write keys and never reads its echo.
 */

/** The server function behind each console verb, by the verb's name. */
const VERB_FNS = {
  abandon,
  block,
  done,
  park,
  reopen,
  return: returnTask,
  stage,
  start,
  submit,
  unpark,
} satisfies Record<Exclude<TransitionVerb, 'unblock' | 'unqueue'>, unknown>;

export type TransitionInput = {
  verb: TransitionVerb;
  reason?: string;
  /** An unblock's: the reason the task was shown blocked with, which the host refuses to clear another for. */
  request?: string;
};

/** Why a verb was not sent: the browser is offline (no offline write queue). */
export const TRANSITION_OFFLINE = "You're offline, so nothing changed.";

/** Refuse before sending, including when the browser went offline between polls. */
function requireOnlineTransition() {
  if (!onlineManager.isOnline()) {
    throw new Error(TRANSITION_OFFLINE);
  }
}

/** The mutation key of a task's verbs. */
export const transitionKey = (id: string) => ['transition', id] as const;

/** The mutation key of a Start pressed on a list's card, which names its task at the press. */
const cardStartKey = ['card-start'] as const;

/** The task a write acts on: a verb's from its key, a card's Start from its variables. */
function writtenTask(mutation: Mutation): string | undefined {
  const [kind, id] = mutation.options.mutationKey ?? [];
  if (kind === 'transition' && typeof id === 'string') {
    return id;
  }
  const variables = mutation.state.variables;
  return kind === 'card-start' && typeof variables === 'string' ? variables : undefined;
}

/**
 * The writes in flight on the task `id`, wherever they were sent (MMR-1018):
 * a control holds while `useIsMutating` or `isMutating` counts any, so Up
 * next's Start and the task's own verbs never both send.
 */
export const taskWrites = (id: string): MutationFilters => ({
  predicate: (mutation) => writtenTask(mutation) === id,
});

/** The request a write in flight is clearing from the task `id`, as its console showed it. */
export function useClearing(id: string): string | undefined {
  const [request] = useMutationState({
    filters: { mutationKey: transitionKey(id), status: 'pending' },
    select: ({ state: { variables } }) =>
      typeof variables === 'object' && variables !== null && 'request' in variables
        ? String(variables.request)
        : undefined,
  });
  return request;
}

/** The tasks with a write in flight, from any control, for a list that holds each card's action. */
export function useTasksWriting(): ReadonlySet<string> {
  const ids = useMutationState({ filters: { status: 'pending' }, select: writtenTask });
  return new Set(ids.filter((id) => id !== undefined));
}

/**
 * Fire a lifecycle or hold verb on the task `id`. It stays pending until the
 * refetches land, so a control that holds while `taskWrites(id)` is
 * mutating stays off until its row has moved and cannot send the verb twice,
 * even once it has remounted. Clearing a block wakes the T3 thread that waited
 * on it, and says so. Offline it sends nothing and nothing waits for
 * reconnect: with `networkMode: 'always'` the verb is refused rather than
 * paused for replay.
 */
export function useTransition(id: string) {
  const invalidate = useInvalidateOnWrite();
  const announce = useWakeAnnouncer();
  return useMutation({
    mutationFn: async ({ verb, reason, request }: TransitionInput) => {
      requireOnlineTransition();
      if (verb === 'unblock') {
        const { wake } = await unblock({
          data: { id, ...reasonBody(reason), attempt: newAttempt(), request },
        });
        return wake;
      }
      await (verb === 'unqueue'
        ? unqueue({ data: { id, reason: reason ?? '' } })
        : VERB_FNS[verb]({ data: { id, ...reasonBody(reason) } }));
      return undefined;
    },
    mutationKey: transitionKey(id),
    networkMode: 'always',
    onError: (err: Error) => {
      toast.error(err.message);
    },
    onSettled: invalidate,
    onSuccess: (wake, { reason = '', request }) => {
      if (wake !== undefined) {
        // Before the refetches land, so the reply just sent never reads as one the block left behind.
        if (request !== undefined) {
          replySent(id, request, reason);
        }
        announce(wake, id);
      }
    },
  });
}

/**
 * Start a task named at the press rather than at the hook, for a list of
 * cards that each offer Start (Up next, MMR-727). It stays pending until the
 * refetches land, so the card leaves before its write reads as landed, and
 * `taskWrites(id)` counts it, so the task's own controls hold meanwhile.
 */
export function useStartTask() {
  const invalidate = useInvalidateOnWrite();
  return useMutation({
    mutationFn: async (id: string) => {
      requireOnlineTransition();
      return start({ data: { id } });
    },
    mutationKey: cardStartKey,
    networkMode: 'always',
    onError: (err: Error) => {
      toast.error(err.message);
    },
    onSettled: invalidate,
  });
}

export type GroomInput = {
  state: Grooming;
  /** The server requires one for `needs_answers` and writes it as an ordinary note. */
  note?: string;
};

/**
 * Set a task's grooming state through its own route, not the plain
 * update. It stays pending until the refetches land, so the dialog closes on
 * fresh data and cannot write the same note twice. With `readsBack`, it
 * settles once the write is acknowledged and refreshes in the background.
 */
export function useGroom(id: string, options?: WriteOptions) {
  const invalidate = useInvalidateOnWrite();
  return useMutation({
    mutationFn: ({ state, note }: GroomInput) => {
      const trimmed = note?.trim() ?? '';
      return groom({ data: { ids: [id], state, ...(trimmed === '' ? {} : { note: trimmed }) } });
    },
    onError:
      options?.silent === true
        ? undefined
        : (err: Error) => {
            toast.error(err.message);
          },
    onSettled: options?.readsBack === true ? () => void invalidate() : invalidate,
  });
}

/**
 * One create for all three authorable node types (MMR-227) — the Engine
 * branches on `type`. `open_ended` is container-only; priority/size/external_ref
 * are task-only. `createData` drops a field that does not belong to the type,
 * and a priority or size outside the Engine's values, before the call. The
 * authoring sheet only offers valid values and sets task fields for tasks, so
 * the drop never fires from the UI.
 */
export type CreateNodeInput = {
  type: 'task' | 'phase' | 'initiative';
  parent: string;
  title: string;
  description?: string;
  summary?: string;
  priority?: string;
  size?: string;
  external_ref?: string;
  open_ended?: boolean;
  tags?: string[];
};

/** The record a create answers, which the authoring sheet opens or links. */
export type CreatedNode = EngineNode;

/** The Engine's create input for `input`: a task takes the task-only fields, a container the container-only one. */
function createData(input: CreateNodeInput): EngineInput<'create'> {
  const {
    type,
    external_ref: externalRef,
    open_ended: openEnded,
    priority,
    size,
    ...shared
  } = input;
  if (type === 'task') {
    return {
      ...shared,
      externalRef,
      priority: PRIORITY_VALUES.find((p) => p === priority),
      size: SIZE_VALUES.find((s) => s === size),
      type,
    };
  }
  return { ...shared, openEnded, type };
}

export function useCreateNode() {
  const invalidate = useInvalidateOnWrite();
  return useMutation({
    mutationFn: (input: CreateNodeInput) => create({ data: createData(input) }),
    onError: (err: Error) => toast.error(err.message),
    onSettled: () => void invalidate(),
  });
}

/**
 * Dependencies are applied after the node exists (a create takes no
 * deps field), so create-with-deps is create-then-depend — two writes, not
 * one. The id is only known at mutate time (the reorder pattern).
 */
export type DependInput = {
  id: string;
  on: string[];
};

export type WriteOptions = {
  /**
   * MMR-273: the hook owns the raw-cause toast by default (create mode's
   * single-write failures have no other narrator). A caller that folds the
   * outcome into its own message — e.g. promote's honest partial-failure
   * recap, which already names the spawned task, or the task edit sheet's
   * field errors — passes `silent: true` so only its own report shows. One
   * owner per flow, never both.
   */
  silent?: boolean;
  /**
   * The caller reads its own record back (an edit sheet, MMR-796), so a write
   * that would wait for every refetch settles once the server acknowledges
   * it, and the rest refresh in the background.
   */
  readsBack?: boolean;
};

/** Why a dependency write refused offline did not send. */
export const DEPEND_OFFLINE = "You're offline, so the dependencies weren't added.";

/**
 * `networkMode: 'always'` keeps TanStack from pausing the write offline, where
 * reconnect would send it with no click; the refusal sits right before the POST
 * so no gap remains between a caller's check and the send (MMR-845).
 */
export function useDepend(options?: WriteOptions) {
  const invalidate = useInvalidateOnWrite();
  const silent = options?.silent === true;
  return useMutation({
    mutationFn: ({ id, on }: DependInput) => {
      if (!onlineManager.isOnline()) {
        throw new Error(DEPEND_OFFLINE);
      }
      return depend({ data: { id, on } });
    },
    networkMode: 'always',
    onError: silent ? undefined : (err: Error) => toast.error(err.message),
    onSettled: () => void invalidate(),
  });
}

/** Why a dependency removal refused offline did not send. */
export const UNDEPEND_OFFLINE = "You're offline, so the dependencies weren't updated.";

/** The symmetric un-link. It refuses offline as {@link useDepend} does. */
export function useUndepend(options?: WriteOptions) {
  const invalidate = useInvalidateOnWrite();
  const silent = options?.silent === true;
  return useMutation({
    mutationFn: ({ id, on }: DependInput) => {
      if (!onlineManager.isOnline()) {
        throw new Error(UNDEPEND_OFFLINE);
      }
      return undepend({ data: { id, on } });
    },
    networkMode: 'always',
    onError: silent ? undefined : (err: Error) => toast.error(err.message),
    onSettled: () => void invalidate(),
  });
}

export type UpdateNodeInput = {
  expectedVersion?: string;
  title?: string;
  /** Long prose clears with `null`; blank text is refused (see `proseEdit`). */
  description?: string | null;
  /** Owned direction prose — containers only; tasks never carry it. */
  next?: string | null;
  /** A one-line field, size, or priority clears with `null`. */
  summary?: string | null;
  priority?: Priority | null;
  size?: Size | null;
  externalRef?: string | null;
  /** Containers only: an open-ended one never rolls up to done. */
  openEnded?: boolean;
  /** Phases only: free text, cleared with `null`. */
  target?: string | null;
};

export function useUpdateNode(id: string, options?: WriteOptions) {
  const invalidate = useInvalidateOnWrite();
  return useMutation({
    mutationFn: (fields: UpdateNodeInput) => {
      if (!onlineManager.isOnline()) {
        throw new Error("you're offline");
      }
      return update({ data: { ...fields, id } });
    },
    networkMode: 'always',
    onError: options?.silent === true ? undefined : (err: Error) => toast.error(err.message),
    onSettled: () => void invalidate(),
  });
}

/**
 * Reparent a node (MMR-73). Distinct from {@link useUpdateNode}: moving is a
 * verb (`move_node`), not the dumb `update` — so the edit form's parent change
 * goes through here, not the PATCH.
 */
export function useMoveNode(id: string, options?: WriteOptions) {
  const invalidate = useInvalidateOnWrite();
  return useMutation({
    mutationFn: (to: string) => move({ data: { id, to } }),
    onError: options?.silent === true ? undefined : (err: Error) => toast.error(err.message),
    onSettled: () => void invalidate(),
  });
}

/**
 * What owns a direction: a project addresses by key, an
 * initiative or phase by node id. Tasks never carry one.
 */
export type DirectionTarget = { kind: 'project'; key: string } | { kind: 'node'; id: string };

/**
 * Write a subject's direction (MMR-390): `updateProject` for a project,
 * `update` for a container, since the two Engine methods take the same `next`.
 * Unlike its siblings this one
 * AWAITS the invalidation from `onSettled`: the editor closes on the settled
 * mutation, so awaiting here is what keeps the reading pane from flashing the
 * prose the operator just replaced.
 */
export function useUpdateDirection(target: DirectionTarget) {
  const invalidate = useInvalidateOnWrite();
  return useMutation({
    mutationFn: (next: string | null | undefined) =>
      target.kind === 'project'
        ? updateProject({ data: { id: target.key, next } })
        : update({ data: { id: target.id, next } }),
    onError: (err: Error) => toast.error(err.message),
    onSettled: invalidate,
  });
}

export function useAnnotate(id: string) {
  const invalidate = useInvalidateOnWrite();
  return useMutation({
    mutationFn: (content: string) => annotate({ data: { content, id } }),
    onError: (err: Error) => toast.error(err.message),
    onSettled: () => void invalidate(),
  });
}

export function useTag(id: string, options?: WriteOptions) {
  const invalidate = useInvalidateOnWrite();
  return useMutation({
    mutationFn: (name: string) => tag({ data: { ids: [id], tags: [name] } }),
    onError: options?.silent === true ? undefined : (err: Error) => toast.error(err.message),
    onSettled: () => void invalidate(),
  });
}

export function useUntag(id: string, options?: WriteOptions) {
  const invalidate = useInvalidateOnWrite();
  return useMutation({
    mutationFn: (name: string) => untag({ data: { ids: [id], tags: [name] } }),
    onError: options?.silent === true ? undefined : (err: Error) => toast.error(err.message),
    onSettled: () => void invalidate(),
  });
}
