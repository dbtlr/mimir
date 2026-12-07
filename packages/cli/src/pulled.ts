/**
 * A pushing producer read as an async sequence (MMR-927). The store writes its
 * export by pushing chunks from inside one snapshot, while Loom writes a rows
 * result by pulling from a sequence; this joins the two without a buffer.
 *
 * Each `push` settles only when the reader asks for the item after it, so the
 * producer runs at the reader's pace and at most one item is in flight. A
 * producer's failure ends the sequence with that error after the items it
 * pushed. A reader that stops the sequence early (for example after a failed
 * stdout write) makes the pending and every later `push` reject, and the
 * sequence settles only once the producer has unwound, so a snapshot is never
 * left open behind it.
 */
export async function* pulled<Item>(
  produce: (push: (item: Item) => Promise<void>) => Promise<unknown>,
): AsyncGenerator<Item> {
  type Pending = { item: Item; resolve: () => void; reject: (reason: Error) => void };
  let pending: Pending | undefined;
  let wake: (() => void) | undefined;
  let stopped = false;
  let outcome: { failed: false } | { failed: true; error: unknown } | undefined;

  const push = (item: Item): Promise<void> => {
    const { promise, reject, resolve } = Promise.withResolvers<void>();
    if (stopped) {
      reject(readerStopped());
    } else {
      pending = { item, reject, resolve };
      wake?.();
    }
    return promise;
  };
  const run = async (): Promise<void> => {
    try {
      await produce(push);
      outcome = { failed: false };
    } catch (error) {
      outcome = { error, failed: true };
    }
    wake?.();
  };
  const finished = run();

  try {
    for (;;) {
      if (pending === undefined && outcome === undefined) {
        const { promise, resolve } = Promise.withResolvers<void>();
        wake = resolve;
        await promise;
        wake = undefined;
      }
      const next = pending;
      if (next !== undefined) {
        // Still `pending` while the reader holds it, so a stop refuses its push.
        yield next.item;
        pending = undefined;
        next.resolve();
        continue;
      }
      if (outcome?.failed === true) {
        throw outcome.error;
      }
      return;
    }
  } finally {
    stopped = true;
    pending?.reject(readerStopped());
    pending = undefined;
    await finished;
  }
}

function readerStopped(): Error {
  return new Error('the reader stopped before the producer finished');
}
