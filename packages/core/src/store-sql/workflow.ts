import { storedWorkflowSettings } from '@mimir/contract';
import type { Caller } from '@mimir/contract';
import type { Kysely, Selectable } from 'kysely';

import type { ExportedWorkflowRevision } from '../export';
import type {
  StoredWorkflow,
  WorkflowReadOptions,
  WorkflowRevision,
  WorkflowStore,
} from '../workflow/store';
import { lockActiveBoard } from './archive-lock';
import { insertBatched } from './batch';
import type { StoreDialect } from './dialect';
import { replayingLostClaims } from './guidance';
import type { DB, Executor, WorkflowRevisionTable } from './schema';

/**
 * The SQL store's workflow slice: one `workflow_revision` row per save, never changed, and
 * whether the project's workflow is on.
 */

const toRevision = (
  dialect: StoreDialect,
  { revision, saved_at, settings }: Selectable<WorkflowRevisionTable>,
): WorkflowRevision => ({
  revision,
  saved_at,
  settings: dialect.codecs.json.decode(settings),
});

/** Whether a project's workflow is on, as the caller's transaction sees it. No row is off. */
export async function workflowEnabled(
  ex: Executor,
  dialect: StoreDialect,
  project: string,
): Promise<boolean> {
  const row = await ex
    .selectFrom('workflow_activation')
    .select('enabled')
    .where('project_key', '=', project)
    .executeTakeFirst();
  return row !== undefined && dialect.codecs.bool.decode(row.enabled);
}

export async function readWorkflow(
  ex: Executor,
  dialect: StoreDialect,
  project: string,
  { history = false, revision }: WorkflowReadOptions = {},
): Promise<StoredWorkflow> {
  const saved = await ex
    .selectFrom('workflow_revision')
    .select(['revision', 'saved_at'])
    .where('project_key', '=', project)
    .orderBy('revision', 'desc')
    .execute();
  const latest = saved[0]?.revision ?? 0;
  const row = await ex
    .selectFrom('workflow_revision')
    .selectAll()
    .where('project_key', '=', project)
    .where('revision', '=', revision ?? latest)
    .executeTakeFirst();
  return {
    enabled: await workflowEnabled(ex, dialect, project),
    latest,
    shown: row === undefined ? undefined : toRevision(dialect, row),
    ...(history ? { history: saved } : {}),
  };
}

export function createSqlWorkflowStore(
  db: Kysely<DB>,
  dialect: StoreDialect,
  caller: Caller | null,
): WorkflowStore {
  return {
    caller,
    read: (project, options) =>
      dialect.snapshot(db, async (tx) => {
        const active = await tx
          .selectFrom('project')
          .select('key')
          .where('key', '=', project)
          .where('archived_at', 'is', null)
          .executeTakeFirst();
        return active === undefined ? undefined : readWorkflow(tx, dialect, project, options);
      }),
    // Two saves over one revision both take the next number: the loser runs again, and is stale.
    write: (project, fn) =>
      replayingLostClaims(dialect, () =>
        dialect.write(db, async (tx) => {
          await lockActiveBoard(tx, project);
          return fn({
            insert: async (row) => {
              await insertExportedWorkflow(tx, dialect, [{ ...row, project_key: project }]);
            },
            read: (options) => readWorkflow(tx, dialect, project, options),
          });
        }),
      ),
  };
}

/** Every saved revision as it stands, by project key, then revision. */
export async function exportWorkflow(
  ex: Executor,
  dialect: StoreDialect,
): Promise<ExportedWorkflowRevision[]> {
  const rows = await ex
    .selectFrom('workflow_revision')
    .selectAll()
    .orderBy('project_key')
    .orderBy('revision')
    .execute();
  return rows.map((row) =>
    Object.assign(toRevision(dialect, row), { project_key: row.project_key }),
  );
}

/** Write revisions whose settings are whole, as a save stores them. */
export async function insertExportedWorkflow(
  ex: Executor,
  dialect: StoreDialect,
  revisions: readonly ExportedWorkflowRevision[],
): Promise<void> {
  await insertBatched(
    revisions.map(({ settings, ...row }) => ({
      ...row,
      settings: dialect.codecs.json.encode(storedWorkflowSettings(settings)),
    })),
    dialect.maxParameters,
    (chunk) => ex.insertInto('workflow_revision').values(chunk).execute(),
  );
}
