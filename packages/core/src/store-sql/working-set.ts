import { readBlockOwner } from '../block-owner';
import { holdsNoHold, RELEASED_HOLD } from '../hold-release';
import type { Dependency, Node, Project } from '../model';
import type { NodeTag, WorkingSet } from '../store';
import type { StoreDialect } from './dialect';
import { storedProse } from './prose';
import type { Executor, NodeRow, ProjectRow } from './schema';
import { loadLatestChecks, loadSettledRules } from './task-checks';

/**
 * The bulk read path — the projections every derivation view
 * starts from, as SQL.
 *
 * The read is the rows: the relational schema forbids an orphan, a dangling
 * edge, and a duplicate identity with a key or a foreign key, so there is
 * nothing to filter out on the way in.
 */

/** The node columns the working set projects; `description` rides bodySections. */
export function toNode(row: NodeRow, dialect: StoreDialect): Node {
  // A terminal task has no hold (MMR-616). A done or abandoned row that still
  // carries one comes from a process that started before migration 0011 ran
  // (the schema gate runs once per process), so it reads unheld.
  const released = holdsNoHold(row.lifecycle);
  const hold = released ? RELEASED_HOLD.hold : row.hold;
  return {
    // Empty unless the hold is `blocked`. A blocked row with NULL here comes
    // from a process that started before migration 0003 ran (the schema gate
    // runs once per process), so the owner derives by the same rule the
    // migration backfilled with.
    block_owner: readBlockOwner(hold, row.block_owner, row.upstream),
    branch: row.branch,
    completed_at: row.completed_at,
    created_at: row.created_at,
    // Body-authoritative since MMR-162: the working set leaves it null and the
    // prose is read on demand through `bodySections.readDescription`.
    delivery: row.delivery,
    description: null,
    external_ref: row.external_ref,
    // A task row can carry NULL grooming when a binary that predates migration
    // 0002 inserted it after the upgrade (a shared Postgres store); it reads as
    // `not_groomed`, the same default a new task is born with. Containers stay null.
    grooming: row.grooming ?? (row.type === 'task' ? 'not_groomed' : null),
    harness: row.harness,
    hold,
    hold_reason: released ? RELEASED_HOLD.hold_reason : row.hold_reason,
    host: row.host,
    id: row.id,
    lifecycle: row.lifecycle,
    open_ended: row.open_ended === null ? null : dialect.codecs.bool.decode(row.open_ended),
    parent_id: row.parent_id,
    priority: row.priority,
    project_id: row.project_key,
    rank: row.rank,
    seq: row.seq,
    session: row.session,
    size: row.size,
    summary: row.summary,
    target: row.target,
    title: row.title,
    type: row.type,
    updated_at: row.updated_at,
    upstream: row.upstream,
    worker_harness: row.worker_harness,
    worker_session: row.worker_session,
  };
}

export function toProject(row: ProjectRow, dialect: StoreDialect): Project {
  return {
    archived_at: row.archived_at,
    briefed: dialect.codecs.bool.decode(row.briefed),
    created_at: row.created_at,
    description: storedProse(row.description),
    key: row.key,
    name: row.name,
    pinned: dialect.codecs.bool.decode(row.pinned),
    remote: row.remote,
    updated_at: row.updated_at,
  };
}

/** Every project, key-ordered, archived included. */
export async function loadProjects(ex: Executor, dialect: StoreDialect): Promise<Project[]> {
  const rows = await ex.selectFrom('project').selectAll().orderBy('key').execute();
  return rows.map((row) => toProject(row, dialect));
}

/**
 * The nodes of the named projects, intersected with the caller's project-key
 * set (MMR-251). An empty key list reads as no nodes
 * without a query.
 */
export async function loadNodesForProjects(
  ex: Executor,
  dialect: StoreDialect,
  projectKeys: readonly string[],
  validProjectKeys: ReadonlySet<string>,
): Promise<Node[]> {
  const keys = [...new Set(projectKeys)].filter((key) => validProjectKeys.has(key));
  if (keys.length === 0) {
    return [];
  }
  const rows = await ex
    .selectFrom('node')
    .selectAll()
    .where('project_key', 'in', keys)
    .orderBy('project_key')
    .orderBy('seq')
    .execute();
  return rows.map((row) => toNode(row, dialect));
}

/**
 * Tag rows as the seam's tag records, by the entity they are on, in row order.
 * A tag application carries no timestamp of its own: the seam synthesizes one
 * from the OWNING entity's `created_at`, which is the fact the transfer document
 * preserves. A row whose owner is missing is left out.
 */
export function groupTags(
  rows: readonly { entity_id: string; tag: string }[],
  createdAtByEntity: ReadonlyMap<string, string>,
): Map<string, NodeTag[]> {
  const grouped = new Map<string, NodeTag[]>();
  for (const { entity_id, tag } of rows) {
    const created_at = createdAtByEntity.get(entity_id);
    if (created_at === undefined) {
      continue;
    }
    const tags = grouped.get(entity_id);
    if (tags === undefined) {
      grouped.set(entity_id, [{ created_at, tag }]);
    } else {
      // Appended in place: a copy for each row makes one record's many tags slow every read.
      tags.push({ created_at, tag });
    }
  }
  return grouped;
}

/** The tags of one entity kind by entity, tag-sorted, stamped by owner. */
async function tagsByEntity(
  ex: Executor,
  entityType: 'node' | 'project',
  createdAtByEntity: ReadonlyMap<string, string>,
): Promise<Map<string, NodeTag[]>> {
  const rows = await ex
    .selectFrom('tag')
    .select(['entity_id', 'tag'])
    .where('entity_type', '=', entityType)
    .orderBy('entity_id')
    .orderBy('tag')
    .execute();
  return groupTags(rows, createdAtByEntity);
}

/** The whole store's derivation inputs in one consistent projection. */
export async function loadWorkingSet(ex: Executor, dialect: StoreDialect): Promise<WorkingSet> {
  const projects = await loadProjects(ex, dialect);
  const nodeRows = await ex
    .selectFrom('node')
    .selectAll()
    .orderBy('project_key')
    .orderBy('seq')
    .execute();
  const edges = await ex
    .selectFrom('dependency')
    .select(['node_id', 'depends_on_node_id'])
    .orderBy('node_id')
    .orderBy('depends_on_node_id')
    .execute();
  const nodeTags = await tagsByEntity(
    ex,
    'node',
    new Map(nodeRows.map((row) => [row.id, row.created_at])),
  );
  const projectTags = await tagsByEntity(
    ex,
    'project',
    new Map(projects.map((project) => [project.key, project.created_at])),
  );
  const deliveries = await ex
    .selectFrom('delivery')
    .select(['id', 'lifecycle', 'phase', 'title'])
    .execute();
  const settledRules = await loadSettledRules(ex);
  return {
    deliveries: new Map(deliveries.map((row) => [row.id, row])),
    edges: edges.map((edge): Dependency => ({
      depends_on_node_id: edge.depends_on_node_id,
      node_id: edge.node_id,
    })),
    nodeTags,
    nodes: nodeRows.map((row) => toNode(row, dialect)),
    projectTags,
    projects,
    settledRules,
    taskChecks: await loadLatestChecks(ex, dialect, settledRules),
  };
}
