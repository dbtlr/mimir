import { sql } from 'kysely';
import type { Kysely } from 'kysely';

import type { DB } from '../store-sql/schema';

/**
 * Turn a project's workflow on behind the Engine, which has no way to do it yet. A project
 * is off without this. `true` is a SQL literal, so one fixture serves either database.
 */
export async function enableWorkflowForTest(db: Kysely<DB>, project: string): Promise<void> {
  await sql`insert into workflow_activation (project_key, enabled, generation)
    values (${project}, true, 1)`.execute(db);
}
