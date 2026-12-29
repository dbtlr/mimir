import type {
  AgreementRecord,
  BriefView,
  DeliveryFollowUpRecord,
  ChecklistRecord,
  DecisionView,
  DeliveryFindingRecord,
  DeliveryRecord,
  GuidanceChangeView,
  GuidanceCheckView,
  GuidanceDraftView,
  GuidanceHistory,
  GuidanceRuleView,
  GuidanceSnapshot,
  GuidanceVersionView,
  HistoryEntry,
  Scratchpad,
  TaskCheckView,
  WorkflowProgressRecord,
  WorkflowSettings,
} from '@mimir/contract';

import type { ArtifactRecord } from './artifacts/store';
import type { NextFacet } from './body-sections/store';
import type { StoredDeliveryEvent } from './deliveries/store';
import { parseId } from './ids';
import type { Dependency, Node, Project } from './model';
import type { SeedRecord } from './seeds/store';
import type { NewAnnotationRecord, NewTagRecord, NewTransitionRecord, Store } from './store';

/**
 * The backend-neutral transfer document — every STORED
 * FACT one `Store` holds, in one shape both backends export and import with
 * identity (ids, sequences, timestamps) preserved. Migrating between backends is
 * an export/import pair on the seam.
 *
 * **It carries the facts the seam surfaces, and a copy must never be narrower
 * than the store.** A silently narrower document would be a backup missing the
 * very records the operator most needs. The relational schema makes every state
 * a tolerant read would drop (an orphaned node, a dangling edge, an identity
 * collision) unrepresentable, so the export has nothing to omit and the
 * "portable backup" claim holds.
 *
 * **Stored facts only.** Nothing derived crosses this boundary: no status word,
 * no rollup, no predicate (the core recomputes all of it on the target from these same
 * inputs). A fact that a `Store` read
 * synthesizes rather than persists (a tag's `created_at`, taken from its
 * owning entity's `created_at`) is likewise absent: the import restores the fact it was
 * synthesized from, and the target re-synthesizes it identically.
 *
 * **Shapes are the seam's own.** Every collection is typed from the record the
 * `Store` seam already speaks ({@link Project}, {@link Node}, {@link Dependency},
 * {@link NewTagRecord}, {@link NewAnnotationRecord}, {@link ArtifactRecord},
 * {@link SeedRecord}, {@link Scratchpad}, {@link NextFacet},
 * {@link NewTransitionRecord}); a bespoke field appears only where no seam
 * record carries the fact, and is commented where it does.
 */

/** A transition-log row with the caller it was written by. */
export type ExportedTransition = NewTransitionRecord & { caller: string | null };

export type ExportedDecision = Omit<DecisionView, 'option_details'> & {
  option_details: (string | null)[] | null;
};

/** The task or the artifact a rule came from: exactly one of the two is set. */
export type ExportedGuidanceSource = { task: string | null; artifact: string | null };

/** A guidance rule with its settled versions, first to last, and its tags and sources as sets. */
export type ExportedGuidanceRule = Pick<
  GuidanceRuleView,
  'created_at' | 'id' | 'kind' | 'project_key' | 'retired_at' | 'seq' | 'tags' | 'updated_at'
> & { sources: ExportedGuidanceSource[]; versions: GuidanceVersionView[] };

/** One check of a guidance change with its findings, in number order, and the exact text it read. */
export type ExportedGuidanceCheck = Omit<GuidanceCheckView, 'current' | 'snapshot'> & {
  snapshot: GuidanceSnapshot;
};

/**
 * A guidance change with every draft it was given, removed ones included, in the
 * order they joined, every check of it, and the ids of the work it links.
 */
export type ExportedGuidanceChange = Pick<
  GuidanceChangeView,
  | 'created_at'
  | 'guidance_number'
  | 'id'
  | 'lifecycle'
  | 'outcome_reason'
  | 'project_key'
  | 'reason'
  | 'revision'
  | 'seq'
  | 'title'
  | 'updated_at'
> & { checks: ExportedGuidanceCheck[]; drafts: GuidanceDraftView[]; follow_ups: string[] };

/** One check of a task, with the text it read and the rules it named. */
export type ExportedTaskCheck = TaskCheckView & { task: string };

/** One save of a project's workflow settings, whole. */
export type ExportedWorkflowRevision = {
  project_key: string;
  revision: number;
  saved_at: string;
  settings: WorkflowSettings;
};

/** Two related rules, the lower sequence in `rule_id`. */
export type ExportedGuidanceRelation = { rule_id: string; related_id: string };

/**
 * The transfer document's own schema version, bumped on any shape change so an
 * older binary refuses a document it would read lossily. Compatibility and
 * defaults are documented in docs/schema/transfer.md.
 */
export const STORE_EXPORT_SCHEMA_VERSION = 28;

/**
 * Every version this binary imports. A version-1 document predates `grooming`
 * and imports with each task `not_groomed`; a version-1 or -2 document predates
 * `block_owner`, so each blocked task imports with the owner its `upstream`
 * implies (`others` with one, else `you`); a document older than version 4
 * predates `pinned`, so each project imports unpinned; one older than version 5
 * predates `remote`, so each project imports without one; one older than
 * version 16 predates `briefed`, so each project imports with the brief off; one older than version 17 predates briefs, so it imports with none and a zero brief counter. Before
 * version 18 a delivery stop and its history default to the operator; one older
 * than version 19 predates `caller`, so each history row imports with none; one
 * older than version 20 predates discarded scratchpads, so each pad imports
 * live; one older than version 21 predates guidance, so it imports with none
 * and zero guidance counters; one older than version 22 predates checks, so each
 * change imports with none, and its approved changes are numbered by when they closed;
 * one older than version 23 predates guidance follow-ups and where a check ran, so
 * each change imports with no links and each check with neither; one older than
 * version 24 predates task checks, so it imports with none. Before version 25
 * there are no agreements, and before version 26 no workflow settings, so each
 * project imports with the defaults. Versions 25 and 26 have only full approvals. Before
 * version 28 there is no workflow progress, so each task and delivery imports with none.
 * At every version, a done or abandoned task imports unheld (MMR-616): a `blocked`
 * or `parked` hold an older binary's terminal verbs left is released, as is a
 * stray reason beside no hold.
 */
export const READABLE_STORE_EXPORT_SCHEMA_VERSIONS: readonly number[] = [
  1,
  2,
  3,
  4,
  5,
  6,
  7,
  8,
  9,
  10,
  11,
  12,
  13,
  14,
  15,
  16,
  17,
  18,
  19,
  20,
  21,
  22,
  23,
  24,
  25,
  26,
  27,
  STORE_EXPORT_SCHEMA_VERSION,
];

/**
 * One project's sequence-allocation state: the highest sequence
 * handed out per kind, one counter per id grammar (`KEY-N`, `KEY-aN`, `KEY-sN`, `KEY-dN`, `KEY-qN`, `KEY-bN`, `KEY-gN`, `KEY-cN`).
 *
 * Carried explicitly: the store keeps them as columns and must write them at
 * import, so the document states them rather than making a backend re-derive
 * another's allocator state.
 */
export type ExportedCounters = {
  node: number;
  artifact: number;
  seed: number;
  delivery: number;
  decision: number;
  brief: number;
  guidance_rule: number;
  guidance_change: number;
};

/** A project row plus its allocation state. */
export type ExportedProject = Project & {
  counters: ExportedCounters;
  /** How many guidance changes the project has approved. */
  guidance_number: number;
};

/**
 * One tag application. `created_at` is deliberately absent: a tag set is
 * plain strings and the read path synthesizes the timestamp from the
 * owning entity's `created_at`, which the import preserves.
 */
export type ExportedTag = NewTagRecord;

/**
 * An artifact with its frozen content. `source_scratch` is the one
 * fact no seam record carries — {@link ArtifactRecord} omits it, but
 * `ArtifactStore.findBySourceScratch` reads it back, so it is stored and must
 * survive the round trip.
 *
 * `tags` and `links` are in {@link canonicalSetOrder} (MMR-380). Both are sets
 * (links are anchors), so their order is not a fact, and each
 * database reads them under its own collation — the export fixes one order so
 * the two backends emit the same record.
 */
export type ExportedArtifact = ArtifactRecord & {
  content: string;
  source_scratch: string | null;
};

/**
 * A seed with its `## Seed Description` prose and its own `## History`. Seed
 * transitions are NOT in {@link StoreExport.transitions}: that feed is
 * entity-keyed to nodes and projects. Each exported seed carries
 * its own log.
 */
export type ExportedSeed = SeedRecord & {
  description: string | null;
  history: readonly HistoryEntry[];
};

/**
 * The owned prose sections of one document, keyed by its canonical stem (a bare
 * `KEY` for a project, `KEY-seq` for a node). `description` is a node's
 * `## Task Description` — body-authoritative since MMR-162, which is why
 * {@link Node.description} reads null off a working set. The `annotations` and
 * `history` body facets are their own top-level collections.
 *
 * `next` is the `## Next` direction narrative (MMR-321) as the whole
 * {@link NextFacet}, prose AND heading presence. Presence is a stored fact the
 * prose cannot carry: a hand-emptied `## Next` is present with null text, and an
 * export of the text alone would drop the heading on import — the section would
 * come back absent, and the next write would INSERT rather than replace it.
 */
export type ExportedBodySections = {
  stem: string;
  description?: string | null;
  next: NextFacet;
};

/**
 * One whole store's stored facts. Each collection is justified against "what
 * would a `Store` read surface that this omits?".
 */
export type StoreExport = {
  /** Daily briefs and their read marks, in project-key then brief-sequence order. */
  briefs: readonly BriefView[];
  /** A task's checklist items, in project-key, task-sequence, then number order. */
  checklist_items: readonly ChecklistRecord[];
  decisions: readonly ExportedDecision[];
  /** A delivery's limitations and declined findings, in project-key, delivery-sequence, then number order. */
  delivery_findings: readonly DeliveryFindingRecord[];
  delivery_follow_ups: readonly DeliveryFollowUpRecord[];
  /** Guidance changes with their drafts and checks, in project-key then change-sequence order. */
  guidance_changes: readonly ExportedGuidanceChange[];
  /** The guidance log in insertion order: that order is the stored fact. */
  guidance_history: readonly GuidanceHistory[];
  /** Related rules, by project key, then each rule's sequence. */
  guidance_relations: readonly ExportedGuidanceRelation[];
  /** Guidance rules in project-key then rule-sequence order. */
  guidance_rules: readonly ExportedGuidanceRule[];
  schema_version: typeof STORE_EXPORT_SCHEMA_VERSION;
  /** When this document was produced — the only field a re-export may differ in. */
  exported_at: string;
  /** Every project, archived included, with its per-kind sequence counters. */
  projects: readonly ExportedProject[];
  /** Every node. `description` is null here; the prose rides `bodySections`. */
  nodes: readonly Node[];
  /** The prerequisite edges — whole-store, because they cross project bounds. */
  edges: readonly Dependency[];
  /** Node and project tag applications, per entity in {@link canonicalSetOrder}.
   * An artifact's tags ride its own record ({@link ExportedArtifact} is an
   * {@link ArtifactRecord}); a second copy here would be two sources for one
   * fact. Seeds carry no tags. */
  tags: readonly ExportedTag[];
  /** The `## Annotations` notes. Node-only — projects carry no such section. */
  annotations: readonly NewAnnotationRecord[];
  /** Artifacts with their frozen bodies. */
  artifacts: readonly ExportedArtifact[];
  /** Seeds with their description prose and lifecycle history. */
  seeds: readonly ExportedSeed[];
  /** Each project's agreements by number, with member order preserved. */
  agreements: readonly AgreementRecord[];
  /** Task checks, in project-key, task-sequence, then number order. */
  task_checks: readonly ExportedTaskCheck[];
  /** Every saved revision of the workflow settings, in project-key then revision order. */
  workflow_revisions: readonly ExportedWorkflowRevision[];
  /** The progress of tasks and deliveries, by id in {@link canonicalStringOrder}, then number. */
  workflow_progress: readonly WorkflowProgressRecord[];
  deliveries: readonly (DeliveryRecord & {
    history: StoredDeliveryEvent[];
  })[];
  /** Temporary episode documents, whole (their body sections are typed state). */
  scratchpads: readonly Scratchpad[];
  /** The owned prose sections of projects and nodes. */
  bodySections: readonly ExportedBodySections[];
  /** The `## History` rows of projects and nodes, entity-keyed, with
   * their resume-handle echoes, in {@link canonicalTransitionOrder}. */
  transitions: readonly ExportedTransition[];
};

/**
 * The one order every backend emits {@link StoreExport.transitions} in
 * (MMR-380): project rows first, by key; then node rows, by project key and
 * numeric sequence; within an entity, the rows in the order given — which each
 * backend supplies as insertion order. That per-entity order is the stored fact; the
 * grouping across entities is a convention, fixed here so two
 * backends holding the same facts emit equal collections ({@link canonicalJson}
 * then makes two such documents equal byte for byte). A global
 * timestamp order was rejected: it is not a stored fact, a clock-skewed
 * history need not be monotonic, and sorting on it would reorder an entity's
 * history on the way through.
 *
 * Stable: ties (same entity) keep their input order.
 */
export function canonicalTransitionOrder<Row extends NewTransitionRecord>(
  rows: readonly Row[],
): Row[] {
  return rows
    .map((row, index) => ({ index, key: entityRank(row), row }))
    .toSorted((a, b) => compareEntityRank(a.key, b.key) || a.index - b.index)
    .map((entry) => entry.row);
}

/** `kind` ranks the entity families: projects, then nodes, then anything the
 * id grammar does not parse. */
type EntityRank = { kind: 0 | 1 | 2; key: string; seq: number };

/** Projects rank before nodes; a node's rank is its project key then sequence.
 * The node id is read with {@link parseId} rather than split by hand: a suffix
 * that is not a number would otherwise rank as `NaN`, which compares false
 * against everything and leaves the sort's result undefined. Such an id has no
 * numeric rank to give, so it sorts last, by the whole id. */
function entityRank(row: NewTransitionRecord): EntityRank {
  if (row.node_id === undefined || row.node_id === null) {
    return { key: row.project_id ?? '', kind: 0, seq: 0 };
  }
  const ref = parseId(row.node_id);
  return ref === null
    ? { key: row.node_id, kind: 2, seq: 0 }
    : { key: ref.key, kind: 1, seq: ref.seq };
}

function compareEntityRank(a: EntityRank, b: EntityRank): number {
  return a.kind - b.kind || canonicalStringOrder(a.key, b.key) || a.seq - b.seq;
}

/**
 * The one comparator every set in a transfer document is ordered by (MMR-380).
 *
 * Deliberately code-unit order — plain `<`/`>` on the strings — and so free of
 * both a locale (`localeCompare` ranks `Draft` beside `draft`) and a database
 * collation (SQL `ORDER BY` ranks under the server's, which the operator sets,
 * not us). Either one makes two backends holding the same facts emit different
 * documents the moment a tag is capitalized or punctuated, which a re-export
 * then shows as a difference and a resume refuses over.
 */
export function canonicalStringOrder(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  return a > b ? 1 : 0;
}

/** A set's values in {@link canonicalStringOrder} — a sorted copy, never in place. */
export function canonicalSetOrder(values: readonly string[]): string[] {
  return [...values].toSorted(canonicalStringOrder);
}

/**
 * A store's transfer document read for streaming (MMR-927): every collection
 * yields its records in document order. Artifacts are read a page at a time
 * and most other collections when a consumer reaches them, but the collections
 * derived from the nodes (projects, nodes, edges, tags, annotations, prose
 * sections, transitions) are read before the consumer starts and held until
 * it ends. It is valid only inside the {@link Store.readExport} call that
 * produced it, which holds the store's one snapshot.
 */
export type StoreExportStream = {
  readonly [Key in keyof StoreExport]: StoreExport[Key] extends readonly (infer Row)[]
    ? AsyncIterable<Row>
    : StoreExport[Key];
};

/** What a transfer command reports about a document it wrote. */
export type ExportSummary = {
  counts: {
    artifacts: number;
    nodes: number;
    projects: number;
    scratchpads: number;
    seeds: number;
  };
  exportedAt: string;
  schemaVersion: number;
};

/** Receives a written document's text, chunk by chunk, in order. */
export type ExportWrite = (chunk: string) => Promise<void> | void;

/**
 * Write `store`'s transfer document through `write`, as the file every transfer
 * command writes: {@link canonicalJson} with a trailing newline, so two
 * backends' documents of the same facts are equal as files and a diff shows the
 * facts that changed. The document is never held whole (MMR-927).
 */
export function writeExportedDocument(
  store: Pick<Store, 'readExport'>,
  write: ExportWrite,
): Promise<ExportSummary> {
  return store.readExport((stream) => writeCanonicalDocument(stream, write));
}

/**
 * Read a streamed document whole: the materialized {@link Store.export}. Named
 * key by key, so a collection added to the document cannot be left out here.
 */
export async function collectStoreExport(stream: StoreExportStream): Promise<StoreExport> {
  return {
    agreements: await Array.fromAsync(stream.agreements),
    annotations: await Array.fromAsync(stream.annotations),
    artifacts: await Array.fromAsync(stream.artifacts),
    bodySections: await Array.fromAsync(stream.bodySections),
    briefs: await Array.fromAsync(stream.briefs),
    checklist_items: await Array.fromAsync(stream.checklist_items),
    decisions: await Array.fromAsync(stream.decisions),
    deliveries: await Array.fromAsync(stream.deliveries),
    delivery_findings: await Array.fromAsync(stream.delivery_findings),
    delivery_follow_ups: await Array.fromAsync(stream.delivery_follow_ups),
    edges: await Array.fromAsync(stream.edges),
    exported_at: stream.exported_at,
    guidance_changes: await Array.fromAsync(stream.guidance_changes),
    guidance_history: await Array.fromAsync(stream.guidance_history),
    guidance_relations: await Array.fromAsync(stream.guidance_relations),
    guidance_rules: await Array.fromAsync(stream.guidance_rules),
    nodes: await Array.fromAsync(stream.nodes),
    projects: await Array.fromAsync(stream.projects),
    schema_version: stream.schema_version,
    scratchpads: await Array.fromAsync(stream.scratchpads),
    seeds: await Array.fromAsync(stream.seeds),
    tags: await Array.fromAsync(stream.tags),
    task_checks: await Array.fromAsync(stream.task_checks),
    transitions: await Array.fromAsync(stream.transitions),
    workflow_progress: await Array.fromAsync(stream.workflow_progress),
    workflow_revisions: await Array.fromAsync(stream.workflow_revisions),
  };
}

/** A write is gathered to about this many characters, so a board of small records is not one write each. */
const WRITE_CHUNK = 64 * 1024;

/**
 * Write `stream` as exactly the text `${canonicalJson(document)}\n` would be for
 * the collected document, one record at a time: the top-level keys in
 * {@link canonicalStringOrder}, each value at the indent `JSON.stringify` gives
 * it at that depth. A record's own text is {@link canonicalJson} of it, so the
 * two cannot disagree on a key order or an escape.
 */
export async function writeCanonicalDocument(
  stream: StoreExportStream,
  write: ExportWrite,
): Promise<ExportSummary> {
  let pending = '';
  const emit = async (text: string): Promise<void> => {
    pending += text;
    if (pending.length >= WRITE_CHUNK) {
      const chunk = pending;
      pending = '';
      await write(chunk);
    }
  };
  const counts = new Map<string, number>();
  const members: Readonly<Record<string, unknown>> = stream;
  const keys = canonicalSetOrder(Object.keys(members));
  await emit('{\n');
  for (const [index, key] of keys.entries()) {
    const member = members[key];
    await emit(`  ${JSON.stringify(key)}: `);
    if (isAsyncIterable(member)) {
      let count = 0;
      for await (const record of member) {
        await emit(`${count === 0 ? '[\n' : ',\n'}    ${indented(canonicalJson(record), '    ')}`);
        count += 1;
      }
      await emit(count === 0 ? '[]' : '\n  ]');
      counts.set(key, count);
    } else {
      await emit(indented(canonicalJson(member), '  '));
    }
    await emit(index < keys.length - 1 ? ',\n' : '\n');
  }
  await write(`${pending}}\n`);
  const counted = (key: keyof StoreExport): number => counts.get(key) ?? 0;
  return {
    counts: {
      artifacts: counted('artifacts'),
      nodes: counted('nodes'),
      projects: counted('projects'),
      scratchpads: counted('scratchpads'),
      seeds: counted('seeds'),
    },
    exportedAt: stream.exported_at,
    schemaVersion: stream.schema_version,
  };
}

/** `text` with every line after its first moved right by `pad`; JSON text keeps its newlines out of strings. */
function indented(text: string, pad: string): string {
  return text.replaceAll('\n', `\n${pad}`);
}

function isAsyncIterable(value: unknown): value is AsyncIterable<unknown> {
  return typeof value === 'object' && value !== null && Symbol.asyncIterator in value;
}

/**
 * A transfer document as the bytes a file holds (MMR-380): the document's own
 * two-space indent, with every object's keys in {@link canonicalStringOrder}
 * and every array left in the order it was given.
 *
 * Key order is not a fact. Each backend builds its records its own way — by
 * spreading a seam record or writing an object literal — so two
 * documents equal AS VALUES serialize to files whose lines almost all differ,
 * and `diff` of two backups of the same board reads as a rewrite. Sorting the
 * keys on the way out makes the file the value: same facts, same bytes.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(withSortedKeys(value), null, 2);
}

function withSortedKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item: unknown) => withSortedKeys(item));
  }
  if (!isRecord(value)) {
    return value;
  }
  const sorted: Record<string, unknown> = {};
  for (const key of canonicalSetOrder(Object.keys(value))) {
    sorted[key] = withSortedKeys(value[key]);
  }
  return sorted;
}

/** Any non-null object — the only value whose keys have an order to fix. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * How an import treats the target.
 *
 * - `fresh` — the target holds none of the imported projects. Refused, before
 *   anything is written, when any imported project key already exists.
 * - `resume` — re-run of the same document after a partial import. Every
 *   record already present with content identical to what this import would
 *   write is skipped; a present record whose content differs refuses.
 */
export type ImportMode = 'fresh' | 'resume';

export type ImportOptions = {
  mode: ImportMode;
  /**
   * Preview (MMR-380): run every check and decision an apply would run —
   * schema version, single-valued identities, the fresh-mode project fence,
   * the resume-mode skip-or-refuse per record — and report the outcome, but
   * write nothing. The default for the operator command is a preview; `--apply`
   * clears this.
   */
  dryRun: boolean;
};

/** What one import did — or, on a preview, what an apply would do. */
export type ImportReport = {
  mode: ImportMode;
  /** False on a preview: the counts describe an apply that did not happen. */
  applied: boolean;
  /** Documents this run wrote (or would write). */
  created: number;
  /** Documents already present and identical, left untouched (`resume` only). */
  skipped: number;
};
