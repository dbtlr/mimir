import { describe, expect, it } from 'vitest';

import { byFinishedOrder, finishedAtOf } from '../lib/finished-order';
import { engineTask } from './node-fixtures';

const at = (iso: string) => new Date(iso);

describe('finished order', () => {
  it('files an abandoned row by its finishedAt, not its last change', () => {
    const abandoned = engineTask({
      finishedAt: at('2026-06-08T09:00:00.000Z'),
      status: 'abandoned',
      updatedAt: at('2026-06-05T09:00:00.000Z'),
    });
    expect(finishedAtOf(abandoned)).toEqual(at('2026-06-08T09:00:00.000Z'));
  });

  it('falls back to completedAt, then updatedAt, when finishedAt is absent', () => {
    expect(
      finishedAtOf(
        engineTask({
          completedAt: at('2026-06-02T00:00:00.000Z'),
          status: 'done',
          updatedAt: at('2026-06-03T00:00:00.000Z'),
        }),
      ),
    ).toEqual(at('2026-06-02T00:00:00.000Z'));
    expect(
      finishedAtOf(engineTask({ status: 'abandoned', updatedAt: at('2026-06-03T00:00:00.000Z') })),
    ).toEqual(at('2026-06-03T00:00:00.000Z'));
  });

  it('sorts a newer abandonment before an older done task', () => {
    const done = engineTask({
      completedAt: at('2026-06-01T00:00:00.000Z'),
      id: 'MMR-1',
      status: 'done',
    });
    const abandoned = engineTask({
      finishedAt: at('2026-06-02T00:00:00.000Z'),
      id: 'MMR-2',
      status: 'abandoned',
    });
    expect([done, abandoned].toSorted(byFinishedOrder).map((n) => n.id)).toEqual([
      'MMR-2',
      'MMR-1',
    ]);
  });

  it('breaks a tie by project key, then numeric seq', () => {
    const same = at('2026-06-01T00:00:00.000Z');
    const rows = ['MMR-10', 'MMR-2', 'AAA-9'].map((id) =>
      engineTask({ completedAt: same, id, status: 'done' }),
    );
    expect(rows.toSorted(byFinishedOrder).map((n) => n.id)).toEqual(['AAA-9', 'MMR-2', 'MMR-10']);
  });
});
