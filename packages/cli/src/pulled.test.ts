import { expect, test } from 'bun:test';

import { pulled } from './pulled';

// `store export -` hands the document to Loom as rows while the store's
// snapshot pushes it out (MMR-927). The adapter between the two must keep the
// order, hold the producer to the reader's pace, carry a failure through, and
// stop the producer when the reader stops.

test('a pulled sequence yields every pushed item in order', async () => {
  const items = await Array.fromAsync(
    pulled<number>(async (push) => {
      for (const item of [1, 2, 3]) {
        await push(item);
      }
    }),
  );
  expect(items).toEqual([1, 2, 3]);
});

test('a push waits until the reader asks for the next item', async () => {
  const pushed: number[] = [];
  const iterator = pulled<number>(async (push) => {
    for (const item of [1, 2, 3]) {
      pushed.push(item);
      await push(item);
    }
  })[Symbol.asyncIterator]();
  expect((await iterator.next()).value).toBe(1);
  // One item is in the reader's hand; the producer has not run ahead to the rest.
  expect(pushed).toEqual([1]);
  expect((await iterator.next()).value).toBe(2);
  expect(pushed).toEqual([1, 2]);
  await iterator.return?.(undefined);
});

test("a producer's failure reaches the reader after the items it pushed", async () => {
  const seen: number[] = [];
  const read = async (): Promise<void> => {
    for await (const item of pulled<number>(async (push) => {
      await push(1);
      throw new Error('snapshot lost');
    })) {
      seen.push(item);
    }
  };
  expect(read()).rejects.toThrow('snapshot lost');
  await read().catch(() => undefined);
  expect(seen).toContain(1);
});

test('a reader that stops early stops the producer, and waits for it to unwind', async () => {
  let unwound = false;
  let pushedAfterStop = false;
  for await (const item of pulled<number>(async (push) => {
    try {
      await push(1);
      await push(2);
      pushedAfterStop = true;
    } finally {
      unwound = true;
    }
  })) {
    expect(item).toBe(1);
    break;
  }
  expect(pushedAfterStop).toBe(false);
  expect(unwound).toBe(true);
});

test('a producer that pushes nothing ends the sequence empty', async () => {
  expect(await Array.fromAsync(pulled<number>(async () => undefined))).toEqual([]);
});
