// Shared test seam module, not a test body.
// oxlint-disable vitest/require-hook
import { MimirError } from '@mimir/contract';
import type { TaskPickup } from '@mimir/contract';

import { answerPickup, pickup } from '../api/fns/pickup';

/*
 * A task's pickup served from one live board. A test file mocks the module
 * first, `vi.mock('../api/fns/pickup')`, then calls `servePickup`. An answer
 * over the version the board holds is recorded as the host records it; one
 * over another is refused.
 */
export function servePickup(
  first: TaskPickup | null,
  recorded: (action: 'approve' | 'approve_and_start' | 'authorize') => TaskPickup = () => {
    throw new Error('this case records no answer');
  },
): { now: TaskPickup | null } {
  const board = { now: first };
  vi.mocked(pickup).mockImplementation(async () => board.now);
  vi.mocked(answerPickup).mockImplementation(async ({ data }) => {
    if (board.now?.version !== data.version) {
      throw new MimirError('conflict', `${data.id} changed before pickup`);
    }
    board.now = recorded(data.action);
    return board.now;
  });
  return board;
}
