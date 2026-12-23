/*
 * The unsaved text of a guidance sheet. It outlives the sheet it was typed in:
 * Escape, a press outside, and a swipe close a sheet as Cancel does, so the
 * next opening brings the words back until they are saved or the operator
 * starts over. A reload forgets them, as it does a task's unsent reply.
 */

export type Kept<T> = {
  recall: (key: string) => T | undefined;
  keep: (key: string, typed: T) => void;
  drop: (key: string) => void;
};

/** Every store's own reset, for `forgetKept`. */
const resets: (() => void)[] = [];

/** One sheet's kept text, by the record it was typed for. */
export function keptText<T>(): Kept<T> {
  const texts = new Map<string, T>();
  resets.push(() => {
    texts.clear();
  });
  return {
    drop: (key) => {
      texts.delete(key);
    },
    keep: (key, typed) => {
      texts.set(key, typed);
    },
    recall: (key) => texts.get(key),
  };
}

/** Forget every kept text, as a reload does. The stores outlive a test, so a test file calls this after each. */
export function forgetKept(): void {
  for (const reset of resets) {
    reset();
  }
}
