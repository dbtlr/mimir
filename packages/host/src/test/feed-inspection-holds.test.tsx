import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { useFeedInspection } from '../components/patterns/feed/inspector';

/*
 * A row the panel holds can have a second hold taken over the first, as when
 * a reply typed in More is confirmed. Its pages prove what each hold is for in
 * tasks-inspector-writes.test.tsx and seeds' own suites.
 */

describe('a hold on the inspected row', () => {
  it('let go late does not cancel the write that took over from it', () => {
    let read = 1;
    const { result, rerender } = renderHook(
      ({ keys, listedAt }) => useFeedInspection(keys, true, { freshAt: () => read, listedAt }),
      { initialProps: { keys: ['MMR-1', 'MMR-2'], listedAt: 1 } },
    );
    act(() => {
      result.current.select('MMR-1');
    });
    let typing: ((landed: boolean) => void) | undefined;
    act(() => {
      typing = result.current.sent('MMR-1');
    });
    let write: ((landed: boolean) => void) | undefined;
    act(() => {
      write = result.current.sent('MMR-1');
    });

    // The write lands with a read the rows have yet to show, then the dialog closes.
    read = 2;
    act(() => {
      write?.(true);
      typing?.(false);
    });
    rerender({ keys: ['MMR-2'], listedAt: 2 });
    expect(result.current.shown).toBe('MMR-2');
  });
});
