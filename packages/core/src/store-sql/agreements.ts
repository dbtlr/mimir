import { parseCaller } from '@mimir/contract';
import type { AgreementRecord, Caller } from '@mimir/contract';
import type { Transaction } from 'kysely';

import { isTerminalDelivery } from '../deliveries/store';
import { validation } from '../errors';
import { parseId } from '../ids';
import type { Node } from '../model';
import type { AgreementReader, StoreWriter } from '../store';
import { lockActiveBoard } from './archive-lock';
import { inLists, insertBatched } from './batch';
import { membersOf } from './delivery-members';
import type { StoreDialect } from './dialect';
import { nextSeq } from './next-seq';
import { storedProse } from './prose';
import type { DB, Executor } from './schema';
import { toNode, toProject } from './working-set';

/** A task and its delivery each have an index into the same ordered history. Export reads it all. */
export async function readAgreements(
  ex: Executor,
  dialect: StoreDialect,
  selection?: { id: string; latest: boolean } | { project: string; numbers: number[] },
): Promise<AgreementRecord[]> {
  let query = ex.selectFrom('agreement as a');
  if (selection && 'numbers' in selection) {
    query = query
      .where('a.project', '=', selection.project)
      .where('a.number', 'in', selection.numbers);
  } else if (selection) {
    const { id } = selection;
    const task = parseId(id);
    query =
      task === null
        ? query.where('a.delivery', '=', id)
        : query
            .where('a.project', '=', task.key)
            .where(
              'a.number',
              'in',
              ex.selectFrom('agreement_member').select('number').where('id', '=', id),
            );
    if (selection.latest) {
      query = query.orderBy('a.number', 'desc').limit(1);
    }
  }
  const rows = await ex
    .selectFrom(query.selectAll().as('a'))
    .leftJoin('agreement_member as m', (on) =>
      on.onRef('m.project', '=', 'a.project').onRef('m.number', '=', 'a.number'),
    )
    .selectAll('a')
    .select(['m.id', 'm.title', 'm.description', 'm.authorized'])
    .orderBy('a.project')
    .orderBy('a.number', selection === undefined ? 'asc' : 'desc')
    .orderBy('m.position')
    .execute();
  const out: AgreementRecord[] = [];
  let current: AgreementRecord | undefined;
  for (const { id: task, title, description, authorized, ...record } of rows) {
    if (current?.number !== record.number || current.project !== record.project) {
      current = { ...record, members: [] };
      out.push(current);
    }
    if (task !== null && title !== null && authorized !== null) {
      current.members.push({
        authorized: dialect.codecs.bool.decode(authorized),
        description,
        id: task,
        title,
      });
    }
  }
  return out;
}

export function createAgreementReader(ex: Executor, dialect: StoreDialect): AgreementReader {
  return {
    async agreementDelivery(id) {
      const row = await ex
        .selectFrom('delivery')
        .select(['project_key as key', 'agreement', 'time_cap_minutes', 'lifecycle'])
        .where('id', '=', id)
        .executeTakeFirst();
      if (row === undefined) {
        return undefined;
      }
      const members = isTerminalDelivery(row.lifecycle)
        ? []
        : ((await membersOf(ex, dialect, [id])).get(id) ?? []);
      return { ...row, members };
    },
    async agreementDependencies(ids) {
      const members = new Set(ids);
      const edges: { from: string; to: string }[] = [];
      for (const chunk of inLists([...members], dialect.maxParameters)) {
        const rows = await ex
          .selectFrom('dependency')
          .select(['node_id as from', 'depends_on_node_id as to'])
          .where('node_id', 'in', chunk)
          .orderBy('node_id')
          .orderBy('depends_on_node_id')
          .execute();
        for (const row of rows) {
          if (members.has(row.to)) {
            edges.push(row);
          }
        }
      }
      return edges;
    },
    agreementHistory: (id, history) =>
      readAgreements(ex, dialect, { id, latest: history === 'latest' }),
    async agreementLatest(ids) {
      // Fetch the agreement once even for a group that spans several IN lists.
      const matched: { id: string; project: string; number: number }[] = [];
      for (const chunk of inLists([...new Set(ids)], dialect.maxParameters)) {
        const rows = await ex
          .selectFrom('agreement_member')
          .select(['id', 'project', (eb) => eb.fn.max<number>('number').as('number')])
          .where('id', 'in', chunk)
          .groupBy(['id', 'project'])
          .execute();
        matched.push(...rows);
      }
      const latest = new Map<string, AgreementRecord>();
      for (const [project, rows] of Map.groupBy(matched, (row) => row.project)) {
        const tasks = Map.groupBy(rows, (row) => row.number);
        for (const numbers of inLists([...tasks.keys()], dialect.maxParameters)) {
          for (const record of await readAgreements(ex, dialect, { numbers, project })) {
            for (const row of tasks.get(record.number) ?? []) {
              latest.set(row.id, record);
            }
          }
        }
      }
      return latest;
    },
    async agreementTasks(ids) {
      const nodes: Node[] = [];
      for (const chunk of inLists([...new Set(ids)], dialect.maxParameters)) {
        const rows = await ex.selectFrom('node').selectAll().where('id', 'in', chunk).execute();
        for (const row of rows) {
          nodes.push({ ...toNode(row, dialect), description: storedProse(row.description) });
        }
      }
      return nodes;
    },
    async loadProject(key) {
      const row = await ex
        .selectFrom('project')
        .selectAll()
        .where('key', '=', key)
        .executeTakeFirst();
      return row === undefined ? undefined : toProject(row, dialect);
    },
  };
}

/** Both restore and a new answer persist the same rows. Only restore supplies its own caller and number. */
export async function insertAgreements(
  ex: Executor,
  dialect: StoreDialect,
  records: readonly AgreementRecord[],
): Promise<void> {
  await insertBatched(
    records.map(({ members: _members, ...record }) => record),
    dialect.maxParameters,
    (chunk) => ex.insertInto('agreement').values(chunk).execute(),
  );
  const members = records.flatMap(({ project, number, members: tasks }) =>
    tasks.map(({ authorized, ...task }, index) => ({
      ...task,
      authorized: dialect.codecs.bool.encode(authorized),
      number,
      position: index + 1,
      project,
    })),
  );
  await insertBatched(members, dialect.maxParameters, (chunk) =>
    ex.insertInto('agreement_member').values(chunk).execute(),
  );
}

export function createAgreementWriter(
  tx: Transaction<DB>,
  dialect: StoreDialect,
  caller: Caller | null,
): AgreementReader & Pick<StoreWriter, 'insertAgreement'> {
  return {
    ...createAgreementReader(tx, dialect),
    async insertAgreement(input) {
      if (caller === null || (caller !== 'console' && parseCaller(caller)?.kind !== 'device')) {
        throw validation('only a paired device or the console can record an agreement');
      }
      // Force competing writers onto one project row without changing the project stamp.
      // PostgreSQL replays the losing serializable transaction, including its version checks.
      // SQLite already holds the write lock.
      const project = await lockActiveBoard(tx, input.project);
      await tx
        .updateTable('project')
        .set({ updated_at: project.updated_at })
        .where('key', '=', input.project)
        .execute();
      const last = await tx
        .selectFrom('agreement')
        .select('number')
        .where('project', '=', input.project)
        .orderBy('number', 'desc')
        .limit(1)
        .executeTakeFirst();
      const record = {
        ...input,
        caller,
        number: nextSeq(last?.number ?? 0, input.project, 'agreement'),
      };
      await insertAgreements(tx, dialect, [record]);
      return record;
    },
  };
}
