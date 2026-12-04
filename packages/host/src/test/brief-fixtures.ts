import type { BriefPiece } from '@mimir/contract';

import type { InboxBrief } from '../api/brief-queries';

/*
 * Briefs as the Engine returns them (ADR 0048), for the inbox's tests and the
 * e2e harness pages, which cannot load vitest.
 */

/** A piece that only asks for attention. */
function piece(n: number): BriefPiece {
  return {
    action_prompt: null,
    action_statement: null,
    brief: `What piece ${String(n)} says.`,
    related_records: [],
    theme: 'momentum',
    title: `Piece ${String(n)}`,
  };
}

/** An unread brief: `KEY-bN` with `pieces` pieces, saved at `savedAt`. */
export function inboxBrief(
  id: string,
  { pieces = 3, savedAt = new Date('2026-12-04T12:02:00.000Z') } = {},
): InboxBrief {
  const [key = '', seq = ''] = id.split('-b');
  return {
    id,
    model: 'writer-1',
    page_read_at: new Date(savedAt.getTime() - 180_000),
    pieces: Array.from({ length: pieces }, (_, i) => piece(i + 1)),
    project_key: key,
    read_at: null,
    saved_at: savedAt,
    seq: Number(seq),
  };
}
