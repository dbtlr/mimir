import type { SeedLane, StatusWord } from '@mimir/contract';

import type { EngineSeedDetail } from '../api/browse-queries';
import { laneOf } from './seed-lanes';
import { STATUS_META } from './status';

/*
 * What a seed's page reads from the seed (ADR 0019, MMR-814 refinement): the
 * lane in words, the outcome its history recorded, and its timeline.
 */

/** One lifecycle move of a seed, as its detail read carries it. */
type SeedHistoryEntry = EngineSeedDetail['history'][number];

/** A seed's lane as its page names it; a settled seed names how it ended. */
export function seedLaneWord(seed: Pick<EngineSeedDetail, 'lifecycle' | 'readyToResolve'>): string {
  switch (laneOf(seed)) {
    case 'untriaged': {
      return 'Untriaged';
    }
    case 'ready': {
      return 'Ready to resolve';
    }
    case 'promoted': {
      return 'Promoted';
    }
    case 'parked': {
      return 'Parked';
    }
    default: {
      return seed.lifecycle === 'rejected' ? 'Rejected' : 'Resolved';
    }
  }
}

/** How a settled or parked seed stands: its lane, its word, when, and the reason its history gave. */
export type SeedOutcome = {
  lane: Extract<SeedLane, 'parked' | 'settled'>;
  word: string;
  at: Date;
  reason: string | null;
};

/** The reason a history entry carries, or null when it is blank. */
const reasonOf = (entry: SeedHistoryEntry | undefined): string | null => {
  const text = entry?.reason?.trim() ?? '';
  return text === '' ? null : text;
};

/**
 * The outcome banner's content: a settled seed's, and a parked seed's when its
 * park gave a reason (a park with none has no banner, as a task's has none).
 * It reads the last move into the seed's state; a settled seed whose history
 * lacks it still settles, dated by its last update.
 */
export function seedOutcome(seed: EngineSeedDetail): SeedOutcome | undefined {
  const lane = laneOf(seed);
  if (lane !== 'settled' && lane !== 'parked') {
    return undefined;
  }
  const entry = seed.history.findLast((e) => e.to === seed.lifecycle);
  const reason = reasonOf(entry);
  if (lane === 'parked' && reason === null) {
    return undefined;
  }
  return { at: entry?.at ?? seed.updatedAt, lane, reason, word: seedLaneWord(seed) };
}

/** A lifecycle's hue on the timeline's thread, the lane dots' (`SEED_LANE_DOT`). */
const MOVE_DOT: Record<string, string> = {
  new: 'bg-accent',
  parked: 'bg-status-parked',
  promoted: 'bg-ink-dim',
  rejected: 'bg-ink-faint',
  resolved: 'bg-ink-faint',
};

/** What a lifecycle move is called on the timeline. */
function moveLabel(entry: SeedHistoryEntry): string {
  switch (entry.to) {
    case 'new': {
      return entry.from === 'parked' ? 'Unparked' : 'Untriaged';
    }
    case 'parked': {
      return 'Parked';
    }
    case 'promoted': {
      return 'Promoted';
    }
    case 'rejected': {
      return 'Rejected';
    }
    case 'resolved': {
      return 'Resolved';
    }
    default: {
      return `Moved to ${entry.to ?? 'an unknown state'}`;
    }
  }
}

/** The store records a first promote as "promoted — spawned MMR-675". */
const PROMOTED_REASON = /^promoted — spawned (\S+)$/u;

/** One row of a seed's timeline. */
export type SeedTimelineRow = {
  key: string;
  at: Date;
  label: string;
  /** The task a promotion spawned, as its history names it. */
  became?: string;
  reason?: string;
  /** The row's dot fill on the thread. */
  dot: string;
};

/**
 * A seed's timeline, oldest first: its filing, then each lane change with its
 * reason. A promotion names the task it became instead of the store's own
 * wording of that.
 */
export function seedTimeline(seed: EngineSeedDetail): SeedTimelineRow[] {
  const filed: SeedTimelineRow = {
    at: seed.createdAt,
    dot: 'bg-ink-dim',
    key: 'filed',
    label: 'Filed',
  };
  return [
    filed,
    ...seed.history.map((entry, index) => {
      const reason = reasonOf(entry) ?? undefined;
      const became = entry.to === 'promoted' ? reason?.match(PROMOTED_REASON)?.[1] : undefined;
      return {
        at: entry.at,
        became,
        dot: MOVE_DOT[entry.to ?? ''] ?? 'bg-ink-dim',
        key: `move-${String(index)}`,
        label: moveLabel(entry),
        reason: became === undefined ? reason : undefined,
      };
    }),
  ];
}

/**
 * The outcome banner's "Became" line: how many tasks the seed spawned and
 * where they stand ("6 tasks, all done", "1 task, abandoned", "3 tasks, 1
 * done"). Until each task's read lands it counts them alone.
 */
export function becameSummary(statuses: readonly (StatusWord | undefined)[]): string {
  const count = `${String(statuses.length)} ${statuses.length === 1 ? 'task' : 'tasks'}`;
  const known = statuses.filter((status) => status !== undefined);
  const [first] = known;
  if (first === undefined || known.length < statuses.length) {
    return count;
  }
  if (known.every((status) => status === first)) {
    const word = STATUS_META[first].label.toLowerCase();
    return known.length === 1 ? `${count}, ${word}` : `${count}, all ${word}`;
  }
  const done = known.filter((status) => status === 'done').length;
  return `${count}, ${String(done)} done`;
}
