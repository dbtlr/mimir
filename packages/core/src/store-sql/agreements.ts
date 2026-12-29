import { parseCaller } from '@mimir/contract';
import type { AgreementRecord, Caller } from '@mimir/contract';
import type { Transaction } from 'kysely';

import { ENDED_TASK_LIFECYCLES } from '../deliveries/membership';
import { isTerminalDelivery } from '../deliveries/store';
import { validation } from '../errors';
import { parseIdentity } from '../ids';
import type { Node } from '../model';
import type { AgreementReader, StoreWriter } from '../store';
import { serializeOnBoard } from './archive-lock';
import { inLists, insertBatched } from './batch';
import { membersOf } from './delivery-members';
import type { StoreDialect } from './dialect';
import { nextSeq } from './next-seq';
import { createProgressWriter, readProgress } from './progress';
import { storedProse } from './prose';
import type { DB, Executor } from './schema';
import { readWorkflow } from './workflow';
import { toNode, toProject } from './working-set';

/** versionsOf hashes JSON. Keep the same key order on writes, reads and restored boards. */
function agreementRecord(row: DB['agreement']): AgreementRecord {
  // eslint-disable-next-line sort-keys -- Preserve the SQL column order used for existing version tokens.
  return {
    project: row.project,
    number: row.number,
    at: row.at,
    caller: row.caller,
    action: row.action,
    reply: row.reply,
    summary: row.summary,
    terms: row.terms,
    target: row.target,
    method: row.method,
    merge_by: row.merge_by,
    delivery: row.delivery,
    time_cap_minutes: row.time_cap_minutes,
    ...(row.member_only === null ? {} : { member_only: row.member_only }),
    members: [],
  };
}

/** A standalone answer can match an uncapped reservation of that task alone.
 * Never use it to replace a group answer for another set or a past delivery. */
function soleMember(ex: Executor, delivery: string) {
  return ex
    .selectFrom('node as n')
    .innerJoin('delivery as d', 'd.id', 'n.delivery')
    .select((eb) => eb.fn.min('n.id').as('id'))
    .where('n.delivery', '=', delivery)
    .where('n.lifecycle', 'not in', ENDED_TASK_LIFECYCLES)
    .where('d.time_cap_minutes', 'is', null)
    .where('d.lifecycle', 'not in', ['landed', 'abandoned'])
    .groupBy('n.delivery')
    .having((eb) => eb.fn.countAll(), '=', 1);
}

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
    const ref = parseIdentity(id);
    if (!ref || (ref.kind !== 'delivery' && ref.kind !== 'node')) {
      throw validation('expected a task or delivery');
    }
    query = query.where('a.project', '=', ref.key);
    const throughMember = ex
      .selectFrom('agreement_member as link')
      .select('link.number')
      .where('link.superseded', '=', dialect.codecs.bool.encode(false))
      .where('link.project', '=', ref.key);
    if (ref.kind === 'node') {
      query = query.where('a.number', 'in', throughMember.where('link.id', '=', id));
    } else {
      // An answer without a delivery can precede reservation. A former
      // member links its earlier answers, never a new group after it left.
      const linked = throughMember.innerJoin('node as n', 'n.id', 'link.id');
      // A finished delivery has no live members and a reopened task loses its
      // delivery pointer. The milestones keep the exact answers used at readiness.
      const milestones = ex
        .selectFrom('delivery_history as ready')
        .innerJoin('delivery as d', 'd.id', 'ready.delivery_id')
        .where('ready.delivery_id', '=', id)
        .where('ready.agreement_number', 'is not', null)
        .where('d.lifecycle', 'in', ['landed', 'abandoned']);
      const last = milestones.select('ready.agreement_number').orderBy('ready.id', 'desc').limit(1);
      // A standalone amendment can still arrive after readiness. Recover its
      // members from that milestone, independent of today's task pointers.
      const approvedMembers = ex
        .selectFrom('agreement_member as approved')
        .select('approved.id')
        .where('approved.project', '=', ref.key)
        .where('approved.number', '=', last);
      // A shared task alone cannot associate a different shipment. Compare
      // both directions so neither a subset nor a superset can take its place.
      const matching = ex
        .selectFrom('agreement as candidate')
        .innerJoin('agreement as original', 'original.project', 'candidate.project')
        .select('candidate.number')
        .where('candidate.project', '=', ref.key)
        .where('original.number', '=', last)
        .whereRef('candidate.terms', '=', 'original.terms')
        .whereRef('candidate.target', '=', 'original.target')
        .whereRef('candidate.method', '=', 'original.method')
        .whereRef('candidate.time_cap_minutes', 'is not distinct from', 'original.time_cap_minutes')
        .where((eb) => {
          const members = eb
            .selectFrom('agreement_member as m')
            .select('m.id')
            .whereRef('m.project', '=', 'candidate.project')
            .whereRef('m.number', '=', 'candidate.number');
          return eb.and([
            eb.not(eb.exists(members.where('m.id', 'not in', approvedMembers))),
            eb.not(
              eb.exists(
                eb
                  .selectFrom('agreement_member as prior')
                  .select('prior.id')
                  .whereRef('prior.project', '=', 'original.project')
                  .whereRef('prior.number', '=', 'original.number')
                  .where('prior.id', 'not in', members),
              ),
            ),
          ]);
        });
      const through = ex
        .selectFrom('delivery_history as ended')
        .select('ended.agreement_through')
        .where('ended.delivery_id', '=', id)
        .where('ended.agreement_through', 'is not', null)
        .orderBy('ended.id', 'desc')
        .limit(1);
      query = query.where((eb) =>
        eb.or([
          eb('a.delivery', '=', id),
          eb('a.number', 'in', milestones.select('ready.agreement_number')),
          eb.and([
            eb('a.delivery', 'is', null),
            eb('a.number', '>', last),
            eb('a.number', '<=', through),
            eb.or([
              eb.exists(matching.where('candidate.number', '=', eb.ref('a.number'))),
              eb('a.member_only', 'in', approvedMembers),
            ]),
          ]),
          eb.and([
            eb('a.delivery', 'is', null),
            // Land leaves the pointer in place until reopen. It cannot link a
            // subsequent standalone answer to this finished delivery.
            eb('a.number', '<=', eb.fn.coalesce(last, eb.ref('a.number'))),
            eb.exists(
              linked
                .where('link.number', '=', eb.ref('a.number'))
                .where((member) =>
                  member.or([
                    member('n.delivery', '=', id),
                    member.exists(
                      member
                        .selectFrom('delivery_history as h')
                        .select('h.id')
                        .where('h.delivery_id', '=', id)
                        .whereRef('h.task', '=', 'link.id')
                        .where('h.kind', '=', 'member')
                        .where('h.to_value', '=', 'left')
                        .where('h.at', '>', eb.ref('a.at')),
                    ),
                  ]),
                ),
            ),
            eb.or([
              eb('a.time_cap_minutes', 'is not', null),
              eb('a.number', 'in', throughMember.where('link.id', 'in', soleMember(ex, id))),
              eb.exists(
                eb
                  .selectFrom('agreement_member as m')
                  .select('m.number')
                  .whereRef('m.project', '=', 'a.project')
                  .whereRef('m.number', '=', 'a.number')
                  .where('m.position', '=', 2),
              ),
            ]),
          ]),
        ]),
      );
    }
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
    .select(['m.id', 'm.title', 'm.description', 'm.authorized', 'm.superseded'])
    .orderBy('a.project')
    .orderBy('a.number', selection === undefined ? 'asc' : 'desc')
    .orderBy('m.position')
    .execute();
  const out: AgreementRecord[] = [];
  let current: AgreementRecord | undefined;
  for (const { id: task, title, description, authorized, superseded, ...record } of rows) {
    if (current?.number !== record.number || current.project !== record.project) {
      current = agreementRecord(record);
      out.push(current);
    }
    if (task !== null && title !== null && authorized !== null) {
      current.members.push({
        authorized: dialect.codecs.bool.decode(authorized),
        description,
        id: task,
        ...(superseded !== null && dialect.codecs.bool.decode(superseded)
          ? { superseded: true as const }
          : {}),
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
        .select(['project_key as key', 'agreement', 'time_cap_minutes', 'lifecycle', 'title'])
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
      // A task can inherit a phase or initiative edge. A prerequisite
      // container in turn stands for the group members below it.
      const descendants = new Map<string, Set<string>>();
      for (const chunk of inLists([...new Set(ids)], dialect.maxParameters)) {
        const rows = await ex
          .selectFrom('node as task')
          .leftJoin('node as parent', 'parent.id', 'task.parent_id')
          .select(['task.id', 'task.parent_id', 'parent.parent_id as grandparent'])
          .where('task.id', 'in', chunk)
          .execute();
        for (const row of rows) {
          for (const ancestor of [row.id, row.parent_id, row.grandparent]) {
            if (ancestor !== null) {
              const group = descendants.get(ancestor) ?? new Set<string>();
              group.add(row.id);
              descendants.set(ancestor, group);
            }
          }
        }
      }
      const edges: { from: string; to: string }[] = [];
      for (const chunk of inLists([...descendants.keys()], dialect.maxParameters)) {
        const rows = await ex
          .selectFrom('dependency')
          .select(['node_id as from', 'depends_on_node_id as to'])
          .where('node_id', 'in', chunk)
          .orderBy('node_id')
          .orderBy('depends_on_node_id')
          .execute();
        for (const row of rows) {
          for (const from of descendants.get(row.from) ?? []) {
            for (const to of descendants.get(row.to) ?? []) {
              if (from !== to) {
                edges.push({ from, to });
              }
            }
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
          .where('superseded', '=', dialect.codecs.bool.encode(false))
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
    pickupNotes: (id) =>
      ex
        .selectFrom('annotation')
        .select(['content', 'created_at'])
        .where('node_id', '=', id)
        .orderBy('id', 'desc')
        .execute(),
    pickupReservation: (id, key) =>
      ex
        .selectFrom('pickup_reservation')
        .select(['thread_id as threadId', 'label'])
        .where('task', '=', id)
        .where('request_key', '=', key)
        .executeTakeFirst(),
    async pickupWorkflow(project) {
      const activation = await ex
        .selectFrom('workflow_activation')
        .select(['enabled', 'generation'])
        .where('project_key', '=', project)
        .executeTakeFirst();
      if (!activation || !dialect.codecs.bool.decode(activation.enabled)) {
        return undefined;
      }
      return {
        generation: activation.generation,
        workflow: await readWorkflow(ex, dialect, project),
      };
    },
    progressHistory: (id) => readProgress(ex, id),
    progressWorkflow: (project, revision) =>
      readWorkflow(ex, dialect, project, revision === undefined ? {} : { revision }),
  };
}

/** Both restore and a new answer persist the same rows. Only restore supplies its own caller and number. */
export async function insertAgreements(
  ex: Executor,
  dialect: StoreDialect,
  records: readonly AgreementRecord[],
): Promise<void> {
  await insertBatched(
    records.map(({ members: _members, ...record }) => ({
      ...record,
      member_only: record.member_only ?? null,
    })),
    dialect.maxParameters,
    (chunk) => ex.insertInto('agreement').values(chunk).execute(),
  );
  const members = records.flatMap(({ project, number, members: tasks }) =>
    tasks.map(({ authorized, superseded, ...task }, index) => ({
      ...task,
      authorized: dialect.codecs.bool.encode(authorized),
      number,
      position: index + 1,
      project,
      superseded: dialect.codecs.bool.encode(superseded === true),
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
): AgreementReader & Pick<StoreWriter, 'insertAgreement' | 'insertProgress'> {
  return {
    ...createAgreementReader(tx, dialect),
    ...createProgressWriter(tx, dialect, caller),
    async insertAgreement(input) {
      if (caller === null || (caller !== 'console' && parseCaller(caller)?.kind !== 'device')) {
        throw validation('only a paired device or the console can record an agreement');
      }
      await serializeOnBoard(tx, input.project);
      const last = await tx
        .selectFrom('agreement')
        .select('number')
        .where('project', '=', input.project)
        .orderBy('number', 'desc')
        .limit(1)
        .executeTakeFirst();
      const record = agreementRecord({
        ...input,
        caller,
        member_only: input.member_only ?? null,
        number: nextSeq(last?.number ?? 0, input.project, 'agreement'),
      });
      record.members = input.members.map(({ authorized, description, id, title, superseded }) => ({
        authorized,
        description,
        id,
        ...(superseded ? { superseded } : {}),
        title,
      }));
      await insertAgreements(tx, dialect, [record]);
      return record;
    },
  };
}
