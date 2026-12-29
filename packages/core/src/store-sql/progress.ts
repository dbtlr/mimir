import type { Caller, WorkflowProgressRecord } from '@mimir/contract';
import type { Transaction } from 'kysely';

import { conflict, validation } from '../errors';
import { parseIdentity } from '../ids';
import type { StoreWriter } from '../store';
import { inProgressOrder, progressEntryFaults } from '../workflow/progress';
import { serializeOnBoard } from './archive-lock';
import { insertBatched } from './batch';
import type { StoreDialect } from './dialect';
import type { DB, Executor, WorkflowProgressTable } from './schema';

/**
 * The SQL store's progress of tasks and deliveries: one `workflow_progress` row per entry,
 * never changed. The Engine decides what an entry means; this keeps it as given.
 */

/** The column that names the subject, by the kind of its id. */
function subjectColumn(id: string): 'delivery' | 'task' {
  const kind = parseIdentity(id)?.kind;
  if (kind !== 'node' && kind !== 'delivery') {
    throw validation('progress belongs to a task or a delivery');
  }
  return kind === 'node' ? 'task' : 'delivery';
}

const toRecord = ({ delivery, task, ...row }: WorkflowProgressTable): WorkflowProgressRecord => ({
  ...row,
  id: task ?? delivery ?? '',
});

/** Every entry of one task or delivery, oldest first. */
export async function readProgress(ex: Executor, id: string): Promise<WorkflowProgressRecord[]> {
  const rows = await ex
    .selectFrom('workflow_progress')
    .selectAll()
    .where(subjectColumn(id), '=', id)
    .orderBy('number')
    .execute();
  return rows.map(toRecord);
}

/** Every entry as it stands, in the document's order. */
export async function exportProgress(ex: Executor): Promise<WorkflowProgressRecord[]> {
  const rows = await ex.selectFrom('workflow_progress').selectAll().execute();
  return inProgressOrder(rows.map(toRecord));
}

/** Write entries as they stand. Restore and a new entry persist the same rows. */
export async function insertProgressRecords(
  ex: Executor,
  dialect: StoreDialect,
  records: readonly WorkflowProgressRecord[],
): Promise<void> {
  await insertBatched(
    records.map(({ id, ...record }) => {
      const subject = subjectColumn(id);
      return {
        ...record,
        delivery: subject === 'delivery' ? id : null,
        task: subject === 'task' ? id : null,
      };
    }),
    dialect.maxParameters,
    (chunk) => ex.insertInto('workflow_progress').values(chunk).execute(),
  );
}

/** The project of a task or a delivery; undefined for any other record and for none. */
async function projectOf(ex: Executor, id: string): Promise<string | undefined> {
  const row =
    subjectColumn(id) === 'task'
      ? await ex
          .selectFrom('node')
          .select('project_key')
          .where('id', '=', id)
          .where('type', '=', 'task')
          .executeTakeFirst()
      : await ex
          .selectFrom('delivery')
          .select('project_key')
          .where('id', '=', id)
          .executeTakeFirst();
  return row?.project_key;
}

async function hasRevision(ex: Executor, project: string, revision: number): Promise<boolean> {
  const row = await ex
    .selectFrom('workflow_revision')
    .select('revision')
    .where('project_key', '=', project)
    .where('revision', '=', revision)
    .executeTakeFirst();
  return row !== undefined;
}

/** Refuse an entry that does not continue the ones the transaction sees. */
async function requireNext(
  ex: Executor,
  { id, number, request_id }: WorkflowProgressRecord,
): Promise<void> {
  const entries = ex.selectFrom('workflow_progress').where(subjectColumn(id), '=', id);
  const repeated = await entries
    .select('number')
    .where('request_id', '=', request_id)
    .executeTakeFirst();
  if (repeated !== undefined) {
    throw conflict(
      `${id} already has a progress entry for the request ${request_id}`,
      'read the progress again; nothing was recorded',
    );
  }
  const last = await entries.select('number').orderBy('number', 'desc').limit(1).executeTakeFirst();
  const held = last?.number ?? 0;
  if (number !== held + 1) {
    throw conflict(
      `${id} has ${String(held)} progress entries, so the next is ${String(held + 1)}, not ${String(number)}`,
      'read the progress again and compare it with the work before recording; nothing was recorded',
    );
  }
}

export function createProgressWriter(
  tx: Transaction<DB>,
  dialect: StoreDialect,
  caller: Caller | null,
): Pick<StoreWriter, 'insertProgress'> {
  return {
    async insertProgress(input) {
      if (caller === null) {
        throw validation('only a client the host has named can record progress');
      }
      await serializeOnBoard(tx, input.project);
      const record: WorkflowProgressRecord = { ...input, caller };
      const [fault] = progressEntryFaults(record, {
        hasRevision: await hasRevision(tx, record.project, record.settings_revision),
        subjectProject: await projectOf(tx, record.id),
      });
      if (fault !== undefined) {
        throw validation(fault, 'nothing was recorded');
      }
      await requireNext(tx, record);
      await insertProgressRecords(tx, dialect, [record]);
      return record;
    },
  };
}
