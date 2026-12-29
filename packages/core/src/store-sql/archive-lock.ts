import type { Transaction } from 'kysely';

import { assertBoardActive } from '../archive-lock';
import type { DB, ProjectRow } from './schema';

/**
 * Hold a board's archive lock inside the write it guards. The verbs
 * check the board first for their error; this read sits in the same transaction
 * as the write, so an archive that commits between that check and the write is
 * seen and refused. An archive that commits while the write runs is ordered
 * after it: SQLite's write lock (`BEGIN IMMEDIATE`) keeps the archive out until
 * the write commits, and Postgres's serializable write orders the write before
 * the archive, which only writes the project row this read took. No row lock
 * is needed. The seed, delivery, and decision store writes take the lock here.
 * Returns the project row, so a write that allocates a seq reads its counter
 * from the same read.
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

/**
 * Hold the board as {@link lockActiveBoard} does, and force every write that calls this onto the
 * one project row, without changing the project's stamp. PostgreSQL then replays the whole
 * transaction that loses, with the checks it made before this call. SQLite already holds the
 * write lock.
 */
export async function serializeOnBoard(tx: Transaction<DB>, key: string): Promise<void> {
  const project = await lockActiveBoard(tx, key);
  await tx
    .updateTable('project')
    .set({ updated_at: project.updated_at })
    .where('key', '=', key)
    .execute();
}
