import type { Transaction } from 'kysely';

import { assertBoardActive } from '../archive-lock';
import type { DB, ProjectRow } from './schema';

/**
 * Hold a board's archive lock inside the write it guards (ADR 0015). The verbs
 * check the board first for their error; this read sits in the same transaction
 * as the write, so an archive that commits between that check and the write
 * cannot be overwritten. Every project-anchored store write (seed, delivery,
 * decision) takes the lock here. Returns the project row, so a write that
 * allocates a seq reads its counter from the same read.
 */
export async function lockActiveBoard(tx: Transaction<DB>, key: string): Promise<ProjectRow> {
  const project = await tx
    .selectFrom('project')
    .selectAll()
    .where('key', '=', key)
    .executeTakeFirst();
  assertBoardActive(project, key);
  return project;
}
