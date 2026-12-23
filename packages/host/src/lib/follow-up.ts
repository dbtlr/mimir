import { SEED_LIFECYCLE_VALUES } from '@mimir/contract';
import type { NodeRef, SeedLifecycle } from '@mimir/contract';

import { nodeLink, seedLink } from './record-url';
import { seedLaneWord } from './seed-page';
import { capitalized } from './sentence-case';
import { STATE_MARKS, seedState, statusMark } from './state-marks';
import type { StateMark } from './state-marks';
import { STATUS_META, isStatusWord } from './status';

/*
 * A task or seed another record links as the work that follows it: a
 * delivery's follow-ups and a guidance change's. The link carries one status
 * word, a task's derived status or a seed's lifecycle, and the two share
 * words (new, parked), so the ID says which it is.
 */

/** Whether a linked record is a seed, by its ID, rather than a task. */
export const isSeedRef = (id: string): boolean => /-s\d+$/u.test(id);

const isSeedLifecycle = (word: string): word is SeedLifecycle =>
  SEED_LIFECYCLE_VALUES.some((lifecycle) => lifecycle === word);

/** A follow-up as a relation row takes it: its page, and its state as a task's status or a seed's lane. */
export type FollowUpRow = {
  refNode: NodeRef;
  to: ReturnType<typeof nodeLink> | ReturnType<typeof seedLink>;
  mark?: StateMark;
  word?: string;
};

/**
 * Reads a follow-up's row. A seed takes its lane in the seed page's words
 * ("Untriaged", not "New") with its mark; the link carries no
 * ready-to-resolve verdict, so a promoted seed reads Promoted.
 */
export function followUpRow({
  id,
  status,
  title,
}: {
  id: string;
  status: string;
  title: string;
}): FollowUpRow {
  if (!isSeedRef(id)) {
    return isStatusWord(status)
      ? {
          mark: statusMark(status),
          refNode: { id, status, title },
          to: nodeLink(id),
          word: STATUS_META[status].label,
        }
      : { refNode: { id, title }, to: nodeLink(id) };
  }
  if (!isSeedLifecycle(status)) {
    return { refNode: { id, title }, to: seedLink(id), word: capitalized(status) };
  }
  const standing = { lifecycle: status, readyToResolve: false };
  return {
    mark: STATE_MARKS.seed[seedState(standing)],
    refNode: { id, title },
    to: seedLink(id),
    word: seedLaneWord(standing),
  };
}
