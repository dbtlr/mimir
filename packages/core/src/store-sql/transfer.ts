import { isDeepStrictEqual } from 'node:util';

import { encodeCaller, storedWorkflowSettings } from '@mimir/contract';
import type { GuidanceHistory } from '@mimir/contract';
import type { Expression, Insertable, Kysely, Transaction } from 'kysely';

import type { NextFacet } from '../body-sections/store';
import { conflict, validation } from '../errors';
import type {
  ExportedArtifact,
  ExportedBodySections,
  ExportedCounters,
  ExportedProject,
  ExportedTag,
  ImportOptions,
  ImportReport,
  StoreExport,
  StoreExportStream,
  ExportedTransition,
} from '../export';
import {
  canonicalSetOrder,
  collectStoreExport,
  canonicalTransitionOrder,
  STORE_EXPORT_SCHEMA_VERSION,
} from '../export';
import { inJoinOrder } from '../guidance/join-order';
import {
  orderedByRule,
  orderedFollowUps,
  orderedRelations,
  orderedSources,
} from '../guidance/links';
import { renderArtifactRef, renderSeedRef } from '../ids';
import type { Node } from '../model';
import { findTextFault, textRefusal } from '../mutations/stored-text';
import { normalizeStoredRemote } from '../remote';
import type { NewAnnotationRecord } from '../store';
import { now } from '../time';
import { readTransferSource } from '../transfer-source';
import type { StageBodies, TransferSource } from '../transfer-source';
import { parseTransferDocument } from '../transfer-validate';
import { inProgressOrder } from '../workflow/progress';
import { insertAgreements, readAgreements } from './agreements';
import { exportArtifactFacts, exportArtifacts, insertExportedArtifacts } from './artifacts';
import { inLists, insertBatched, pairKey } from './batch';
import { createSqlBodySectionStore } from './body-sections';
import { exportBriefs, insertExportedBriefs } from './briefs';
import { exportChecklist, insertExportedChecklist } from './checklist';
import { exportDecisions, insertExportedDecisions } from './decisions';
import {
  exportDeliveries,
  exportDeliveryFindings,
  insertExportedDeliveries,
  insertExportedDeliveryFindings,
} from './deliveries';
import type { StoreDialect } from './dialect';
import {
  exportGuidanceChanges,
  exportGuidanceHistory,
  exportGuidanceRelations,
  exportGuidanceRules,
  insertExportedGuidance,
  insertExportedGuidanceFollowUps,
} from './guidance';
import { openBodyStaging } from './import-staging';
import type { BodyStaging } from './import-staging';
import { exportProgress, insertProgressRecords } from './progress';
import { storedProse } from './prose';
import type {
  AnnotationTable,
  DB,
  DependencyTable,
  Executor,
  NodeTable,
  ProjectTable,
  TagTable,
  TransitionLogTable,
} from './schema';
import { exportScratchpads, insertScratchpads } from './scratchpads';
import { exportSeeds, insertExportedSeeds } from './seeds';
import { exportTaskChecks, insertExportedTaskChecks } from './task-checks';
import { exportWorkflow, insertExportedWorkflow } from './workflow';
import { loadWorkingSet } from './working-set';

/**
 * The SQL store's export and import — the whole
 * store's work-state facts out to one backend-neutral document, and such a document
 * back in with every id, sequence, and timestamp preserved.
 *
 * Host pairing requests, device tokens, and host secrets are deliberately
 * absent from both directions. Import leaves the target
 * host's credentials and secrets intact.
 *
 * **The export never refuses.** A backup holding a damaged row can be repaired
 * and imported, while a refused export leaves the store with no backup at all.
 * The keys make orphans, colliders, and dangling edges unrepresentable, but the
 * columns do not encode every cross-field rule. For example, an open task with
 * no hold and a `hold_reason` exports as stored, and the import refuses it with
 * a message that names the task (MMR-621).
 *
 * **Import streams the document and stages the artifact bodies** (MMR-953).
 * The document is read chunk by chunk (`readTransferSource`) inside the
 * import's one write transaction. Each artifact body goes, as it arrives, into
 * a temporary table (./import-staging), and the rest of the document is held
 * in memory. Validation then runs on the document without its bodies, before
 * anything reaches the real tables, and the artifacts are written from the
 * staged bodies inside the database. So the import's memory follows the board
 * without its artifact bodies, plus the bodies one read chunk completes. Because
 * the transaction consumes the stream, it cannot be replayed: a Postgres
 * serialization failure refuses the import, to be run again, rather than
 * retrying it.
 *
 * **Import compares through the export.** A `resume` must skip a record a prior
 * run already wrote and refuse one that differs, which means deciding whether
 * the target's version of a record is the same record. Rather than hand-writing
 * that comparison per collection, the import EXPORTS the target and compares the
 * two documents: the shapes are identical by construction, so "identical" means
 * what the transfer document says it means, and the two halves cannot drift.
 * The one exception is the artifact bodies: the target's export is read
 * without them, and each staged body is compared with the stored one in SQL.
 *
 * **Import writes whole collections, not rows.** Every table is filled by
 * multi-row INSERTs chunked under the bind-parameter ceiling (see ./batch): the
 * import's cost is otherwise one round trip per record, and a real board brings
 * tens of thousands. The decisions come first and the statements second — the
 * loops below settle every record into a batch, and the batches are written in
 * foreign-key order afterwards.
 *
 * **A preview runs the whole import and rolls it back** (`dryRun`, MMR-380).
 * Every check an apply makes is a check this backend makes IN the transaction —
 * the fence, the per-record settle, and the constraints themselves — so the
 * preview cannot use a second implementation. Shared validation rejects faults
 * in the supplied document before anything reaches the real tables; only the
 * staged bodies precede it, and they roll back too. The preview still forces
 * deferred database constraints before rollback, so target-state failures are
 * checked without relying on a COMMIT it never reaches.
 */

/** Every body-section facet the export reads, in one batched pass. */
const EXPORT_FACETS = { annotations: true, description: true, next: true } as const;

/**
 * The whole store's stored facts as a stream over `ex` (MMR-927). The projects
 * and nodes, their tags and prose, and the transition log are read first, since
 * those collections are derived from one working set; every other collection is
 * read only when its consumer reaches it, and artifacts a page at a time.
 */
export async function streamSqlStore(
  ex: Executor,
  dialect: StoreDialect,
): Promise<StoreExportStream> {
  const exportedAt = now();
  const workingSet = await loadWorkingSet(ex, dialect);
  const counters = await ex
    .selectFrom('project')
    .select([
      'key',
      'last_seq',
      'last_artifact_seq',
      'last_seed_seq',
      'last_delivery_seq',
      'last_decision_seq',
      'last_brief_seq',
      'last_guidance_rule_seq',
      'last_guidance_change_seq',
      'guidance_number',
    ])
    .execute();
  const countersByKey = new Map(counters.map((row) => [row.key, row]));
  const projects = [...workingSet.projects];
  const nodes = [...workingSet.nodes];
  const sections = await createSqlBodySectionStore(ex, dialect).readSectionsMany(
    [...projects.map((project) => project.key), ...nodes.map((node) => node.id)],
    EXPORT_FACETS,
  );

  // Re-sorted in JS, not trusted from the SQL `ORDER BY` that read them: that
  // order is the database's collation, which the operator chose and which
  // differs between databases (see `canonicalSetOrder`).
  const tags: ExportedTag[] = [
    ...projects.flatMap((project) =>
      canonicalSetOrder((workingSet.projectTags.get(project.key) ?? []).map((row) => row.tag)).map(
        (tag): ExportedTag => ({ entity_id: project.key, entity_type: 'project', tag }),
      ),
    ),
    ...nodes.flatMap((node) =>
      canonicalSetOrder((workingSet.nodeTags.get(node.id) ?? []).map((row) => row.tag)).map(
        (tag): ExportedTag => ({ entity_id: node.id, entity_type: 'node', tag }),
      ),
    ),
  ];

  const annotations: NewAnnotationRecord[] = nodes.flatMap((node) =>
    (sections.get(node.id)?.annotations ?? []).map((view): NewAnnotationRecord => ({
      content: view.content,
      created_at: view.createdAt,
      node_id: node.id,
    })),
  );

  const transitions = await exportTransitions(ex, dialect);

  const bodySections: ExportedBodySections[] = [
    // A project carries no description section — its description is a column on
    // the project record — so only `next` is projected.
    ...projects.flatMap((project) => ownedSections(project.key, sections.get(project.key)?.next)),
    ...nodes.flatMap((node) =>
      ownedSections(
        node.id,
        sections.get(node.id)?.next,
        sections.get(node.id)?.description ?? null,
      ),
    ),
  ];

  const exportedProjects: ExportedProject[] = [];
  for (const project of projects) {
    const row = countersByKey.get(project.key);
    exportedProjects.push({
      archived_at: project.archived_at,
      briefed: project.briefed,
      counters: {
        artifact: row?.last_artifact_seq ?? 0,
        brief: row?.last_brief_seq ?? 0,
        decision: row?.last_decision_seq ?? 0,
        delivery: row?.last_delivery_seq ?? 0,
        guidance_change: row?.last_guidance_change_seq ?? 0,
        guidance_rule: row?.last_guidance_rule_seq ?? 0,
        node: row?.last_seq ?? 0,
        seed: row?.last_seed_seq ?? 0,
      },
      created_at: project.created_at,
      description: project.description,
      guidance_number: row?.guidance_number ?? 0,
      key: project.key,
      name: project.name,
      pinned: project.pinned,
      remote: project.remote,
      updated_at: project.updated_at,
    });
  }

  return {
    agreements: readWhenReached(() => readAgreements(ex, dialect)),
    annotations: rowsOf(annotations),
    artifacts: exportArtifacts(ex, dialect),
    bodySections: rowsOf(bodySections),
    briefs: readWhenReached(() => exportBriefs(ex, dialect)),
    checklist_items: readWhenReached(() => exportChecklist(ex)),
    decisions: readWhenReached(() => exportDecisions(ex, dialect)),
    deliveries: readWhenReached(() => exportDeliveries(ex, dialect)),
    delivery_findings: readWhenReached(() => exportDeliveryFindings(ex)),
    delivery_follow_ups: readWhenReached(() =>
      ex
        .selectFrom('delivery_follow_up')
        .innerJoin('delivery', 'delivery.id', 'delivery_follow_up.delivery_id')
        .select(['delivery_id as delivery', 'task', 'seed', 'linked_at', 'unlinked_at'])
        .orderBy('delivery.project_key')
        .orderBy('delivery.seq')
        .orderBy('delivery_follow_up.id')
        .execute(),
    ),
    edges: rowsOf(workingSet.edges),
    exported_at: exportedAt,
    guidance_changes: readWhenReached(() => exportGuidanceChanges(ex, dialect)),
    guidance_history: readWhenReached(() => exportGuidanceHistory(ex)),
    guidance_relations: readWhenReached(() => exportGuidanceRelations(ex)),
    guidance_rules: readWhenReached(() => exportGuidanceRules(ex)),
    nodes: rowsOf(nodes),
    projects: rowsOf(exportedProjects),
    schema_version: STORE_EXPORT_SCHEMA_VERSION,
    scratchpads: readWhenReached(() => exportScratchpads(ex, dialect)),
    seeds: readWhenReached(() => exportSeeds(ex, dialect)),
    tags: rowsOf(tags),
    task_checks: readWhenReached(() => exportTaskChecks(ex)),
    transitions: rowsOf(transitions),
    workflow_progress: readWhenReached(() => exportProgress(ex)),
    workflow_revisions: readWhenReached(() => exportWorkflow(ex, dialect)),
  };
}

/** Rows already in hand, as a stream collection. */
async function* rowsOf<Row>(rows: readonly Row[]): AsyncGenerator<Row> {
  yield* rows;
}

/** A collection read when its consumer reaches it, and released once passed. */
async function* readWhenReached<Row>(read: () => Promise<readonly Row[]>): AsyncGenerator<Row> {
  yield* await read();
}

/**
 * The transition log in the seam's canonical order (see
 * `canonicalTransitionOrder`): rows are read in insert order, which is this
 * backend's document order per entity and
 * then grouped by entity the way every backend groups them, so a SQLite export
 * and a Postgres export of the same facts are equal as values (the file writer
 * fixes key order, so the files are byte-identical too — `canonicalJson`). The
 * global insert order is NOT emitted: it is not a stored fact, and an import
 * puts the rows back in the order it reads them, which the canonical order
 * keeps per entity.
 *
 * One consequence the `transitions` FEED shows: two transitions on DIFFERENT
 * entities stamped in the same millisecond may swap places in that feed's
 * `(at, id)` order after a round trip, because the import re-numbers the rows
 * in canonical order rather than the source's insert order. Nothing is lost —
 * the global insert order was never a fact — and each entity's own order holds.
 */
async function exportTransitions(
  ex: Executor,
  dialect: StoreDialect,
): Promise<ExportedTransition[]> {
  const rows = await ex.selectFrom('transition_log').selectAll().orderBy('id').execute();
  const records: ExportedTransition[] = [];
  for (const row of rows) {
    records.push({
      at: row.at,
      caller: row.caller,
      from_value: row.from_value,
      kind: row.kind,
      reason: row.reason,
      to_value: row.to_value,
      // Entity-keyed: exactly one of the two is set, so the record
      // carries exactly the one key rather than a null under the other.
      ...(row.node_id === null ? { project_id: row.project_key } : { node_id: row.node_id }),
      ...(row.handles === null ? {} : { handles: dialect.codecs.json.decode(row.handles) }),
    });
  }
  return canonicalTransitionOrder(records);
}

/**
 * One document's owned prose sections, omitted entirely when it carries none.
 * "Carries none" is presence, not prose: a present-but-empty `## Next` is a
 * document state an import must reproduce, so it earns a row with a null text.
 */
function ownedSections(
  stem: string,
  next: ExportedBodySections['next'] | undefined,
  description?: string | null,
): ExportedBodySections[] {
  const facet = next ?? { present: false, text: null };
  if ((description ?? null) === null && !facet.present) {
    return [];
  }
  return [{ next: facet, stem, ...(description === undefined ? {} : { description }) }];
}

// ── Import ─────────────────────────────────────────────────────────────────

/** An artifact as the import holds it: every fact but its body, which is staged. */
type ArtifactFacts = Omit<ExportedArtifact, 'content'>;

/** A transfer document as the import holds it: whole but for its artifact bodies. */
type BodilessExport = Omit<StoreExport, 'artifacts'> & { artifacts: readonly ArtifactFacts[] };

/** `document` without its artifact bodies. */
function withoutBodies(document: StoreExport): BodilessExport {
  return {
    ...document,
    artifacts: document.artifacts.map(({ content: _content, ...facts }) => facts),
  };
}

/**
 * The target's own export for a resume to compare against, read without its
 * artifact bodies: those are compared in SQL against the staged ones.
 */
async function exportWithoutBodies(ex: Executor, dialect: StoreDialect): Promise<BodilessExport> {
  const stream = await streamSqlStore(ex, dialect);
  const document = await collectStoreExport({ ...stream, artifacts: rowsOf([]) });
  return { ...document, artifacts: await exportArtifactFacts(ex, dialect) };
}

/**
 * One record plus every fact that rides with it — what "already present and
 * identical" compares. Derived from a whole {@link BodilessExport} so the
 * incoming document and the target's own export are read by the same code.
 */
type Bundles = {
  projects: Map<string, unknown>;
  nodes: Map<string, unknown>;
  artifacts: Map<string, unknown>;
  seeds: Map<string, unknown>;
  deliveries: Map<string, unknown>;
  decisions: Map<string, unknown>;
  briefs: Map<string, unknown>;
  guidance_changes: Map<string, unknown>;
  guidance_rules: Map<string, unknown>;
  scratchpads: Map<string, unknown>;
};

/** An imported remote is stored as a written one is: normalized, and blank means none. */
function importedRemote(remote: string | null): string | null {
  return remote === null || remote.trim() === '' ? null : normalizeStoredRemote(remote);
}

function groupBy<T>(rows: readonly T[], keyOf: (row: T) => string): Map<string, T[]> {
  const index = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    index.set(key, [...(index.get(key) ?? []), row]);
  }
  return index;
}

/**
 * Every entity's tag set, indexed once per document (MMR-380).
 *
 * Indexed rather than filtered per entity: the naive scan is one pass over the
 * whole tag collection per node AND per project — quadratic in a board's size,
 * and the import's dominant cost once the round trips are batched away.
 */
type TagIndex = ReadonlyMap<string, string[]>;

function tagIndexKey(entityType: 'node' | 'project', id: string): string {
  return `${entityType}|${id}`;
}

function indexTags(document: BodilessExport): TagIndex {
  const index = new Map<string, string[]>();
  for (const row of document.tags) {
    if (row.entity_type !== 'node' && row.entity_type !== 'project') {
      continue;
    }
    const key = tagIndexKey(row.entity_type, row.entity_id);
    const tags = index.get(key);
    if (tags === undefined) {
      index.set(key, [row.tag]);
    } else {
      tags.push(row.tag);
    }
  }
  // One set order for every backend, applied after the read (`canonicalSetOrder`).
  for (const [key, tags] of index) {
    index.set(key, canonicalSetOrder(tags));
  }
  return index;
}

function tagsFor(tags: TagIndex, entityType: 'node' | 'project', id: string): string[] {
  return tags.get(tagIndexKey(entityType, id)) ?? [];
}

/**
 * The rule or the change a log row rides with: its change when it was written
 * through one, else its rule.
 */
const guidanceOwner = (row: GuidanceHistory): string => row.change_id ?? row.rule_id ?? '';

/** Entries in the order of their own numbers. */
const byNumber = <Entry extends { number: number }>(entries: readonly Entry[]): Entry[] =>
  entries.toSorted((a, b) => a.number - b.number);

/** The sequence number a rendered task id carries (`MMR-12` -> 12). */
const taskSeq = (id: string): number => Number(id.slice(id.lastIndexOf('-') + 1));

/**
 * `storedRemote` reads a project remote as the target would hold it: the
 * incoming document's is normalized as the import writes it (MMR-609), and the
 * target's own export is already stored, so it is taken as is.
 */
function bundlesOf(
  document: BodilessExport,
  storedRemote: (remote: string | null) => string | null,
): Bundles {
  const owned = new Map(document.bodySections.map((sections) => [sections.stem, sections]));
  const tags = indexTags(document);
  const agreements = Map.groupBy(document.agreements, (row) => row.project);
  const annotations = groupBy(document.annotations, (row) => row.node_id);
  const items = groupBy(document.checklist_items, (row) => row.task);
  const taskChecks = groupBy(document.task_checks, (row) => row.task);
  const findings = groupBy(document.delivery_findings, (row) => row.delivery);
  const followUps = groupBy(document.delivery_follow_ups, (row) => row.delivery);
  const prereqs = groupBy(document.edges, (edge) => edge.node_id);
  const history = groupBy(document.transitions, (row) => row.node_id ?? row.project_id ?? '');
  const guidanceLog = groupBy(document.guidance_history, guidanceOwner);
  // The changes that drafted a rule, oldest first. A resume appends rows, so it
  // cannot put an earlier draft of a rule before the ones the target holds.
  const draftedBy = groupBy(
    inJoinOrder(document.guidance_changes, document.guidance_history),
    ({ draft }) => draft.rule,
  );
  const progress = groupBy(document.workflow_progress, (row) => row.project);
  const workflows = groupBy(document.workflow_revisions, (row) => row.project_key);
  // A pair rides with its newer rule, whose own first write may have made it.
  const related = groupBy(document.guidance_relations, (pair) => pair.related_id);
  const bundles: Bundles = {
    artifacts: new Map(),
    briefs: new Map(document.briefs.map((row) => [row.id, row])),
    // A document may list a decision's links in any order; the store reads them in
    // task-sequence order, so compare them that way.
    decisions: new Map(
      document.decisions.map((row) => [
        row.id,
        { ...row, tasks: row.tasks.toSorted((a, b) => taskSeq(a) - taskSeq(b)) },
      ]),
    ),
    // A document may list a delivery's entries in any order; the store reads them by number.
    deliveries: new Map(
      document.deliveries.map((row) => [
        row.id,
        {
          ...row,
          findings: (findings.get(row.id) ?? [])
            .map(({ delivery: _delivery, ...entry }) => entry)
            .toSorted((a, b) => a.number - b.number),
          follow_ups: followUps.get(row.id) ?? [],
        },
      ]),
    ),
    guidance_changes: new Map(
      document.guidance_changes.map((change) => [
        change.id,
        {
          ...change,
          // A document may list any of these in another order than the store reads them in.
          checks: byNumber(change.checks).map(({ findings: found, ...check }) => ({
            check,
            findings: byNumber(found),
          })),
          follow_ups: orderedFollowUps(change.follow_ups),
          history: guidanceLog.get(change.id) ?? [],
        },
      ]),
    ),
    guidance_rules: new Map(
      document.guidance_rules.map((rule) => [
        rule.id,
        {
          ...rule,
          drafted_by: (draftedBy.get(rule.id) ?? []).map(({ change }) => change),
          history: guidanceLog.get(rule.id) ?? [],
          // A document may list these in any order; the store reads them in one.
          related: orderedRelations(related.get(rule.id) ?? []),
          sources: orderedSources(rule.sources),
          versions: rule.versions.toSorted((a, b) => a.version - b.version),
        },
      ]),
    ),
    nodes: new Map(),
    projects: new Map(),
    scratchpads: new Map(),
    seeds: new Map(),
  };
  for (const project of document.projects) {
    // Both only go up, so a resume raises them instead of comparing them.
    const { counters: _counters, guidance_number: _number, ...record } = project;
    bundles.projects.set(project.key, {
      agreements: byNumber(agreements.get(project.key) ?? []),
      history: (history.get(project.key) ?? []).map(comparableTransition),
      next: comparableNext(owned.get(project.key)?.next),
      progress: inProgressOrder(progress.get(project.key) ?? []),
      // Compared as the target stores them: a description trimmed and blank as
      // none (MMR-607), a remote as `storedRemote` reads it (MMR-609).
      record: {
        ...record,
        description: storedProse(record.description),
        remote: storedRemote(record.remote),
      },
      tags: tagsFor(tags, 'project', project.key),
      // A document may list a project's revisions in any order.
      workflow: (workflows.get(project.key) ?? [])
        .map(({ revision, saved_at, settings }) => ({
          revision,
          saved_at,
          settings: storedWorkflowSettings(settings),
        }))
        .toSorted((a, b) => a.revision - b.revision),
    });
  }
  for (const node of document.nodes) {
    bundles.nodes.set(node.id, {
      annotations: (annotations.get(node.id) ?? []).map((row) => ({
        content: row.content,
        created_at: row.created_at,
      })),
      // A document may list a task's checks, and the rules of one, in any order.
      checks: byNumber(taskChecks.get(node.id) ?? []).map(({ rules, ...check }) => ({
        check: { ...check, description: storedProse(check.description) },
        rules: orderedByRule(rules),
      })),
      description: storedProse(owned.get(node.id)?.description),
      history: (history.get(node.id) ?? []).map(comparableTransition),
      // A document may list a task's items in any order; the store reads them by number.
      items: (items.get(node.id) ?? [])
        .map(({ task: _task, ...item }) => item)
        .toSorted((a, b) => a.number - b.number),
      next: comparableNext(owned.get(node.id)?.next),
      prereqs: canonicalSetOrder(
        (prereqs.get(node.id) ?? []).map((edge) => edge.depends_on_node_id),
      ),
      record: node,
      tags: tagsFor(tags, 'node', node.id),
    });
  }
  for (const artifact of document.artifacts) {
    bundles.artifacts.set(renderArtifactRef(artifact), artifact);
  }
  for (const seed of document.seeds) {
    // The seed description as the target reads it back (MMR-611), like a node's.
    bundles.seeds.set(renderSeedRef(seed), {
      ...seed,
      description: storedProse(seed.description),
    });
  }
  for (const pad of document.scratchpads) {
    bundles.scratchpads.set(pad.id, pad);
  }
  return bundles;
}

/**
 * A `## Next` facet as the target reads it back (MMR-609): the text trimmed and
 * blank as none, while presence stays its own fact. An absent facet
 * is a not-present one, because the export omits a stem with no prose at all.
 */
function comparableNext(facet: NextFacet | undefined): NextFacet {
  return { present: facet?.present ?? false, text: storedProse(facet?.text) };
}

/**
 * One transition in the shape a resume compares on: without its entity key (the
 * entity is the bundle it rides in), and canonical in the two fields a document
 * may spell two ways.
 *
 * `reason` is `string | null | undefined` on the record, so a document that
 * OMITS it imports fine and re-exports it as an explicit null — and a deep
 * compare reads absent and null as different, which made a document refuse its
 * own resume (MMR-380). `handles` is the mirror case and stays absent-when-
 * absent, which is how both backends emit it.
 */
function comparableTransition(row: ExportedTransition): unknown {
  const { node_id: _node, project_id: _project, handles, reason, ...rest } = row;
  return { ...rest, reason: reason ?? null, ...(handles === undefined ? {} : { handles }) };
}

/** The refusal a `resume` raises when the target's record is not this one. */
function differs(identity: string): never {
  throw validation(
    `${identity} already exists and differs from the transfer document`,
    'a resume may only skip records a prior run of this same import wrote — inspect that record, or import into a clean target',
  );
}

/**
 * Ends a preview's transaction without failing the import (MMR-380).
 *
 * Private and never thrown past this module. It is no driver error, so the
 * dialect's write policy treats it as it treats any deterministic failure —
 * propagated, never replayed — and the catch below turns it back into the
 * report the rolled-back transaction computed.
 */
class PreviewRollbackError extends Error {
  readonly report: ImportReport;

  constructor(report: ImportReport) {
    super('the import preview rolled back');
    this.name = 'PreviewRollbackError';
    this.report = report;
  }
}

/**
 * Import the document `source` streams (MMR-953). The stream is read inside the
 * write transaction, since the bodies are staged there as they arrive, so the
 * transaction cannot be replayed once it has begun to read: a replay the
 * dialect asks for after a serialization failure is refused as a conflict.
 */
export async function importSqlStore(
  db: Kysely<DB>,
  dialect: StoreDialect,
  source: TransferSource,
  opts: ImportOptions,
): Promise<ImportReport> {
  let read = false;
  try {
    return await dialect.write(db, async (tx) => {
      if (read) {
        throw conflict(
          'the import conflicted with a concurrent write to the store and was rolled back',
          'nothing was written — run the import again',
        );
      }
      read = true;
      const staging = await openBodyStaging(tx, dialect);
      // A streamed body leaves the document, so the stored-text rule is applied to
      // it here, before the staging table refuses a NUL or alters half a character.
      const stage: StageBodies = async (bodies) => {
        for (const body of bodies) {
          const found = findTextFault(body.content, `artifacts ${body.id} content`);
          if (found !== undefined) {
            throw textRefusal(found);
          }
        }
        await staging.stage(bodies);
      };
      const document = withoutBodies(
        parseTransferDocument(await readTransferSource(source, stage)),
      );
      const report = await applyImport(tx, dialect, document, opts, staging);
      await staging.close();
      if (!report.applied) {
        // Force target-state constraints before the rollback that replaces COMMIT.
        await dialect.checkDeferredConstraints(tx);
        throw new PreviewRollbackError(report);
      }
      return report;
    });
  } catch (error) {
    if (error instanceof PreviewRollbackError) {
      return error.report;
    }
    throw error;
  }
}

/**
 * Refuse an inserted live pad on a delivery whose live pad is already stored: the document
 * check sees only the document, so a resume
 * could otherwise add a second journal beside the stored one.
 */
async function assertNoRivalPads(
  tx: Transaction<DB>,
  incoming: readonly { delivery: string | null; discardedAt: string | null; id: string }[],
): Promise<void> {
  // A discarded pad holds no delivery, on either side.
  const pads = incoming.filter((pad) => pad.discardedAt === null);
  const deliveries = pads.flatMap((pad) => (pad.delivery === null ? [] : [pad.delivery]));
  if (deliveries.length === 0) {
    return;
  }
  const stored = await tx
    .selectFrom('scratchpad')
    .select(['delivery', 'id'])
    .where('delivery', 'in', deliveries)
    .where('discarded_at', 'is', null)
    .execute();
  const faults = pads.flatMap((pad) =>
    stored
      .filter((row) => row.delivery === pad.delivery && row.id !== pad.id)
      .map(
        (row) =>
          `delivery ${row.delivery} has 2 live scratchpads: ${[row.id, pad.id].toSorted().join(', ')}`,
      ),
  );
  if (faults.length > 0) {
    throw validation(
      `the transfer document would give a delivery a second live scratchpad: ${faults.join('; ')}`,
      'a delivery has one live run journal — freeze or discard the stored pad, or drop the document pad, before importing',
    );
  }
}

/** Who recorded each task check, started each check of a guidance change, and answered each finding. */
const checkCallers = ({
  guidance_changes,
  task_checks,
}: Pick<BodilessExport, 'guidance_changes' | 'task_checks'>): { caller: string | null }[] => [
  ...task_checks,
  ...guidance_changes.flatMap(({ checks }) =>
    checks.flatMap(({ caller, findings }) => [
      { caller },
      ...findings.map(({ answer_caller }) => ({ caller: answer_caller })),
    ]),
  ),
];

/** The whole import inside one open transaction — the preview runs it too. */
async function applyImport(
  tx: Transaction<DB>,
  dialect: StoreDialect,
  document: BodilessExport,
  opts: ImportOptions,
  staging: BodyStaging,
): Promise<ImportReport> {
  const incoming = bundlesOf(document, importedRemote);
  if (opts.mode === 'fresh') {
    // Refuse BEFORE writing anything: a fresh import owns the identities it
    // brings, and an existing project means the target already holds some.
    const occupied = new Set(
      (await tx.selectFrom('project').select('key').execute()).map((row) => row.key),
    );
    const collisions = document.projects
      .map((project) => project.key)
      .filter((key) => occupied.has(key))
      .toSorted((a, b) => a.localeCompare(b));
    if (collisions.length > 0) {
      throw validation(
        `the target already holds an imported project: ${collisions.join(', ')}`,
        'a fresh import owns the identities it brings — import into an empty store, or resume to finish a partial import',
      );
    }
    // A grant stays on its host, so a stored grant of the same name is another
    // one, and history must not credit both under one name. A resume may bring
    // rows this host's own grants wrote, so only a fresh import is checked.
    const callers = new Set(
      [
        ...document.transitions,
        ...document.guidance_history,
        ...checkCallers(document),
        ...document.workflow_progress,
        ...[...document.seeds, ...document.decisions, ...document.deliveries].flatMap(
          (record): readonly { caller: string | null }[] => record.history,
        ),
      ].map((row) => row.caller),
    );
    const taken = (await tx.selectFrom('access_grant').select('name').execute())
      .map((row) => row.name)
      .filter((name) => callers.has(encodeCaller({ kind: 'grant', name })))
      .toSorted((a, b) => a.localeCompare(b));
    if (taken.length > 0) {
      throw validation(
        `the document has history written by a grant whose name this host already holds: ${taken.join(', ')}`,
        'a grant cannot be renamed and revoking it does not free its name — import into a host that has no grant of that name',
      );
    }
  }
  const present =
    opts.mode === 'resume'
      ? bundlesOf(await exportWithoutBodies(tx, dialect), (remote) => remote)
      : bundlesOf({ ...document, ...EMPTY_COLLECTIONS }, (remote) => remote);
  // The artifacts the target stores with another body; a fresh target has none.
  const otherBodies: ReadonlySet<string> =
    opts.mode === 'resume' ? await staging.differing() : new Set();

  let created = 0;
  let skipped = 0;
  /** Decide one record: skip an identical present one, refuse a differing one. */
  const settle = (kind: keyof Bundles, identity: string): boolean => {
    const existing = present[kind].get(identity);
    if (existing === undefined) {
      created += 1;
      return true;
    }
    if (
      (kind === 'artifacts' && otherBodies.has(identity)) ||
      !isDeepStrictEqual(existing, incoming[kind].get(identity))
    ) {
      differs(identity);
    }
    skipped += 1;
    return false;
  };

  const ownedSectionsByStem = new Map(
    document.bodySections.map((sections) => [sections.stem, sections]),
  );
  const nextOf = (stem: string): Pick<Insertable<NodeTable>, 'next_present' | 'next_text'> => {
    const facet = ownedSectionsByStem.get(stem)?.next;
    return {
      next_present: dialect.codecs.bool.encode(facet?.present ?? false),
      next_text: facet?.text ?? null,
    };
  };

  const newNodes = new Set<string>();
  const newProjects = new Set<string>();

  const projectRows: Insertable<ProjectTable>[] = [];
  const stale: { key: string; counters: ExportedCounters; guidance_number: number }[] = [];
  const tagRows: Insertable<TagTable>[] = [];
  const tags = indexTags(document);
  const pushTags = (entityType: 'node' | 'project', entityId: string): void => {
    for (const tag of tagsFor(tags, entityType, entityId)) {
      tagRows.push({ entity_id: entityId, entity_type: entityType, tag });
    }
  };

  const carried = carriedSequences(document);
  for (const project of document.projects) {
    const counters = importedCounters(carried, project);
    if (settle('projects', project.key)) {
      newProjects.add(project.key);
      projectRows.push({
        archived_at: project.archived_at,
        briefed: dialect.codecs.bool.encode(project.briefed),
        created_at: project.created_at,
        description: project.description,
        guidance_number: project.guidance_number,
        key: project.key,
        last_artifact_seq: counters.artifact,
        last_brief_seq: counters.brief,
        last_decision_seq: counters.decision,
        last_delivery_seq: counters.delivery,
        last_guidance_change_seq: counters.guidance_change,
        last_guidance_rule_seq: counters.guidance_rule,
        last_seed_seq: counters.seed,
        last_seq: counters.node,
        name: project.name,
        pinned: dialect.codecs.bool.encode(project.pinned),
        remote: importedRemote(project.remote),
        ...nextOf(project.key),
        updated_at: project.updated_at,
      });
    } else {
      // The allocator never moves backwards: after the import the next create
      // must miss every identity the document brought, and must not
      // fall back below what a prior run of this import already set.
      stale.push({ counters, guidance_number: project.guidance_number, key: project.key });
    }
    pushTags('project', project.key);
  }

  const nodeRows: Insertable<NodeTable>[] = [];
  for (const node of document.nodes) {
    if (!settle('nodes', node.id)) {
      continue;
    }
    newNodes.add(node.id);
    nodeRows.push({
      ...nodeValues(node, dialect),
      delivery: null,
      // `description` is a body section in the document and a column here, so
      // it rides the row rather than a follow-up UPDATE per node.
      description: ownedSectionsByStem.get(node.id)?.description ?? null,
      ...nextOf(node.id),
    });
    pushTags('node', node.id);
  }

  const edgeRows = new Map<string, Insertable<DependencyTable>>();
  for (const edge of document.edges) {
    if (newNodes.has(edge.node_id)) {
      // Deduped across the batch: a repeated edge would be settled by the
      // conflict clause anyway, but not before spending bind parameters.
      edgeRows.set(pairKey(edge.node_id, edge.depends_on_node_id), {
        depends_on_node_id: edge.depends_on_node_id,
        node_id: edge.node_id,
      });
    }
  }

  const annotationRows: Insertable<AnnotationTable>[] = document.annotations
    .filter((annotation) => newNodes.has(annotation.node_id))
    .map((annotation) => ({
      content: annotation.content,
      created_at: annotation.created_at,
      node_id: annotation.node_id,
    }));

  const transitionRows: Insertable<TransitionLogTable>[] = [];
  for (const row of document.transitions) {
    const entity = row.node_id ?? row.project_id ?? '';
    if (!newNodes.has(entity) && !newProjects.has(entity)) {
      continue;
    }
    transitionRows.push({
      at: row.at,
      caller: row.caller,
      from_value: row.from_value,
      handles: row.handles === undefined ? null : dialect.codecs.json.encode(row.handles),
      kind: row.kind,
      node_id: row.node_id ?? null,
      project_key: row.project_id ?? null,
      reason: row.reason ?? null,
      to_value: row.to_value,
    });
  }

  // The records hold no bodies: each row is written empty, and `staging.fill`
  // copies the staged bodies in once the rows exist.
  const artifacts = document.artifacts.filter((artifact) =>
    settle('artifacts', renderArtifactRef(artifact)),
  );
  const seeds = document.seeds.filter((seed) => settle('seeds', renderSeedRef(seed)));
  const pads = document.scratchpads.filter((pad) => settle('scratchpads', pad.id));
  await assertNoRivalPads(tx, pads);

  // Written in foreign-key order: a project owns its nodes, artifacts, seeds,
  // and pads, and a node owns its edges, annotations, and transitions.
  await insertBatched(projectRows, dialect.maxParameters, (chunk) =>
    tx.insertInto('project').values(chunk).execute(),
  );
  for (const project of stale) {
    await raiseCounters(tx, project);
  }
  await insertExportedWorkflow(
    tx,
    dialect,
    document.workflow_revisions.filter((row) => newProjects.has(row.project_key)),
  );
  await insertBatched(nodeRows, dialect.maxParameters, (chunk) =>
    tx.insertInto('node').values(chunk).execute(),
  );
  await insertBatched(tagRows, dialect.maxParameters, (chunk) =>
    tx
      .insertInto('tag')
      .values(chunk)
      .onConflict((oc) => oc.doNothing())
      .execute(),
  );
  await insertBatched([...edgeRows.values()], dialect.maxParameters, (chunk) =>
    tx
      .insertInto('dependency')
      .values(chunk)
      .onConflict((oc) => oc.doNothing())
      .execute(),
  );
  await insertBatched(annotationRows, dialect.maxParameters, (chunk) =>
    tx.insertInto('annotation').values(chunk).execute(),
  );
  await insertExportedChecklist(
    tx,
    dialect,
    document.checklist_items.filter((item) => newNodes.has(item.task)),
  );
  await insertBatched(transitionRows, dialect.maxParameters, (chunk) =>
    tx.insertInto('transition_log').values(chunk).execute(),
  );
  await insertExportedArtifacts(
    tx,
    dialect,
    artifacts.map((artifact) => ({ ...artifact, content: '' })),
  );
  await staging.fill(artifacts.map((artifact) => renderArtifactRef(artifact)));
  const newDeliveries = document.deliveries.filter((delivery) => settle('deliveries', delivery.id));
  await insertExportedDeliveries(tx, newDeliveries);
  // Each project's agreements and progress are compared as a whole on resume.
  await insertAgreements(
    tx,
    dialect,
    document.agreements.filter(({ project }) => newProjects.has(project)),
  );
  await insertProgressRecords(
    tx,
    dialect,
    document.workflow_progress.filter(({ project }) => newProjects.has(project)),
  );
  const importedDeliveries = new Set(newDeliveries.map((delivery) => delivery.id));
  await insertExportedDeliveryFindings(
    tx,
    dialect,
    document.delivery_findings.filter((entry) => importedDeliveries.has(entry.delivery)),
  );
  await insertExportedDecisions(
    tx,
    dialect,
    document.decisions.filter((decision) => settle('decisions', decision.id)),
  );
  // After projects, which a brief references.
  await insertExportedBriefs(
    tx,
    dialect,
    document.briefs.filter((brief) => settle('briefs', brief.id)),
  );
  // After the nodes and artifacts, which a rule's sources reference.
  const newRules = document.guidance_rules.filter((rule) => settle('guidance_rules', rule.id));
  const newChanges = document.guidance_changes.filter((change) =>
    settle('guidance_changes', change.id),
  );
  const newGuidance = new Set([...newRules, ...newChanges].map(({ id }) => id));
  await insertExportedGuidance(tx, dialect, {
    guidance_changes: newChanges,
    guidance_history: document.guidance_history.filter((row) =>
      newGuidance.has(guidanceOwner(row)),
    ),
    guidance_relations: document.guidance_relations.filter((pair) =>
      newGuidance.has(pair.related_id),
    ),
    guidance_rules: newRules,
  });
  // After the rules, which a check names.
  await insertExportedTaskChecks(
    tx,
    dialect,
    document.task_checks.filter((check) => newNodes.has(check.task)),
  );

  // The references wait for their deliveries; restore them one statement per
  // delivery and id chunk, not one round trip per task (MMR-380's batching rule).
  const tasksByDelivery = new Map<string, string[]>();
  for (const node of document.nodes) {
    if (newNodes.has(node.id) && node.delivery !== null) {
      const ids = tasksByDelivery.get(node.delivery);
      if (ids === undefined) {
        tasksByDelivery.set(node.delivery, [node.id]);
      } else {
        ids.push(node.id);
      }
    }
  }
  for (const [delivery, ids] of tasksByDelivery) {
    for (const chunk of inLists(ids, dialect.maxParameters)) {
      await tx.updateTable('node').set({ delivery }).where('id', 'in', chunk).execute();
    }
  }
  await insertExportedSeeds(tx, dialect, seeds);
  await insertExportedGuidanceFollowUps(tx, dialect, newChanges);
  // Batched in exported order, so the new row ids follow it.
  await insertBatched(
    document.delivery_follow_ups.flatMap(({ delivery, ...link }) =>
      importedDeliveries.has(delivery) ? [{ ...link, delivery_id: delivery }] : [],
    ),
    dialect.maxParameters,
    (chunk) => tx.insertInto('delivery_follow_up').values(chunk).execute(),
  );

  await insertScratchpads(tx, dialect, pads);

  return { applied: !opts.dryRun, created, mode: opts.mode, skipped };
}

/**
 * The highest sequence of each kind the document actually CONTAINS, per project
 * — one pass over each collection rather than one pass per project (MMR-380).
 */
type CarriedSequences = {
  artifact: ReadonlyMap<string, number>;
  node: ReadonlyMap<string, number>;
  seed: ReadonlyMap<string, number>;
  delivery: ReadonlyMap<string, number>;
  decision: ReadonlyMap<string, number>;
  brief: ReadonlyMap<string, number>;
  guidance_change: ReadonlyMap<string, number>;
  guidance_rule: ReadonlyMap<string, number>;
};

function raise(highest: Map<string, number>, key: string, seq: number): void {
  highest.set(key, Math.max(highest.get(key) ?? 0, seq));
}

function carriedSequences(document: BodilessExport): CarriedSequences {
  const artifact = new Map<string, number>();
  const node = new Map<string, number>();
  const seed = new Map<string, number>();
  for (const row of document.artifacts) {
    raise(artifact, row.key, row.seq);
  }
  for (const row of document.nodes) {
    raise(node, row.project_id, row.seq);
  }
  for (const row of document.seeds) {
    raise(seed, row.key, row.seq);
  }
  const delivery = new Map<string, number>();
  for (const row of document.deliveries) {
    raise(delivery, row.project_key, row.seq);
  }
  const decision = new Map<string, number>();
  for (const row of document.decisions) {
    raise(decision, row.project_key, row.seq);
  }
  const brief = new Map<string, number>();
  for (const row of document.briefs) {
    raise(brief, row.project_key, row.seq);
  }
  const guidance_change = new Map<string, number>();
  for (const row of document.guidance_changes) {
    raise(guidance_change, row.project_key, row.seq);
  }
  const guidance_rule = new Map<string, number>();
  for (const row of document.guidance_rules) {
    raise(guidance_rule, row.project_key, row.seq);
  }
  return { artifact, brief, decision, delivery, guidance_change, guidance_rule, node, seed };
}

/**
 * The counters a project must carry AFTER an import: never below the highest
 * sequence of its kind the document actually brings (MMR-379).
 *
 * The carried counter is not trusted on its own. A hand-edited or
 * foreign-backend document can state a counter BELOW the sequences it also
 * carries, and a store that wrote it verbatim would re-hand an identity the
 * same import just wrote — the next create would then die on a raw primary-key
 * violation. The allocator never moves backwards, so the written
 * value is the greatest of what the document claims and what it contains.
 */
function importedCounters(carried: CarriedSequences, project: ExportedProject): ExportedCounters {
  return {
    artifact: Math.max(project.counters.artifact, carried.artifact.get(project.key) ?? 0),
    brief: Math.max(project.counters.brief, carried.brief.get(project.key) ?? 0),
    decision: Math.max(project.counters.decision, carried.decision.get(project.key) ?? 0),
    delivery: Math.max(project.counters.delivery, carried.delivery.get(project.key) ?? 0),
    guidance_change: Math.max(
      project.counters.guidance_change,
      carried.guidance_change.get(project.key) ?? 0,
    ),
    guidance_rule: Math.max(
      project.counters.guidance_rule,
      carried.guidance_rule.get(project.key) ?? 0,
    ),
    node: Math.max(project.counters.node, carried.node.get(project.key) ?? 0),
    seed: Math.max(project.counters.seed, carried.seed.get(project.key) ?? 0),
  };
}

/** An otherwise-valid document with no records — the `fresh` mode's empty target. */
const EMPTY_COLLECTIONS = {
  agreements: [],
  annotations: [],
  artifacts: [],
  bodySections: [],
  briefs: [],
  checklist_items: [],
  decisions: [],
  deliveries: [],
  delivery_findings: [],
  delivery_follow_ups: [],
  edges: [],
  guidance_changes: [],
  guidance_history: [],
  guidance_relations: [],
  guidance_rules: [],
  nodes: [],
  projects: [],
  scratchpads: [],
  seeds: [],
  tags: [],
  task_checks: [],
  transitions: [],
  workflow_progress: [],
  workflow_revisions: [],
} satisfies Omit<StoreExport, 'exported_at' | 'schema_version'>;

/**
 * Raise a present project's counters to cover the identities being imported.
 * Each counter becomes the greater of itself and the floor, spelled as a
 * `CASE` because `greatest` is not portable SQL.
 */
async function raiseCounters(
  tx: Transaction<DB>,
  {
    counters,
    guidance_number,
    key,
  }: { counters: ExportedCounters; guidance_number: number; key: string },
): Promise<void> {
  await tx
    .updateTable('project')
    .set((eb) => {
      const atLeast = (
        column:
          | 'guidance_number'
          | 'last_artifact_seq'
          | 'last_seed_seq'
          | 'last_seq'
          | 'last_delivery_seq'
          | 'last_decision_seq'
          | 'last_brief_seq'
          | 'last_guidance_change_seq'
          | 'last_guidance_rule_seq',
        floor: number,
      ): Expression<number> =>
        eb.case().when(column, '<', floor).then(floor).else(eb.ref(column)).end();
      return {
        guidance_number: atLeast('guidance_number', guidance_number),
        last_artifact_seq: atLeast('last_artifact_seq', counters.artifact),
        last_brief_seq: atLeast('last_brief_seq', counters.brief),
        last_decision_seq: atLeast('last_decision_seq', counters.decision),
        last_delivery_seq: atLeast('last_delivery_seq', counters.delivery),
        last_guidance_change_seq: atLeast('last_guidance_change_seq', counters.guidance_change),
        last_guidance_rule_seq: atLeast('last_guidance_rule_seq', counters.guidance_rule),
        last_seed_seq: atLeast('last_seed_seq', counters.seed),
        last_seq: atLeast('last_seq', counters.node),
      };
    })
    .where('key', '=', key)
    .execute();
}

/** One exported node as its row — `description` and `next` ride the sections. */
function nodeValues(node: Node, dialect: StoreDialect): Insertable<NodeTable> {
  return {
    block_owner: node.block_owner,
    branch: node.branch,
    completed_at: node.completed_at,
    created_at: node.created_at,
    delivery: node.delivery,
    description: null,
    external_ref: node.external_ref,
    grooming: node.grooming,
    harness: node.harness,
    hold: node.hold,
    hold_reason: node.hold_reason,
    host: node.host,
    id: node.id,
    lifecycle: node.lifecycle,
    open_ended: node.open_ended === null ? null : dialect.codecs.bool.encode(node.open_ended),
    parent_id: node.parent_id,
    priority: node.priority,
    project_key: node.project_id,
    rank: node.rank,
    seq: node.seq,
    session: node.session,
    size: node.size,
    summary: node.summary,
    target: node.target,
    title: node.title,
    type: node.type,
    updated_at: node.updated_at,
    upstream: node.upstream,
    worker_harness: node.worker_harness,
    worker_session: node.worker_session,
  };
}

/**
 * Run `read` over the whole store's stored facts, streamed within one
 * consistent snapshot. The snapshot stays open until `read` finishes, so a slow
 * reader holds a Postgres repeatable-read transaction (holding back vacuum) or
 * a SQLite WAL read mark (blocking checkpoints).
 */
export function readSqlExport<T>(
  db: Kysely<DB>,
  dialect: StoreDialect,
  read: (stream: StoreExportStream) => Promise<T>,
): Promise<T> {
  return dialect.snapshot(db, async (tx) => read(await streamSqlStore(tx, dialect)));
}
