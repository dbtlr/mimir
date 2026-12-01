import { hashKey, onlineManager, useQueryClient } from '@tanstack/react-query';
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { useCallback, useState, useSyncExternalStore } from 'react';

import { useInvalidateOnWrite } from '../api/mutations';
import { useMoveNode, useTag, useUntag, useUpdateNode } from '../api/node-mutations';
import type { UpdateNodeInput } from '../api/node-mutations';
import { useBrowserOnline } from './connectivity';
import type { ContentWrite, EditModel, MoveWrite, TagWrite } from './record-edit';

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
 * An edit sheet's Save (ADR 0019, MMR-731), shared by the task, container, and
 * project sheets: the draft and its snapshot, and a Save that sends only what
 * changed, one write after another, and closes only once the record has been
 * read back. A Save that partly fails keeps the sheet open: each failed field
 * shows its error, the footer says what saved, Cancel reads Close once
 * anything has, and what saved joins the snapshot so the next Save sends only
 * what failed. A write the browser is offline for fails without sending, so
 * nothing waits to send on reconnect (ADR 0013 §5, MMR-796). When every
 * write saved but the record's read fails or pauses offline, the sheet stays
 * open, saying the page didn't refresh, and the next Save only reads it
 * again. Spread `sheet` onto the Form sheet.
 */
export function useRecordEdit<Draft extends object, Write, Field extends string, Saved>({
  model,
  record,
  saved: shown,
  initial,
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
}) {
  const qc = useQueryClient();
  const [baseline, setBaseline] = useState(() => initial(qc.getQueryData<Saved>(record) ?? shown));
  const [draft, setDraft] = useState(baseline);
  const [outcome, setOutcome] = useState<Outcome<Field> | null>(null);
  const invalidate = useInvalidateOnWrite();

  // Refresh every read a write stales in the background, and wait only for the
  // record's own read, which says whether the saved values reached the page.
  const readBack = () => {
    void invalidate();
    return readRecord(qc, record);
  };

  const change = (next: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...next }));
    // A changed value is not the one that failed, so its error goes.
    setOutcome((current) => {
      if (current === null) {
        return current;
      }
      const errors = { ...current.errors };
      for (const [key, field] of Object.entries<Field>(model.errorField)) {
        if (key in next) {
          delete errors[field];
        }
      }
      return { ...current, errors };
    });
  };

  async function save() {
    const saved: Write[] = [];
    const failed: { write: Write; reason: unknown }[] = [];
    // One write at a time, so no two race at the record; each runs whether or not the last saved.
    for (const write of model.writes(baseline, draft)) {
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
      }
    }
    // The sheet closes on the refetched record, so a reopen never starts from
    // the stale one. A record whose last read-back has not landed since is
    // read again; one a later read has refreshed closes at once.
    const read = saved.length > 0 || editUnread(qc, record) ? await readBack() : true;
    if (failed.length === 0 && read) {
      return;
    }
    setBaseline(model.settle(baseline, draft, saved));
    const reset = model.afterSave?.(saved) ?? {};
    if (Object.keys(reset).length > 0) {
      change(reset);
    }
    const errors: Partial<Record<Field, string>> = {};
    for (const { write, reason } of failed) {
      const { field, message } = model.writeError(write, reason);
      errors[field] ??= message;
    }
    setOutcome({
      errors,
      note:
        failed.length > 0
          ? model.saveReport(
              saved,
              failed.map((f) => f.write),
            )
          : NOT_READ_BACK,
      savedAny: (outcome?.savedAny ?? false) || saved.length > 0,
    });
    throw new Error('Part of the edit did not save.');
  }

  return {
    change,
    draft,
    /** The error a failed write left on `field`. */
    error: (field: Field) => outcome?.errors[field],
    sheet: {
      cancelLabel: outcome?.savedAny === true ? 'Close' : 'Cancel',
      note: outcome?.note,
      noteTone: 'error' as const,
      onCommit: save,
    },
  };
}

/**
 * The records a sheet's Save wrote to whose read-back has not landed, per
 * query client: each record's key hash, with its read's update count when
 * the read-back started. Kept outside the sheet, so Close and a reopen keep
 * it; only a later successful read of the record clears it.
 */
const unreadEdits = new WeakMap<QueryClient, Map<string, number>>();

function editMarks(qc: QueryClient): Map<string, number> {
  let marks = unreadEdits.get(qc);
  if (marks === undefined) {
    marks = new Map();
    unreadEdits.set(qc, marks);
  }
  return marks;
}

/** Whether a sheet's Save wrote to `record` and no read of it has landed since. */
function editUnread(qc: QueryClient, record: QueryKey): boolean {
  const mark = editMarks(qc).get(hashKey(record));
  return mark !== undefined && (qc.getQueryState(record)?.dataUpdateCount ?? 0) === mark;
}

/**
 * Read the cached record `record` alone and say whether it landed. The read
 * starts now and supersedes any already on its way, which may have left
 * before the write, so only an answer to this one counts. A read that fails,
 * or pauses because the browser is offline, settles at once as not landed,
 * so Save never waits on a reconnect; the record stays marked unread.
 */
async function readRecord(qc: QueryClient, record: QueryKey): Promise<boolean> {
  const query = qc.getQueryCache().find({ exact: true, queryKey: record });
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
    // No throwOnError: for a paused query the outer promise settles at once while the inner
    // fetch rejects later on reconnect with no handler. A failed read leaves the query in
    // error, which the state below reports.
    const fetched = qc.refetchQueries({ exact: true, queryKey: record }, { cancelRefetch: true });
    // Marked once the read has started: an earlier read landing before then does not count.
    editMarks(qc).set(query.queryHash, query.state.dataUpdateCount);
    await Promise.race([fetched, paused]);
  } finally {
    unsubscribe?.();
  }
  const read = query.state.status === 'success' && !editUnread(qc, record);
  if (read) {
    editMarks(qc).delete(query.queryHash);
  }
  return read;
}

/** Whether Edit may open on `record` now: the browser is online, and no sheet's Save to it waits on its read-back. */
function editReady(qc: QueryClient, record: QueryKey): boolean {
  return onlineManager.isOnline() && !editUnread(qc, record);
}

/**
 * The gate on a record's Edit (ADR 0013 §5, MMR-796): `disabled` while the
 * browser is offline or a sheet's Save to the record has not read back, so
 * the sheet never snapshots the values a write replaced. `ready` checks again
 * when Edit is chosen, since the menu may have drawn before either changed.
 * Another write's refresh leaves Edit on: the sheet snapshots the cache's
 * current record when it opens.
 */
export function useRecordEditGate(record: QueryKey): { disabled: boolean; ready: () => boolean } {
  const qc = useQueryClient();
  const online = useBrowserOnline();
  const subscribe = useCallback(
    (onChange: () => void) => qc.getQueryCache().subscribe(onChange),
    [qc],
  );
  const unread = useSyncExternalStore(
    subscribe,
    () => editUnread(qc, record),
    () => false,
  );
  return { disabled: !online || unread, ready: () => editReady(qc, record) };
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
