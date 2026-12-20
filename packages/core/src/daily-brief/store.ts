import type { BriefPiece, BriefView } from '@mimir/contract';

import { conflict } from '../errors';

/** The refusal for a save to a project whose brief switch is off. */
export function briefSwitchOff(key: string) {
  return conflict(
    `project ${key} has its brief switch off — no brief is saved`,
    `turn it on first: mimir update ${key} --briefed`,
  );
}

/** What a brief save takes: the run's project and model, the page time, and the writer's pieces. */
export type SaveBriefInput = {
  project: string;
  model: string;
  /** When the brief's packed page was read: an ISO-8601 UTC instant, not after the save. */
  pageReadAt: string;
  /** The save instant; the store's clock when absent. */
  savedAt?: string;
  pieces: readonly BriefPiece[];
};

/** A strip's window: inclusive ISO-8601 UTC instants at millisecond precision. */
export type ChangeWindow = { atOrAfter: string; atOrBefore: string };

/** What changed on a project within a window: the strip's three counts. */
export type BriefChangeCounts = { seeds: number; sessions: number; tasks: number };

/** The ids a brief cites, grouped by the table each names, as stored (`KEY-12`, `KEY-s3`). */
export type CitedIds = {
  node: string[];
  seed: string[];
  artifact: string[];
  delivery: string[];
  decision: string[];
};

/** A cited record an active project holds: its id, its kind, and its title (a decision's question). */
export type CitedRecordRow = {
  id: string;
  kind: 'initiative' | 'phase' | 'task' | 'seed' | 'artifact' | 'delivery' | 'decision';
  title: string;
};

/**
 * The brief slice: a project-anchored record with its own
 * `KEY-bN` id, returned in the contract's serialized {@link BriefView}. Storage
 * only: the content checks run before a save reaches it.
 */
export type BriefStore = {
  /**
   * Allocate the next brief and write it in one transaction. Refuses, in order:
   * an unknown project (not found), an archived project and a project whose
   * brief switch is off (conflicts), a page time after the save instant and an
   * exhausted counter (validation). A brief with no pieces is saved read. Only
   * the project's `last_brief_seq` is written, never its `updated_at`.
   */
  save: (input: SaveBriefInput) => Promise<BriefView>;
  load: (id: string) => Promise<BriefView | null>;
  /** The project's highest-sequence brief, or its highest below `belowSeq` when given. */
  latest: (project: string, belowSeq?: number) => Promise<BriefView | null>;
  /**
   * The project's tasks finished (`completed_at`), session summaries written,
   * and seeds filed (`created_at`) within the window. A window whose start is
   * after its end counts nothing.
   */
  changes: (project: string, window: ChangeWindow) => Promise<BriefChangeCounts>;
  /**
   * The cited ids that an active project holds now, with their kinds and
   * titles, in no order: one statement per kind, by id. An id whose project is
   * archived, or that names no record, is absent.
   */
  cited: (ids: CitedIds) => Promise<CitedRecordRow[]>;
  /**
   * For each active project, its newest brief that has pieces, while unread;
   * newest saved first, ties by id.
   */
  inbox: () => Promise<BriefView[]>;
  /**
   * The projects the morning's schedule writes a brief for (MMR-871), in key
   * order: the brief switch on, not archived, and either no brief yet or
   * activity the brief would see newer than the latest brief's page time.
   * That activity is the work tree (nodes, transitions, annotations, seeds,
   * artifacts, scratchpads), decisions, and deliveries with their history
   * and follow-ups. A write to the project row itself (its settings, its
   * switch) is not, and neither is a brief's save or its read mark.
   */
  due: () => Promise<string[]>;
  /**
   * Set the read mark once (a second call changes nothing); refuses while the project is archived.
   * The brief's open inbox entry, if it has one, is marked read in the same transaction.
   */
  markRead: (id: string, at?: string) => Promise<BriefView>;
};
