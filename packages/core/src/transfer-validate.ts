import {
  DELIVERY_HOLD_VALUES,
  DELIVERY_LIFECYCLE_VALUES,
  DELIVERY_MEMBER_EVENT_VALUES,
  FIELD_FACTS,
  canonicalIdOf,
  storedTags,
  tagRefusal,
} from '@mimir/contract';
import { isMember } from '@mimir/helpers';

import { hasRedundantWorker } from './assignment';
import { checklistFaults } from './checklist/validate';
import { cycleEdges } from './cycles';
import { briefFaults } from './daily-brief/transfer';
import { decisionFaults } from './decisions/validate';
import { followUpFaults } from './deliveries/follow-up-validate';
import { deliveryReferenceFault } from './deliveries/membership';
import { isTerminalDelivery } from './deliveries/store';
import { deliveryFindingFaults, journalFaults } from './deliveries/validate';
import { validation } from './errors';
import type { StoreExport } from './export';
import {
  READABLE_STORE_EXPORT_SCHEMA_VERSIONS,
  canonicalSetOrder,
  canonicalStringOrder,
} from './export';
import { taskCheckFaults } from './guidance/task-check-validate';
import { guidanceFaults } from './guidance/validate';
import {
  isSeedRef,
  parseId,
  renderArtifactRef,
  renderDeliveryRef,
  renderId,
  renderSeedRef,
} from './ids';
import { findTextFault, TEXT_FAULT_WORDS, textFaultOf } from './mutations/stored-text';
import { isRankable, MAX_RANK, RANK_STEP } from './rank';
import { lintScratchpadValue } from './scratchpads/codec';
import { isCanonicalInstant } from './time';
import { agreementFaults } from './transfer-agreements';
import {
  legacyTransferSchema,
  recordsStop,
  transferSchema,
  transferSchemaBeforeAgreements,
  transferSchemaBeforeChecks,
  transferSchemaBeforeFollowUps,
  transferSchemaBeforeGuidance,
  transferSchemaBeforeMemberOnly,
  transferSchemaBeforeProgress,
  transferSchemaBeforeTaskChecks,
  transferSchemaBeforeWorkflow,
} from './transfer-schema';
import { progressFaults } from './workflow/progress';
import { workflowFaults } from './workflow/validate';

/**
 * Transfer-document validation shared by every backend's import. The document is
 * backend-neutral, so the faults it can carry are
 * backend-neutral too — one implementation, or two backends would disagree
 * about which documents are importable.
 */

/** The values each kind of delivery history row moves between; a member row is an event. */
const DELIVERY_HISTORY_VALUES: Readonly<Record<'hold' | 'lifecycle', readonly string[]>> = {
  hold: DELIVERY_HOLD_VALUES,
  lifecycle: DELIVERY_LIFECYCLE_VALUES,
};

/**
 * The facts a delivery carries that no verb can write: a blank
 * title, a held terminal record, a hold and reason that disagree, a
 * non-canonical instant, or a history row outside its kind's values. Each
 * problem is worded to follow the delivery's id.
 */
function deliveryFaults(delivery: StoreExport['deliveries'][number]): string[] {
  const problems: string[] = [];
  if (delivery.title.trim() === '') {
    problems.push('title is blank');
  }
  for (const field of ['created_at', 'updated_at'] as const) {
    if (!isCanonicalInstant(delivery[field])) {
      problems.push(`${field} must be a canonical instant`);
    }
  }
  if (isTerminalDelivery(delivery.lifecycle) && delivery.hold !== 'none') {
    problems.push('terminal delivery must have no hold');
  }
  if ((delivery.hold === 'none') !== (delivery.hold_reason === null)) {
    problems.push('hold reason disagrees with hold');
  }
  if ((delivery.hold === 'stopped') !== (delivery.block_owner !== null)) {
    problems.push('block_owner must be set exactly while stopped');
  }
  for (const entry of delivery.history) {
    if (recordsStop(entry) !== (entry.block_owner !== null)) {
      problems.push('history block_owner must be set exactly when entering or leaving a stop');
    }
    if (!isCanonicalInstant(entry.at)) {
      problems.push('history at must be a canonical instant');
    }
    if (entry.kind === 'member') {
      const event = entry.to_value ?? '';
      if (
        entry.from_value !== null ||
        entry.task === null ||
        !isMember(event, DELIVERY_MEMBER_EVENT_VALUES)
      ) {
        problems.push('invalid member history');
      }
      continue;
    }
    if (entry.task !== null) {
      problems.push('only member history names a task');
    }
    const values = DELIVERY_HISTORY_VALUES[entry.kind];
    if (!values.includes(entry.from_value ?? '') || !values.includes(entry.to_value ?? '')) {
      problems.push(`${entry.kind} history must move between ${entry.kind} values`);
    }
  }
  return problems;
}

/** How many offending identities a refusal names before it stops. */
export const REFUSAL_SAMPLE = 20;

/** The first {@link REFUSAL_SAMPLE} names, with a count of whatever is left —
 * a refusal must be actionable without printing a whole store. */
export function namedSample(names: readonly string[]): string {
  const shown = names.slice(0, REFUSAL_SAMPLE).join(', ');
  const rest = names.length - REFUSAL_SAMPLE;
  return rest > 0 ? `${shown} (and ${String(rest)} more)` : shown;
}

/**
 * Refuse a transfer document whose collections claim one identity twice, BEFORE
 * anything is written (the fence a fresh import already sets for projects,
 * widened to every identity kind).
 *
 * An identity is a single record's whole claim on the target — a primary key
 * in the SQL store — so two records claiming it are two documents competing
 * for one place. The import would write one and then refuse
 * on the other, leaving the target half-written for a fault that was visible in
 * the document all along. A fail-closed export cannot PRODUCE such a document —
 * it refuses on the source collision first — but an import reads whatever it is
 * handed, including a hand-edited or foreign-backend document.
 */
export function assertSingleValuedIdentities(document: StoreExport): void {
  const seen = new Set<string>();
  const duplicates: string[] = [];
  const claim = (identity: string): void => {
    if (seen.has(identity)) {
      duplicates.push(identity);
      return;
    }
    seen.add(identity);
  };
  for (const project of document.projects) {
    claim(`project ${project.key}`);
  }
  for (const node of document.nodes) {
    claim(`node ${node.id}`);
  }
  for (const artifact of document.artifacts) {
    claim(`artifact ${renderArtifactRef(artifact)}`);
  }
  for (const seed of document.seeds) {
    claim(`seed ${renderSeedRef(seed)}`);
  }
  for (const row of document.deliveries) {
    claim(`delivery ${row.id}`);
  }
  for (const row of [...document.guidance_rules, ...document.guidance_changes]) {
    claim(`guidance ${row.id}`);
  }
  for (const pad of document.scratchpads) {
    claim(`scratchpad ${pad.id}`);
  }
  if (duplicates.length > 0) {
    throw validation(
      `the transfer document claims one identity twice: ${namedSample(duplicates)}`,
      'every identity is a canonical path, so two records claiming one would half-write the target — repair the document before importing it',
    );
  }
}

/** The shape a document of `version` is read by. */
function schemaOf(version: number) {
  if (version < 18) {
    return legacyTransferSchema;
  }
  if (version < 21) {
    return transferSchemaBeforeGuidance;
  }
  if (version < 22) {
    return transferSchemaBeforeChecks;
  }
  if (version < 23) {
    return transferSchemaBeforeFollowUps;
  }
  if (version < 24) {
    return transferSchemaBeforeTaskChecks;
  }
  if (version < 25) {
    return transferSchemaBeforeAgreements;
  }
  if (version < 26) {
    return transferSchemaBeforeWorkflow;
  }
  if (version < 27) {
    return transferSchemaBeforeMemberOnly;
  }
  return version < 28 ? transferSchemaBeforeProgress : transferSchema;
}

/** Parse once at each Store import boundary, before target access or writes. */
export function parseTransferDocument(input: unknown): StoreExport {
  let schema: ReturnType<typeof schemaOf> = transferSchema;
  let numbered = true;
  if (typeof input === 'object' && input !== null && 'schema_version' in input) {
    const version = input.schema_version;
    if (!READABLE_STORE_EXPORT_SCHEMA_VERSIONS.some((v) => v === version)) {
      throw validation(
        `unsupported transfer document schema version ${String(version)}`,
        `this binary reads schema versions ${READABLE_STORE_EXPORT_SCHEMA_VERSIONS.join(', ')}`,
      );
    }
    schema = schemaOf(Number(version));
    numbered = Number(version) >= 22;
  }
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw validation(
      `invalid transfer document: ${namedSample(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`))}`,
      'repair the document before importing it',
    );
  }
  assertStorableText(parsed.data);
  const stated = numbered ? parsed.data : withGuidanceNumbers(parsed.data);
  const document = withRankableRanks(withCanonicalUpstreams(stated));
  assertSingleValuedIdentities(document);
  assertReferences(document);
  assertAcyclic(document);
  return withStoredTags(document);
}

/**
 * Refuse a document holding a NUL or half a character in any stored text, the
 * same rule every write applies. A document a SQLite store wrote can hold
 * either and would otherwise fail mid-import on PostgreSQL and roll back the
 * whole run. Each fault names the record and the field, such as
 * `nodes ACME-t1 title`.
 */
function assertStorableText(document: StoreExport): void {
  const faults: string[] = [];
  let onlyNuls = true;
  for (const [table, rows] of Object.entries(document)) {
    if (!Array.isArray(rows)) {
      continue;
    }
    for (const [index, row] of rows.entries()) {
      const found = findTextFault(row);
      if (found !== undefined) {
        const where = `${table} ${recordNameOf(table, row, index)} ${found.path}`;
        faults.push(`${where} ${TEXT_FAULT_WORDS[found.fault]}`);
        onlyNuls &&= found.fault === 'nul';
      }
    }
  }
  if (faults.length > 0) {
    throw validation(
      `invalid transfer document: ${namedSample(faults)}`,
      onlyNuls
        ? 'remove the NUL character from each field named before importing it; nothing was written'
        : 'remove or retype the character in each field named, often an emoji cut in two, before importing it; nothing was written',
    );
  }
}

/** The id of a table whose rows carry a project `key` and a `seq` and no `id`. */
const REF_RENDERERS: Record<string, (ref: { key: string; seq: number }) => string> = {
  artifacts: renderArtifactRef,
  seeds: renderSeedRef,
};

/** The fields that name a row: its own id first, then the record that owns it. */
const NAMING_FIELDS = [
  'id',
  'key',
  'stem',
  'entity_id',
  'node_id',
  'delivery',
  'task',
  'change_id',
  'rule_id',
  'project_id',
];

/** A row's own id or its owner's, else its position in its table. */
function recordNameOf(table: string, row: unknown, index: number): string {
  if (typeof row === 'object' && row !== null) {
    const fields = new Map(Object.entries(row));
    const key = fields.get('key');
    const seq = fields.get('seq');
    const render = REF_RENDERERS[table];
    if (render !== undefined && typeof key === 'string' && typeof seq === 'number') {
      const id = render({ key, seq });
      if (textFaultOf(id) === undefined) {
        return id;
      }
    }
    // Only the first the row carries: past a damaged id, the next would name another record.
    const name = NAMING_FIELDS.map((field) => fields.get(field)).find(
      (value) => typeof value === 'string',
    );
    if (name !== undefined && textFaultOf(name) === undefined) {
      return name;
    }
  }
  return `row ${String(index)}`;
}

/**
 * Every tag as a write stores it (MMR-995): trimmed, and spellings on one
 * record that trim to one tag kept once, so a backup an earlier release wrote
 * with padded tags restores as the tags the `in` filter matches. The tags of an
 * artifact or a guidance rule are a set, read back in canonical order, so a resume compares them so.
 */
function withStoredTags(document: StoreExport): StoreExport {
  const seen = new Set<string>();
  const tags = document.tags.flatMap((row) => {
    const tag = row.tag.trim();
    const key = `${row.entity_type}|${row.entity_id}|${tag}`;
    if (seen.has(key)) {
      return [];
    }
    seen.add(key);
    return [{ ...row, tag }];
  });
  const artifacts = document.artifacts.map((artifact) => ({
    ...artifact,
    tags: canonicalSetOrder(storedTags(artifact.tags)),
  }));
  const guidance_rules = document.guidance_rules.map((rule) => ({
    ...rule,
    tags: canonicalSetOrder(storedTags(rule.tags)),
  }));
  return { ...document, artifacts, guidance_rules, tags };
}

/**
 * Number the approved changes of a document written before they had numbers, as
 * migration `0040_guidance_check` numbers a store's: in each project by when they
 * closed, then by sequence. The project's number is the last of them.
 */
function withGuidanceNumbers(document: StoreExport): StoreExport {
  const last = new Map<string, number>();
  const numbers = new Map<string, number>();
  const approved = document.guidance_changes
    .filter(({ lifecycle }) => lifecycle === 'approved')
    .toSorted((a, b) => canonicalStringOrder(a.updated_at, b.updated_at) || a.seq - b.seq);
  for (const { id, project_key } of approved) {
    const number = (last.get(project_key) ?? 0) + 1;
    last.set(project_key, number);
    numbers.set(id, number);
  }
  return {
    ...document,
    guidance_changes: document.guidance_changes.map((change) => ({
      ...change,
      guidance_number: numbers.get(change.id) ?? null,
    })),
    projects: document.projects.map((project) => ({
      ...project,
      guidance_number: last.get(project.key) ?? 0,
    })),
  };
}

/**
 * An earlier release stored a padded `--upstream` as typed (`XYZ-s01`); read it
 * as its canonical seed id, as migration `0029_canonical_upstream` rewrites it
 * in a store, so an old export restores. Any other value is left to validation.
 */
function withCanonicalUpstreams(document: StoreExport): StoreExport {
  return {
    ...document,
    nodes: document.nodes.map((node) => ({ ...node, upstream: canonicalUpstream(node.upstream) })),
  };
}

/**
 * Every rankable task holds a rank. A document a person
 * wrote can leave one out, and an unranked ready task drops out of `next` and
 * Home's counts while the Tasks list still shows it. Each such task is appended
 * at the bottom of its project's order, in sequence order, as create would
 * place it. The parse has already cleared the rank of every task outside the set
 * (MMR-700), so the highest rank left is the project's. The ranks come from the
 * document alone: a fresh import owns its projects, and a resume derives the
 * same ranks the run it finishes stored.
 */
function withRankableRanks(document: StoreExport): StoreExport {
  const unranked = document.nodes
    .filter(
      (node) => node.type === 'task' && node.rank === null && isRankable(node.lifecycle, node.hold),
    )
    .toSorted((a, b) => a.seq - b.seq);
  if (unranked.length === 0) {
    return document;
  }
  const bottom = new Map<string, number>();
  for (const node of document.nodes) {
    if (node.rank !== null) {
      bottom.set(node.project_id, Math.max(bottom.get(node.project_id) ?? 0, node.rank));
    }
  }
  const appended = new Map<string, number>();
  for (const node of unranked) {
    const rank = (bottom.get(node.project_id) ?? 0) + RANK_STEP;
    // Stored past the largest rank, the board's own export would no longer import.
    if (rank > MAX_RANK) {
      throw validation(
        `cannot rank the unranked rankable tasks of project ${node.project_id}: appending them after its highest rank passes the largest rank, ${String(MAX_RANK)}`,
        `give those tasks ranks in the document, or lower project ${node.project_id}'s ranks, before importing it`,
      );
    }
    bottom.set(node.project_id, rank);
    appended.set(node.id, rank);
  }
  return {
    ...document,
    nodes: document.nodes.map((node) => {
      const rank = appended.get(node.id);
      return rank === undefined ? node : { ...node, rank };
    }),
  };
}

/** `upstream` as its canonical seed id when it is one spelled padded, else unchanged. */
function canonicalUpstream(upstream: string | null): string | null {
  const rewritten = upstream === null ? null : canonicalIdOf(upstream);
  return rewritten !== null && isSeedRef(rewritten) ? rewritten : upstream;
}

/** Relations resolve in the complete document, including on resume. */
function assertReferences(document: StoreExport): void {
  const projects = new Set(document.projects.map((project) => project.key));
  const nodes = new Map(document.nodes.map((node) => [node.id, node]));
  const deliveryProjects = new Map(document.deliveries.map((d) => [d.id, d.project_key]));
  const faults: string[] = [
    ...agreementFaults(document.agreements, nodes, deliveryProjects),
    ...briefFaults(document),
    ...decisionFaults(document),
    ...guidanceFaults({
      ...document,
      artifacts: document.artifacts.map((artifact) => ({
        id: renderArtifactRef(artifact),
        project_key: artifact.key,
      })),
      seeds: document.seeds.map((seed) => ({ id: renderSeedRef(seed) })),
    }),
    ...taskCheckFaults(document),
    ...workflowFaults(document),
    ...progressFaults(
      document.workflow_progress,
      nodes,
      deliveryProjects,
      document.workflow_revisions,
    ),
    ...followUpFaults(
      document.delivery_follow_ups,
      deliveryProjects,
      nodes,
      new Set(document.seeds.map((seed) => `${seed.key}-s${String(seed.seq)}`)),
    ),
    ...checklistFaults(document.checklist_items, nodes),
    ...deliveryFindingFaults(document.delivery_findings, deliveryProjects),
    ...journalFaults(
      document.scratchpads.map((pad) => ({
        delivery: pad.delivery,
        discarded: pad.discardedAt !== null,
        id: pad.id,
        project: pad.project,
      })),
      document.artifacts.map((artifact) => ({
        delivery: artifact.delivery,
        id: renderArtifactRef(artifact),
        project: artifact.key,
      })),
      deliveryProjects,
    ),
  ].map(({ id, message }) => `${id} ${message}`);
  const projectRef = (key: string, field: string): void => {
    if (!projects.has(key)) {
      faults.push(`${field} references missing project ${key}`);
    }
  };
  const nodeRef = (id: string, field: string, project?: string): void => {
    const node = nodes.get(id);
    if (node === undefined) {
      faults.push(`${field} references missing node ${id}`);
    } else if (project !== undefined && node.project_id !== project) {
      faults.push(`${field} references node ${id} outside project ${project}`);
    }
  };
  const deliveries = new Map(
    document.deliveries.map((d) => [
      d.id,
      { key: d.project_key, lifecycle: d.lifecycle, phase: d.phase },
    ]),
  );
  for (const node of document.nodes) {
    if (node.delivery !== null) {
      const fault = deliveryReferenceFault(node, deliveries.get(node.delivery));
      if (fault !== null) {
        faults.push(`node ${node.id}.delivery ${node.delivery} ${fault}`);
      }
    }
  }
  const approvals = new Map(
    document.agreements.map((a) => [`${a.project}/${String(a.number)}`, a]),
  );
  for (const delivery of document.deliveries) {
    projectRef(delivery.project_key, delivery.id);
    const phase = nodes.get(delivery.phase);
    if (delivery.id !== renderDeliveryRef({ key: delivery.project_key, seq: delivery.seq })) {
      faults.push(`${delivery.id} identity disagrees with project or seq`);
    }
    if (phase?.type !== 'phase' || phase.project_id !== delivery.project_key) {
      faults.push(`${delivery.id}.phase must name a phase in the same project`);
    }
    for (const problem of deliveryFaults(delivery)) {
      faults.push(`${delivery.id} ${problem}`);
    }
    const members = new Set<string>();
    let ready = 0;
    for (const entry of delivery.history) {
      if (
        entry.agreement_through !== undefined &&
        (entry.kind !== 'lifecycle' ||
          entry.to_value !== 'landed' ||
          delivery.lifecycle !== 'landed' ||
          entry.agreement_through < ready ||
          !approvals.has(`${delivery.project_key}/${String(entry.agreement_through)}`))
      ) {
        faults.push(`${delivery.id} landing must name a valid agreement cutoff for its project`);
      }
      if (entry.agreement_number !== undefined) {
        ready = entry.agreement_number;
        const approval = approvals.get(`${delivery.project_key}/${String(entry.agreement_number)}`);
        if (
          entry.kind !== 'lifecycle' ||
          entry.to_value !== 'milestone' ||
          !approval ||
          approval.member_only !== undefined ||
          (approval.delivery !== null && approval.delivery !== delivery.id) ||
          approval.members.length !== members.size ||
          approval.members.some((member) => !members.has(member.id))
        ) {
          faults.push(`${delivery.id} milestone approval must name an answer for its members`);
        }
      }
      if (entry.task !== null) {
        if (entry.to_value === 'joined') {
          members.add(entry.task);
        } else {
          members.delete(entry.task);
        }
        nodeRef(entry.task, delivery.id, delivery.project_key);
        const named = nodes.get(entry.task);
        if (named !== undefined && named.type !== 'task') {
          faults.push(
            `${delivery.id} member history names ${entry.task}, a ${named.type}, not a task`,
          );
        }
      }
    }
  }
  for (const node of document.nodes) {
    const identity = parseId(node.id);
    if (identity === null || node.id !== renderId({ key: node.project_id, seq: node.seq })) {
      faults.push(`node ${node.id} identity disagrees with project_id or seq`);
    }
    for (const field of Object.values(FIELD_FACTS)) {
      const applies = field.appliesTo.some((type) => type === node.type);
      if (!applies && node[field.key] !== null) {
        faults.push(`node ${node.id}.${field.key} does not apply to ${node.type}`);
      }
      if (applies && 'required' in field && field.required && node[field.key] === null) {
        faults.push(`node ${node.id}.${field.key} is required`);
      }
    }
    if (node.type === 'task' && node.hold === null) {
      faults.push(`node ${node.id}.hold is required`);
    }
    // The owner is meaningful only while the hold is `blocked` (MMR-438); the
    // parse has already derived a blocked task's missing owner.
    if (node.block_owner !== null && node.hold !== 'blocked') {
      faults.push(`node ${node.id}.block_owner is set only while the hold is blocked`);
    }
    // The reason is context for the current hold, so an unheld task has none
    // (MMR-621); the parse has already cleared a terminal task's stray reason.
    if (node.hold === 'none' && node.hold_reason !== null) {
      faults.push(`node ${node.id}.hold_reason must be null while the hold is none`);
    }
    if (node.lifecycle === 'queued' && (node.session === null || node.session.trim() === '')) {
      faults.push(`node ${node.id}.session is required while queued`);
    }
    if (node.worker_session !== null && node.worker_session.trim() === '') {
      faults.push(`node ${node.id}.worker_session must be nonblank`);
    }
    if (
      node.worker_harness !== null &&
      (node.worker_session === null || node.worker_session.trim() === '')
    ) {
      faults.push(`node ${node.id}.worker_harness requires a nonblank worker_session`);
    }
    if (
      node.worker_session !== null &&
      node.worker_session.trim() !== '' &&
      (node.session === null || node.session.trim() === '')
    ) {
      faults.push(`node ${node.id}.worker_session requires a nonblank main session`);
    }
    if (hasRedundantWorker(node)) {
      faults.push(`node ${node.id}.worker_session duplicates the main session`);
    }
    if (node.upstream !== null && !isSeedRef(node.upstream)) {
      faults.push(`node ${node.id}.upstream must be a seed identity`);
    }
    if (node.description !== null) {
      faults.push(`node ${node.id}.description belongs in bodySections`);
    }
    if (node.type !== 'task' && (node.rank !== null || node.completed_at !== null)) {
      faults.push(`node ${node.id} rank and completed_at apply only to tasks`);
    }
    projectRef(node.project_id, `node ${node.id}.project_id`);
    if (node.parent_id !== null) {
      nodeRef(node.parent_id, `node ${node.id}.parent_id`, node.project_id);
    }
  }
  for (const edge of document.edges) {
    nodeRef(edge.node_id, 'edge.node_id');
    nodeRef(edge.depends_on_node_id, `edge ${edge.node_id}.depends_on_node_id`);
    if (edge.node_id === edge.depends_on_node_id) {
      faults.push(`edge ${edge.node_id} depends on itself`);
    }
  }
  for (const row of document.annotations) {
    nodeRef(row.node_id, 'annotation.node_id');
  }
  for (const artifact of document.artifacts) {
    const id = renderArtifactRef(artifact);
    projectRef(artifact.key, `artifact ${id}.key`);
    for (const link of artifact.links) {
      nodeRef(link, `artifact ${id}.links`, artifact.key);
    }
  }
  for (const seed of document.seeds) {
    const id = renderSeedRef(seed);
    projectRef(seed.key, `seed ${id}.key`);
    for (const spawned of seed.spawned) {
      nodeRef(spawned, `seed ${id}.spawned`);
    }
  }
  for (const pad of document.scratchpads) {
    for (const field of ['createdAt', 'updatedAt', 'freezingAt', 'discardedAt'] as const) {
      const value = pad[field];
      if (value !== null && !isCanonicalInstant(value)) {
        faults.push(`scratchpad ${pad.id}.${field} must be a canonical instant`);
      }
    }
    if (pad.createdAt > pad.updatedAt) {
      faults.push(`scratchpad ${pad.id}.createdAt is after updatedAt`);
    }
    if (pad.title.trim() === '') {
      faults.push(`scratchpad ${pad.id}.title is blank`);
    }
    if (pad.discardReason !== null) {
      if (pad.discardedAt === null) {
        faults.push(`scratchpad ${pad.id}.discardReason is set on a scratchpad not discarded`);
      }
      if (pad.discardReason.trim() === '') {
        faults.push(`scratchpad ${pad.id}.discardReason is blank`);
      }
    }
    if (pad.discardedAt !== null && pad.freezingAt !== null) {
      faults.push(`scratchpad ${pad.id}.freezingAt is set on a discarded scratchpad`);
    }
    for (const problem of lintScratchpadValue(pad)) {
      faults.push(`scratchpad ${pad.id}: ${problem}`);
    }
    projectRef(pad.project, `scratchpad ${pad.id}.project`);
    for (const anchor of pad.anchors) {
      nodeRef(anchor, `scratchpad ${pad.id}.anchors`, pad.project);
    }
  }
  for (const row of document.tags) {
    const refusal = tagRefusal(row.tag);
    if (refusal !== undefined) {
      faults.push(`tag on ${row.entity_id}: ${refusal}`);
    }
    if (row.entity_type === 'node') {
      nodeRef(row.entity_id, 'tag.entity_id');
    } else if (row.entity_type === 'project') {
      projectRef(row.entity_id, 'tag.entity_id');
    } else {
      faults.push(
        `tag ${row.entity_id}.entity_type must be node or project; artifact tags belong on the artifact`,
      );
    }
  }
  for (const artifact of document.artifacts) {
    for (const tag of artifact.tags) {
      const refusal = tagRefusal(tag);
      if (refusal !== undefined) {
        faults.push(`artifact ${renderArtifactRef(artifact)} tag: ${refusal}`);
      }
    }
  }
  const sections = new Set<string>();
  for (const row of document.bodySections) {
    if (!projects.has(row.stem) && !nodes.has(row.stem)) {
      faults.push(`bodySections.stem references missing entity ${row.stem}`);
    }
    if (sections.has(row.stem)) {
      faults.push(`bodySections claims ${row.stem} twice`);
    }
    sections.add(row.stem);
    if (projects.has(row.stem) && row.description != null) {
      faults.push(`bodySections ${row.stem}.description belongs on the project`);
    }
    if (!row.next.present && row.next.text !== null) {
      faults.push(`bodySections ${row.stem}.next has text without a section`);
    }
  }
  for (const row of document.transitions) {
    if (row.kind === 'assignment' && row.node_id == null) {
      faults.push('assignment transition must reference a node');
    }
    if ((row.node_id == null) === (row.project_id == null)) {
      faults.push('transition must have exactly one node_id or project_id');
    } else if (row.node_id != null) {
      nodeRef(row.node_id, 'transition.node_id');
    } else if (row.project_id != null) {
      projectRef(row.project_id, 'transition.project_id');
    }
  }
  if (faults.length > 0) {
    throw validation(
      `invalid transfer document: ${namedSample(faults)}`,
      'repair the document before importing it',
    );
  }
}

/** Refuse a document whose `parent` or `depends_on` relation closes a cycle. */
function assertAcyclic(document: StoreExport): void {
  const dependencies = new Map<string, string[]>();
  for (const edge of document.edges) {
    const targets = dependencies.get(edge.node_id);
    if (targets === undefined) {
      dependencies.set(edge.node_id, [edge.depends_on_node_id]);
    } else {
      targets.push(edge.depends_on_node_id);
    }
  }
  const cycles = cycleEdges(
    document.nodes.map((node) => ({
      dependsOn: dependencies.get(node.id) ?? [],
      key: node.project_id,
      parent: node.parent_id,
      stem: node.id,
    })),
  );
  if (cycles.length > 0) {
    throw validation(
      `invalid transfer document: ${namedSample(cycles.map((edge) => `${edge.stem}: ${edge.rule}`))}`,
      'remove the cyclic references before importing it',
    );
  }
}
