import { MimirError } from '@mimir/contract';
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { getGuidanceRule, guidanceApprove, guidanceDraft } from '../api/fns/guidance';
import { GUIDANCE_OFFLINE, useApproveChange, useSaveDraft } from '../api/guidance-mutations';
import { guidanceChangeQuery } from '../api/guidance-queries';
import { useChangeRules } from '../lib/use-change-rules';
import { change, draft, rule } from './guidance-fixtures';
import { serveGuidance } from './guidance-fns';

vi.mock('../api/fns/guidance');
const { toast } = vi.hoisted(() => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('../components/patterns/notice', () => ({ toast }));

afterEach(() => {
  onlineManager.setOnline(true);
  vi.clearAllMocks();
});

const RULING = { id: 'MMR-c1', revision: 1, settled_checks: 1 };

function render<T>(hook: () => T) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, result: renderHook(hook, { wrapper }).result };
}

describe('a change’s rules', () => {
  it('stand beside the version each draft started from, which a new rule has none of', async () => {
    const wording = { applies_to: null, title: null, why: null, wording: null };
    serveGuidance({ rules: [rule(), rule({ id: 'MMR-g13', kind: 'product', version: null })] });
    const drafts = [
      draft({ action: 'retire', ...wording }),
      draft({ action: 'add', base_version: null, rule: 'MMR-g13', title: 'A new rule' }),
    ];
    const { result } = render(() => useChangeRules(change({ drafts })));
    expect(result.current.rules.map((each) => each.base)).toEqual([undefined, null]);

    await waitFor(() => expect(result.current.rules[0]?.base?.version).toBe(1));
    expect(result.current.rules.map(({ kind, title }) => [kind, title])).toEqual([
      ['architecture', 'One board across clients'],
      ['product', 'A new rule'],
    ]);
    expect(getGuidanceRule).toHaveBeenCalledWith({ data: { id: 'MMR-g7', version: 1 } });
  });
});

/*
 * Every guidance write is one hook over one function, so the shared rules are
 * proved once, on the ruling that has the most to lose.
 */
describe('a guidance write', () => {
  it('stales every guidance read once it lands', async () => {
    serveGuidance({ changes: [change()] });
    vi.mocked(guidanceApprove).mockResolvedValue(change({ lifecycle: 'approved' }));
    const { client, result } = render(() => useApproveChange());
    await client.fetchQuery(guidanceChangeQuery('MMR-c1'));

    await act(async () => result.current.mutateAsync(RULING));

    expect(guidanceApprove).toHaveBeenCalledWith({ data: RULING });
    expect(client.getQueryState(guidanceChangeQuery('MMR-c1').queryKey)?.isInvalidated).toBe(true);
  });

  it('hands a conflict to the caller in place of a toast, and still rejects', async () => {
    const refusal = new MimirError('conflict', 'MMR-c1 is at revision 2', 'read it again');
    vi.mocked(guidanceApprove).mockRejectedValue(refusal);
    const onConflict = vi.fn();
    const { result } = render(() => useApproveChange({ onConflict }));

    await act(async () => {
      await expect(result.current.mutateAsync(RULING)).rejects.toBe(refusal);
    });

    expect(onConflict).toHaveBeenCalledWith(refusal);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('toasts any other refusal, and a conflict nobody takes', async () => {
    const onConflict = vi.fn();
    vi.mocked(guidanceDraft)
      .mockRejectedValueOnce(new MimirError('validation', 'wording is blank'))
      .mockRejectedValueOnce(new MimirError('conflict', 'MMR-c2 holds it'));
    const { result } = render(() => ({
      plain: useSaveDraft(),
      taken: useSaveDraft({ onConflict }),
    }));
    const save = { draft: { rule: 'MMR-g7', wording: '' }, id: 'MMR-c1' };

    act(() => {
      result.current.taken.mutate(save);
    });
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('wording is blank'));
    act(() => {
      result.current.plain.mutate(save);
    });
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('MMR-c2 holds it'));
    expect(onConflict).not.toHaveBeenCalled();
  });

  it('is refused offline, and nothing sends on reconnect', async () => {
    const { client, result } = render(() => useApproveChange());
    onlineManager.setOnline(false);

    await act(async () => {
      await expect(result.current.mutateAsync(RULING)).rejects.toThrow(GUIDANCE_OFFLINE);
    });
    onlineManager.setOnline(true);
    await act(async () => client.resumePausedMutations());

    expect(guidanceApprove).not.toHaveBeenCalled();
  });
});
