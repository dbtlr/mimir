import { describe, expect, it } from 'vitest';

import type { NowTask } from '../api/view-queries';
import { statusSince } from '../lib/home';
import { latestMoveFirst } from '../lib/scoped-work';

const started = new Date('2026-11-16T09:00:10.000Z');
const submitted = new Date('2026-11-16T09:00:20.000Z');

/** A Now row with only the fields these derivations read. */
const row = (id: string, status: string, submittedAt: Date | null) =>
  ({ startedAt: started, submittedAt, task: { id, status } }) as unknown as NowTask;

describe('statusSince', () => {
  it('reads a submitted row from its submit', () => {
    expect(statusSince(row('A', 'under_review', submitted))).toEqual(submitted);
  });

  // An imported submit time the store could not read comes back empty (MMR-841).
  it('gives no time for a submitted row whose submit time is empty, never its start', () => {
    expect(statusSince(row('A', 'staged', null))).toBeNull();
  });

  it('puts a row with no time after the rows that have one', () => {
    const rows = [row('A', 'under_review', null), row('B', 'under_review', submitted)];
    expect(latestMoveFirst(rows).map((r) => r.task.id)).toEqual(['B', 'A']);
  });
});
