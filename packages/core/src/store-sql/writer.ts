import type { Caller } from '@mimir/contract';
import type { Transaction } from 'kysely';

import { conflict, invariant } from '../errors';
import { renderId } from '../ids';
import type { Artifact, Node, Project } from '../model';
import type { NewNodeRecord, NewProjectRecord, NewTransitionRecord, StoreWriter } from '../store';
import { now } from '../time';
import { createAgreementWriter } from './agreements';
import { insertChecklistItem, loadChecklist, settleChecklistItem } from './checklist';
import { appendMemberEvent } from './delivery-history';
import type { StoreDialect } from './dialect';
import { nextSeq } from './next-seq';
import { storedProse } from './prose';
import type { DB, NodeUpdate, ProjectUpdate } from './schema';
import { loadTaskStandings } from './task-checks';
import { workflowEnabled } from './workflow';
import { loadWorkingSet, toNode } from './working-set';

/**
 * The SQL store's `StoreWriter` (MMR-135) — the primitives a verb composes
 * inside one `transact`.
 *
 * Every method runs on the transaction itself, so "sees the transaction's own
 * in-flight state" comes free: read-your-writes is what a transaction already
 * gives. There is no accumulator, no overlay, and no drift replay.
 */

/** The columns a fresh node is born with — the defaults the seam implies. */
function newNodeRow(
  row: NewNodeRecord,
  id: string,
  seq: number,
  timestamp: string,
  dialect: StoreDialect,
) {
  const { bool } = dialect.codecs;
  const openEnded = row.open_ended ?? null;
  return {
    block_owner: null,
    branch: row.branch ?? null,
    completed_at: null,
    created_at: timestamp,
    delivery: row.delivery ?? null,
    description: row.description,
    external_ref: row.external_ref ?? null,
    // A task is born ungroomed; a container carries no grooming state.
    grooming: row.grooming ?? (row.type === 'task' ? ('not_groomed' as const) : null),
    harness: row.harness ?? null,
    // A task is born unheld; a container carries no hold axis at all.
    hold: row.hold ?? (row.type === 'task' ? ('none' as const) : null),
    hold_reason: null,
    host: row.host ?? null,
    id,
    lifecycle: row.lifecycle ?? null,
    next_present: bool.encode(false),
    next_text: null,
    open_ended: openEnded === null ? null : bool.encode(openEnded),
    parent_id: row.parent_id,
    priority: row.priority ?? null,
    project_key: row.project_id,
    rank: row.rank ?? null,
    seq,
    session: row.session ?? null,
    size: row.size ?? null,
    summary: row.summary ?? null,
    target: row.target ?? null,
    title: row.title,
    type: row.type,
    updated_at: timestamp,
    upstream: row.upstream ?? null,
    worker_harness: row.worker_harness ?? null,
    worker_session: row.worker_session ?? null,
  };
}

export function createSqlWriter(
  tx: Transaction<DB>,
  dialect: StoreDialect,
  caller: Caller | null,
): StoreWriter {
  const { bool, json } = dialect.codecs;

  const nodeExists = async (id: string): Promise<boolean> =>
    (await tx.selectFrom('node').select('id').where('id', '=', id).executeTakeFirst()) !==
    undefined;

  const projectExists = async (key: string): Promise<boolean> =>
    (await tx.selectFrom('project').select('key').where('key', '=', key).executeTakeFirst()) !==
    undefined;

  return {
    ...createAgreementWriter(tx, dialect, caller),
    appendDeliveryMember: (delivery, task, event) =>
      appendMemberEvent(tx, delivery, task, event, caller),
    async appendTransition(row: NewTransitionRecord) {
      // Fail loud on an unresolvable target rather than dropping the row: a lost
      // transition is lost History. Creation is not a transition.
      if (row.node_id != null) {
        if (!(await nodeExists(row.node_id))) {
          throw invariant('a transition targets a node absent from the snapshot');
        }
      } else if (row.project_id != null) {
        if (!(await projectExists(row.project_id))) {
          throw invariant('a transition targets a project absent from the snapshot');
        }
      } else {
        throw invariant('a transition targets neither a node nor a project');
      }
      await tx
        .insertInto('transition_log')
        .values({
          at: row.at,
          caller,
          from_value: row.from_value,
          // The resume-handle echo rides only the boundary rows that move them.
          handles: row.handles === undefined ? null : json.encode(row.handles),
          kind: row.kind,
          node_id: row.node_id ?? null,
          project_key: row.project_id ?? null,
          reason: row.reason ?? null,
          to_value: row.to_value,
        })
        .execute();
    },
    async deleteDependency(edge) {
      const deleted = await tx
        .deleteFrom('dependency')
        .where('node_id', '=', edge.node_id)
        .where('depends_on_node_id', '=', edge.depends_on_node_id)
        .executeTakeFirst();
      return (deleted.numDeletedRows ?? 0n) > 0n;
    },
    async deleteTags(entityType, entityId, tags) {
      if (tags.length === 0) {
        return 0;
      }
      const deleted = await tx
        .deleteFrom('tag')
        .where('entity_type', '=', entityType)
        .where('entity_id', '=', entityId)
        .where('tag', 'in', tags)
        .executeTakeFirst();
      return Number(deleted.numDeletedRows ?? 0n);
    },
    async insertAnnotation(row) {
      if (!(await nodeExists(row.node_id))) {
        throw invariant('an annotation targets a node absent from the snapshot');
      }
      await tx
        .insertInto('annotation')
        .values({ content: row.content, created_at: row.created_at, node_id: row.node_id })
        .execute();
    },
    insertChecklistItem: (row) => insertChecklistItem(tx, row),
    async insertDependency(edge) {
      await tx
        .insertInto('dependency')
        .values({ depends_on_node_id: edge.depends_on_node_id, node_id: edge.node_id })
        .onConflict((oc) => oc.doNothing())
        .execute();
    },
    async insertNode(row: NewNodeRecord): Promise<Node> {
      // The counter bump IS the allocation, inside this transaction:
      // read, refuse past int32, then write the next value.
      const project = await tx
        .selectFrom('project')
        .select('last_seq')
        .where('key', '=', row.project_id)
        .executeTakeFirst();
      if (project === undefined) {
        throw invariant('the project vanished mid-transaction');
      }
      const seq = nextSeq(project.last_seq, row.project_id, 'node');
      await tx
        .updateTable('project')
        .set({ last_seq: seq })
        .where('key', '=', row.project_id)
        .execute();
      const id = renderId({ key: row.project_id, seq });
      const values = newNodeRow(row, id, seq, now(), dialect);
      await tx.insertInto('node').values(values).execute();
      const tags = [...new Set(row.tags)];
      if (tags.length > 0) {
        await tx
          .insertInto('tag')
          .values(tags.map((tag) => ({ entity_id: id, entity_type: 'node' as const, tag })))
          .onConflict((oc) => oc.doNothing())
          .execute();
      }
      // The echo carries the description the caller passed, while the working
      // set reads it back as null — the prose is body-authoritative (MMR-162).
      return { ...toNode(values, dialect), description: row.description };
    },
    async insertProject(row: NewProjectRecord): Promise<Project> {
      const timestamp = now();
      const project: Project = {
        archived_at: null,
        briefed: false,
        created_at: timestamp,
        description: storedProse(row.description),
        key: row.key,
        name: row.name,
        pinned: false,
        remote: row.remote ?? null,
        updated_at: timestamp,
      };
      try {
        await tx
          .insertInto('project')
          .values({
            ...project,
            briefed: bool.encode(project.briefed),
            pinned: bool.encode(project.pinned),
          })
          .execute();
      } catch (error) {
        // The verb fences duplicates first; a RAW writer call reaches the key,
        // and must fail the way the verb does rather than as a driver error.
        if (dialect.isUniqueViolation(error)) {
          throw conflict(`project key already exists: ${row.key}`);
        }
        throw error;
      }
      const tags = [...new Set(row.tags)];
      if (tags.length > 0) {
        await tx
          .insertInto('tag')
          .values(tags.map((tag) => ({ entity_id: row.key, entity_type: 'project' as const, tag })))
          .onConflict((oc) => oc.doNothing())
          .execute();
      }
      return project;
    },
    async insertTag(row) {
      const inserted = await tx
        .insertInto('tag')
        .values({ entity_id: row.entity_id, entity_type: row.entity_type, tag: row.tag })
        .onConflict((oc) => oc.doNothing())
        .executeTakeFirst();
      return (inserted.numInsertedOrUpdatedRows ?? 0n) > 0n;
    },
    async listChildren(parentId) {
      const rows = await tx
        .selectFrom('node')
        .select('id')
        .where('parent_id', '=', parentId)
        .orderBy('seq')
        .execute();
      return rows.map((row) => row.id);
    },
    async listPrereqsOf(nodeId) {
      const rows = await tx
        .selectFrom('dependency')
        .select('depends_on_node_id')
        .where('node_id', '=', nodeId)
        .orderBy('depends_on_node_id')
        .execute();
      return rows.map((row) => row.depends_on_node_id);
    },
    async listRankedTasks(projectId) {
      const rows = await tx
        .selectFrom('node')
        .select(['id', 'rank', 'seq'])
        .where('project_key', '=', projectId)
        .where('rank', 'is not', null)
        .orderBy('rank')
        .orderBy('seq')
        .execute();
      return rows.flatMap((row) =>
        row.rank === null ? [] : [{ id: row.id, rank: row.rank, seq: row.seq }],
      );
    },
    async loadArtifact(id): Promise<Artifact | undefined> {
      const row = await tx
        .selectFrom('artifact')
        .selectAll()
        .where('id', '=', id)
        .executeTakeFirst();
      return row === undefined
        ? undefined
        : {
            content: row.content,
            created_at: row.created_at,
            id: row.id,
            project_id: row.project_key,
            seq: row.seq,
            title: row.title,
          };
    },
    loadChecklist: (task) => loadChecklist(tx, task),
    async loadDelivery(id) {
      const row = await tx
        .selectFrom('delivery')
        .select(['phase', 'lifecycle', 'project_key'])
        .where('id', '=', id)
        .executeTakeFirst();
      return row === undefined ? undefined : { ...row, key: row.project_key };
    },
    async loadNode(id) {
      const row = await tx.selectFrom('node').selectAll().where('id', '=', id).executeTakeFirst();
      return row === undefined ? undefined : toNode(row, dialect);
    },
    loadTaskStandings: (project, tasks) => loadTaskStandings(tx, dialect, project, tasks),
    loadWorkingSet: () => loadWorkingSet(tx, dialect),
    async provisionalDecisions(delivery) {
      const rows = await tx
        .selectFrom('decision')
        .select('id')
        .where('delivery', '=', delivery)
        .where('lifecycle', '=', 'provisional')
        .orderBy('seq')
        .execute();
      return rows.map((row) => row.id);
    },
    async readNextSection(entityType, entityId) {
      // The two `next_*` columns on the transaction itself: read-your-writes is
      // what the transaction already gives, so a section this same `transact`
      // wrote is here.
      const row = await (entityType === 'node'
        ? tx
            .selectFrom('node')
            .select(['next_present', 'next_text'])
            .where('id', '=', entityId)
            .executeTakeFirst()
        : tx
            .selectFrom('project')
            .select(['next_present', 'next_text'])
            .where('key', '=', entityId)
            .executeTakeFirst());
      return {
        present: row === undefined ? false : bool.decode(row.next_present),
        text: storedProse(row?.next_text),
      };
    },
    async rememberPickup(task, request_key, thread_id, label) {
      const values = { label, request_key, thread_id };
      await tx
        .insertInto('pickup_reservation')
        .values({ ...values, task })
        .onConflict((c) => c.column('task').doUpdateSet(values))
        .execute();
    },
    async setNextSection(entityType, entityId, write) {
      // Presence is DERIVED, never asserted by the caller (see
      // {@link NextSectionWrite}): a null text is absence, and any text is
      // presence.
      const values = { next_present: bool.encode(write.text !== null), next_text: write.text };
      const present =
        entityType === 'node' ? await nodeExists(entityId) : await projectExists(entityId);
      if (!present) {
        throw invariant('a ## Next write targets a record absent from the snapshot');
      }
      await (entityType === 'node'
        ? tx.updateTable('node').set(values).where('id', '=', entityId).execute()
        : tx.updateTable('project').set(values).where('key', '=', entityId).execute());
    },
    settleChecklistItem: (task, number, settle) => settleChecklistItem(tx, task, number, settle),
    async updateNode(id, patch) {
      if (!(await nodeExists(id))) {
        throw invariant('the record vanished mid-transaction');
      }
      const { open_ended: openEnded, ...rest } = patch;
      const columns: NodeUpdate = {
        ...rest,
        ...(openEnded === undefined
          ? {}
          : { open_ended: openEnded === null ? null : bool.encode(openEnded) }),
      };
      if (Object.keys(columns).length === 0) {
        return;
      }
      await tx.updateTable('node').set(columns).where('id', '=', id).execute();
    },
    async updateProject(key, patch) {
      if (!(await projectExists(key))) {
        throw invariant('the record vanished mid-transaction');
      }
      const { briefed, pinned, ...rest } = patch;
      const columns: ProjectUpdate = {
        ...rest,
        ...(briefed === undefined ? {} : { briefed: bool.encode(briefed) }),
        ...(pinned === undefined ? {} : { pinned: bool.encode(pinned) }),
      };
      if (Object.keys(columns).length === 0) {
        return;
      }
      await tx.updateTable('project').set(columns).where('key', '=', key).execute();
    },
    workflowEnabled: (project) => workflowEnabled(tx, dialect, project),
  };
}
