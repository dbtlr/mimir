import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useConfirm } from '../api/delivery-mutations';
import { confirm } from '../api/fns/deliveries';
import { t3Origin } from '../api/fns/t3';

const { toast } = vi.hoisted(() => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));
vi.mock('../components/patterns/notice', () => ({ toast }));
vi.mock('../api/fns/deliveries');
vi.mock('../api/fns/t3');
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));

/*
 * A confirm is a waking write (ADR 0040, MMR-756 refinement): it sends an
 * attempt, a sent or skipped wake says nothing, and a failed one offers Retry.
 */

afterEach(() => {
  vi.clearAllMocks();
});

const RECORD = { delivery: 'MMR-d3', id: 'MMR-q1' } as never;

function renderConfirm() {
  const client = new QueryClient();
  const { result } = renderHook(() => useConfirm(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  return result;
}

describe('Confirm', () => {
  it('sends an attempt with the decision', async () => {
    vi.mocked(confirm).mockResolvedValue({ record: RECORD, wake: { state: 'sent' } });
    const result = renderConfirm();
    await act(async () => {
      await result.current.mutateAsync({ id: 'MMR-q1' });
    });
    expect(confirm).toHaveBeenCalledWith({
      data: { attempt: expect.stringMatching(/^[A-Za-z0-9_-]{16,64}$/), id: 'MMR-q1' },
    });
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it('says nothing about a skipped wake', async () => {
    vi.mocked(confirm).mockResolvedValue({
      record: RECORD,
      wake: { reason: 'not_stopped', state: 'skipped' },
    });
    const result = renderConfirm();
    await act(async () => {
      await result.current.mutateAsync({ id: 'MMR-q1' });
    });
    expect(toast.warning).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('announces a failed wake with Retry', async () => {
    vi.mocked(t3Origin).mockResolvedValue({ origin: null });
    vi.mocked(confirm).mockResolvedValue({
      record: RECORD,
      wake: {
        retry: {
          action: 'confirm',
          attempt: 'attempt-0123456789',
          decision: 'MMR-q1',
          delivery: 'MMR-d3',
          since: '2026-12-16T10:00:00.000Z',
        },
        state: 'failed',
      },
    });
    const result = renderConfirm();
    await act(async () => {
      await result.current.mutateAsync({ id: 'MMR-q1' });
    });
    expect(toast.warning).toHaveBeenCalledWith(
      expect.stringContaining('not told'),
      expect.objectContaining({ action: expect.objectContaining({ label: 'Retry' }) }),
    );
  });
});
