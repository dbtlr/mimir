import { hashKey, onlineManager, useQueryClient } from '@tanstack/react-query';
import type { Query, QueryClient, QueryKey } from '@tanstack/react-query';
import { useCallback, useState, useSyncExternalStore } from 'react';

import { refusedByHost } from '../api/errors';
import { invalidateWrites } from '../api/mutations';
import { useMoveNode, useTag, useUntag, useUpdateNode } from '../api/node-mutations';
import type { UpdateNodeInput } from '../api/node-mutations';
import { useBrowserOnline } from './connectivity';
import type { ContentWrite, EditModel, MoveWrite, TagWrite } from './record-edit';

export type IncompleteEdit<Draft, Write, Saved> = {
  baseline: Draft;
  draft: Draft;
  saved: readonly Write[];
  failed: readonly { write: Write; reason: unknown }[];
  fresh: Saved | undefined;
};

/** Why a write the sheet held back offline did not save; the field asks for another Save. */
const OFFLINE = "you're offline";

/** The footer after a Save whose writes all landed but whose record did not read back. */
const NOT_READ_BACK = "Saved, but the page didn't refresh. Save again to refresh it.";

/** What a Save that partly failed left: each failed field's error, the footer note, and whether any of it saved. */
type Outcome<Field extends string> = {
  errors: Partial<Record<Field, string>>;
  note: string;
  savedAny: boolean;
};

/**
 * An edit sheet's Save, shared by the task, container, and
 * project sheets: the draft and its snapshot, and a Save that sends only what
 * changed, one write after another, and closes only once the record has been
 * read back. A Save that partly fails keeps the sheet open: each failed field
 * shows its error, the footer says what saved, Cancel reads Close once
 * anything has, and what saved joins the snapshot so the next Save sends only
 * what failed. A write the browser is offline for fails without sending, so
 * nothing waits to send on reconnect. When every
 * write saved but the record's read fails or pauses offline, the sheet stays
 * open, saying the page didn't refresh, and the next Save only reads it
 * again. Edit on the record stays off from the first write until the record
 * reads back, even once the sheet has gone (MMR-842). Spread `sheet` onto the
 * Form sheet.
 */
export function useRecordEdit<Draft extends object, Write, Field extends string, Saved>({
  model,
  record,
  saved: shown,
  initial,
  recover,
  send,
}: {
  model: EditModel<Draft, Write, Field>;
  /**
   * The key of the cached read the sheet's record comes from. Save refetches
   * that one query, observed or not, and closes only once it lands, so the
   * key must name a query already in the cache.
   */
  record: QueryKey;
  /** The record as the page drew it, for when `record` holds none. */
  saved: Saved;
  /**
   * The draft of a record's saved values, taken once when the sheet opens
   * from the cache's current read, which can be newer than the page's draw.
   */
  initial: (saved: Saved) => Draft;
  /** Sends one write; its hook runs `silent`, since the sheet reports each failure itself. */
  send: (write: Write) => Promise<unknown>;
  // A sheet with guarded writes can reconcile its draft after the independent writes settle.
  recover?: (edit: IncompleteEdit<Draft, Write, Saved>) => Promise<
    | {
        baseline: Draft;
        draft: Draft;
        handled?: Write;
        readOnly?: boolean;
      }
    | undefined
  >;
}) {
  const qc = useQueryClient();
  const [baseline, setBaseline] = useState(() => initial(qc.getQueryData<Saved>(record) ?? shown));
  const [draft, setDraft] = useState(baseline);
  const [outcome, setOutcome] = useState<Outcome<Field> | null>(null);

  // Refresh every read a write stales in the background, and wait only for the
  // record's own read, which says whether the saved values reached the page.
  const readBack = () => {
    // A read already on its way that the refresh would join rather than restart (one
    // on a query with no data yet, or one nothing observes, which the refresh skips)
    // may have started before the last write; any other the refresh restarts after it.
    const query = recordQuery(qc, record);
    const joinsOld =
      query?.state.fetchStatus === 'fetching' &&
      (query.state.data === undefined || query.getObserversCount() === 0);
    // A read on its way that started after the write is the read-back, so the refresh
    // leaves it running rather than restarting it.
    const fresh = query?.state.fetchStatus === 'fetching' && !joinsOld;
    void invalidateWrites(qc, fresh ? { keep: record } : undefined);
    return readRecord(qc, record, joinsOld);
  };

  const change = (next: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...next }));
    // A changed value is not the one that failed, so its error goes.
    setOutcome((current) => {
      if (current === null) {
        return current;
      }
      const errors = { ...current.errors };
      for (const [key, field] of Object.entries<Field | undefined>(model.errorField)) {
        if (field !== undefined && key in next) {
          delete errors[field];
        }
      }
      return { ...current, errors };
    });
  };

  async function save() {
    const writes = model.writes(baseline, draft);
    // Edit stays off from the first write through the read-back, even once the
    // sheet has gone, so a page left and come back to mid-Save never opens on
    // the values a write replaced.
    const release = writes.length > 0 ? holdSave(qc, record) : undefined;
    try {
      await sendAndReadBack(writes);
    } finally {
      release?.();
    }
  }

  async function sendAndReadBack(writes: readonly Write[]) {
    const saved: Write[] = [];
    const failed: { write: Write; reason: unknown }[] = [];
    // A write sent and failed with no refusal from the host may have landed.
    let unsure = false;
    // One write at a time, so no two race at the record; each runs whether or not the last saved.
    for (const write of writes) {
      // Offline, a write would pause and send on reconnect with no Save, so it fails unsent.
      if (!onlineManager.isOnline()) {
        failed.push({ reason: new Error(OFFLINE), write });
        continue;
      }
      try {
        await send(write);
        saved.push(write);
      } catch (reason: unknown) {
        failed.push({ reason, write });
        unsure ||= !refusedByHost(reason);
      }
    }
    // The sheet closes on the refetched record, so a reopen never starts from
    // the stale one. A write that may have landed is read back as a saved one
    // is. A record whose last read-back has not landed since is read again;
    // one a later read has refreshed closes at once.
    const needsRead = saved.length > 0 || unsure || editUnread(qc, record);
    const read = !needsRead || (await readBack());
    if (failed.length === 0 && read) {
      return;
    }
    const settled = model.settle(baseline, draft, saved);
    const remaining = { ...draft, ...model.afterSave?.(saved) };
    const recovered = await recover?.({
      baseline: settled,
      draft: remaining,
      failed,
      fresh: needsRead && read ? qc.getQueryData<Saved>(record) : undefined,
      saved,
    });
    setBaseline(recovered?.baseline ?? settled);
    setDraft(recovered?.draft ?? remaining);
    if (recovered?.readOnly) {
      // Checking the comparison did not retry any writes. Their errors and receipt still apply.
      throw new Error('Review the latest text before saving.');
    }
    const errors: Partial<Record<Field, string>> = {};
    for (const { write, reason } of failed) {
      if (write === recovered?.handled) {
        continue;
      }
      const { field, message } = model.writeError(write, reason);
      errors[field] ??= message;
    }
    let note = NOT_READ_BACK;
    if (failed.length > 0) {
      const onlyNotice =
        recovered?.handled !== undefined && failed.length === 1 && saved.length === 0;
      note = onlyNotice
        ? ''
        : model.saveReport(
            saved,
            failed.map((f) => f.write),
          );
    }
    setOutcome({
      errors,
      note,
      savedAny: (outcome?.savedAny ?? false) || saved.length > 0,
    });
    throw new Error('Part of the edit did not save.');
  }

  return {
    baseline,
    change,
    draft,
    /** The error a failed write left on `field`. */
    error: (field: Field) => outcome?.errors[field],
    sheet: {
      cancelLabel: outcome?.savedAny === true ? 'Close' : 'Cancel',
      note: outcome?.note || undefined,
      noteTone: 'error' as const,
      onCommit: save,
    },
  };
}

/**
 * Each query client's edit gates, kept outside the sheets so Close, a
 * reopen, and leaving the page keep them:
 * - `saving`: each record's Saves in flight, by key hash, from the first
 *   write through the read-back.
 * - `unread`: each record's query whose Save read-back has not landed, with
 *   its update count when the read-back started. Keyed to the query itself,
 *   so a query evicted and read anew starts with none; a later successful
 *   read of the same query moves the count past it, and the mark goes.
 * - `listeners`: the Edit gates to tell when `saving` changes.
 */
type EditGates = {
  saving: Map<string, number>;
  unread: WeakMap<Query, number>;
  listeners: Set<() => void>;
};

const editGates = new WeakMap<QueryClient, EditGates>();

function gatesOf(qc: QueryClient): EditGates {
  let gates = editGates.get(qc);
  if (gates === undefined) {
    gates = { listeners: new Set(), saving: new Map(), unread: new WeakMap() };
    editGates.set(qc, gates);
  }
  return gates;
}

/** Count a Save to `record` as in flight until the returned release runs. */
function holdSave(qc: QueryClient, record: QueryKey): () => void {
  const gates = gatesOf(qc);
  const hash = hashKey(record);
  const change = (by: number) => {
    const count = (gates.saving.get(hash) ?? 0) + by;
    if (count > 0) {
      gates.saving.set(hash, count);
    } else {
      gates.saving.delete(hash);
    }
    for (const listener of gates.listeners) {
      listener();
    }
  };
  change(1);
  return () => {
    change(-1);
  };
}

/** The cached query `record` names, if the cache holds it. */
function recordQuery(qc: QueryClient, record: QueryKey): Query | undefined {
  return qc.getQueryCache().get(hashKey(record));
}

/**
 * Whether a sheet's Save wrote to `record` and no read of its query has landed
 * since. A mark a read has moved past goes, so a later rewound count cannot
 * match it again.
 */
function editUnread(qc: QueryClient, record: QueryKey): boolean {
  const query = recordQuery(qc, record);
  if (query === undefined) {
    return false;
  }
  const { unread } = gatesOf(qc);
  const mark = unread.get(query);
  if (mark === undefined) {
    return false;
  }
  if (query.state.dataUpdateCount !== mark) {
    unread.delete(query);
    return false;
  }
  return true;
}

/** Whether a sheet's Save to `record` is in flight, or wrote to it and has not read it back. */
function editHeld(qc: QueryClient, record: QueryKey): boolean {
  return gatesOf(qc).saving.has(hashKey(record)) || editUnread(qc, record);
}

/** Settles once `query` has no read on its way: at once when idle, else when its read's answer is applied. */
function readSettled(qc: QueryClient, query: Query): Promise<void> {
  if (query.state.fetchStatus !== 'fetching') {
    return Promise.resolve();
  }
  // oxlint-disable-next-line promise/avoid-new -- a cache event has no promise form
  return new Promise<void>((resolve) => {
    const unsubscribe = qc.getQueryCache().subscribe((event) => {
      if (event.query === query && query.state.fetchStatus !== 'fetching') {
        unsubscribe();
        resolve();
      }
    });
  });
}

/**
 * Read the cached record `record` alone and say whether it landed. A read on
 * its way that started after the write is joined; one that may have started
 * before it (`waitOutOld`) is waited out and a new read started, so only an
 * answer from after the write counts. A read that fails, or pauses because
 * the browser is offline, settles at once as not landed, so Save never waits
 * on a reconnect; the record stays marked unread.
 */
async function readRecord(
  qc: QueryClient,
  record: QueryKey,
  waitOutOld: boolean,
): Promise<boolean> {
  const query = recordQuery(qc, record);
  if (query === undefined) {
    return false;
  }
  let unsubscribe: (() => void) | undefined;
  // A cache event has no promise form, and Promise.withResolvers is newer than Web Push on iOS.
  // oxlint-disable-next-line promise/avoid-new
  const paused = new Promise<void>((resolve) => {
    unsubscribe = qc.getQueryCache().subscribe((event) => {
      if (event.query === query && query.state.fetchStatus === 'paused') {
        resolve();
      }
    });
  });
  try {
    // A read from before the last write (`waitOutOld`) would be joined, and cancelling it
    // can strand an unobserved query mid-fetch, so the read-back waits for it to settle,
    // its answer applied, and then starts its own. Otherwise the read on its way is the
    // write's own refresh, started after it, and the read-back joins it (MMR-842).
    if (waitOutOld) {
      await Promise.race([readSettled(qc, query), paused]);
    }
    // No throwOnError: for a paused query the outer promise settles at once while the inner
    // fetch rejects later on reconnect with no handler. A failed read leaves the query in
    // error, which the state below reports.
    const fetched = qc.refetchQueries(
      { exact: true, queryKey: record },
      { cancelRefetch: waitOutOld },
    );
    // Marked once the read has started: only a read landing after then counts.
    gatesOf(qc).unread.set(query, query.state.dataUpdateCount);
    await Promise.race([fetched, paused]);
  } finally {
    unsubscribe?.();
  }
  // A landed read moved the count past the mark, which editUnread then drops.
  return query.state.status === 'success' && !editUnread(qc, record);
}

/** Whether Edit may open on `record` now: the browser is online, and no sheet's Save to it is in flight or waits on its read-back. */
function editReady(qc: QueryClient, record: QueryKey): boolean {
  return onlineManager.isOnline() && !editHeld(qc, record);
}

/**
 * The gate on a record's Edit: `disabled`
 * while the browser is offline, or while a sheet's Save to the record is in
 * flight or has not read back, even after the sheet and its page have gone,
 * so the sheet never snapshots the values a write replaced. `ready` checks again
 * when Edit is chosen, since the menu may have drawn before either changed.
 * Another write's refresh leaves Edit on: the sheet snapshots the cache's
 * current record when it opens.
 */
export function useRecordEditGate(record: QueryKey): { disabled: boolean; ready: () => boolean } {
  const qc = useQueryClient();
  const online = useBrowserOnline();
  const subscribe = useCallback(
    (onChange: () => void) => {
      const { listeners } = gatesOf(qc);
      listeners.add(onChange);
      const unsubscribe = qc.getQueryCache().subscribe(onChange);
      return () => {
        listeners.delete(onChange);
        unsubscribe();
      };
    },
    [qc],
  );
  const held = useSyncExternalStore(
    subscribe,
    () => editHeld(qc, record),
    () => false,
  );
  return { disabled: !online || held, ready: () => editReady(qc, record) };
}

/** A write every node's sheet sends the same way: its content update, a tag change, or a move. */
export type NodeWrite = ContentWrite<string, UpdateNodeInput> | TagWrite | MoveWrite;

/**
 * Sends the node `id`'s content, tag, untag, and move writes for an edit
 * sheet. Each runs `silent`: the sheet reports each failure on its field and
 * in its footer, so its writes raise no toast. A project's tags go through it
 * too, since a project key is a tag target as a node id is.
 */
export function useNodeWrites(id: string): (write: NodeWrite) => Promise<unknown> {
  const quiet = { silent: true };
  const update = useUpdateNode(id, quiet);
  const tag = useTag(id, quiet);
  const untag = useUntag(id, quiet);
  const move = useMoveNode(id, quiet);
  return (write) => {
    switch (write.kind) {
      case 'content': {
        return update.mutateAsync(write.fields);
      }
      case 'tag': {
        return tag.mutateAsync(write.name);
      }
      case 'untag': {
        return untag.mutateAsync(write.name);
      }
      case 'move': {
        return move.mutateAsync(write.to);
      }
      default: {
        const exhaustive: never = write;
        return exhaustive;
      }
    }
  };
}
