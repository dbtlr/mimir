import type { Priority, Size } from '@mimir/contract';
import { describeMarkdownExcess, markdownExcess } from '@mimir/helpers';

import { versionsOf } from '../agreements/read';
import type { ArtifactMetadataPatch, ArtifactRecord } from '../artifacts/store';
import { changeMembership } from '../deliveries/membership';
import { deriveSet } from '../derive';
import type { DerivationSet } from '../derive';
import { blankProse, conflict, invariant, notFound, validation } from '../errors';
import { SPEC_UPDATE_KEYS, updateKeysForTypes } from '../field-spec';
import type { SpecUpdateKey } from '../field-spec';
import { toCanonicalLf } from '../history-codec';
import { renderArtifactRef } from '../ids';
import type { Node, Project } from '../model';
import { reorderTask } from '../rank';
import type { RankPosition } from '../rank';
import { normalizeRemoteInput } from '../remote';
import { resolveNodeTokenInSet, resolveProjectKeyInSet } from '../resolve-set';
import type { NodePatch, ProjectPatch, Store, StoreWriter } from '../store';
import { now } from '../time';
import {
  assertProjectActive,
  logTransition,
  reloadNode,
  renderNodeRef,
  reorderContainerHint,
  requireNode,
  requireTask,
  stamp,
} from './common';
import { applyHandlePatch, assignmentOf, handlesOf, validateAssignment } from './handles';
import type { HandleFields } from './handles';

/**
 * Data + structural-order verbs that aren't status-bearing: the dumb `update`
 * patch (status axes / rank / seq / type / parent deliberately excluded — those
 * have their own verbs), freeform annotations, frozen artifacts, and `reorder`
 * (a pure rank change — no transition log, and `rank` is invisible so it does
 * not stamp `updated_at`).
 */

const SUMMARY_MAX_LENGTH = 256;

/**
 * Normalize a `summary` value (MMR-162): newlines collapse to a single space,
 * then the result is trimmed. An empty/whitespace-only result stores as
 * `null`. A `null` input is passed through untouched — a `null`/undefined
 * summary carries no validation. Over-length input is a hard reject (never
 * silently truncated) — the caller decides whether to skip the call for an
 * `undefined` value (no change).
 */
export function normalizeSummary(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  const stripped = value.replace(/[\r\n]+/g, ' ').trim();
  if (stripped.length > SUMMARY_MAX_LENGTH) {
    throw validation(
      `summary must be ${SUMMARY_MAX_LENGTH} characters or fewer (got ${stripped.length})`,
    );
  }
  return stripped === '' ? null : stripped;
}

/**
 * Normalize a `## Next` narrative (MMR-321): line endings fold to the codec's
 * canonical LF and the prose is trimmed, so what is compared for a no-op is
 * exactly what the section round-trips to. `null` is the CLEAR, which removes
 * the section outright; blank text never reaches here, because
 * {@link refuseBlankProse} refuses it first.
 *
 * Deliberately uncapped, exactly like `description`: this is body prose, not a
 * short lede, and the codebase caps only the short `summary` field.
 */
export function normalizeNext(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  return toCanonicalLf(value).trim();
}

/**
 * Refuse a `description` or `next` that is empty or only whitespace. Neither
 * keeps an earlier version, so a clear must be explicit: `null` clears, and a
 * blank (usually an empty script input) leaves the stored text alone. Runs in
 * the Engine's domain layer, so every transport gets the same refusal. Callers
 * run it AFTER their existence and applicability checks, so those errors win,
 * and BEFORE any patch or write is built.
 */
export function refuseBlankProse(fields: ProseFields): void {
  const field = blankProseField(fields);
  if (field !== undefined) {
    throw blankProse(field);
  }
}

type ProseFields = { description?: string | null; next?: string | null };

/**
 * Refuse a description over the Markdown budget (MMR-993): blocks nested
 * deeper, or more link and footnote definitions, than the console's renderer
 * can parse in reasonable time (MMR-s215). The check reads the text once
 * without parsing it. Runs in the Engine's domain layer on every description
 * write, and on a guidance draft's wording, after the blank refusal and BEFORE any
 * patch or write is built, so a
 * refused create leaves no record and a refused edit leaves the stored text.
 * Stored descriptions are not checked: they read back unchanged, and the
 * readers that parse them fall back to the source text.
 */
export function refuseExcessMarkdown(text: string | null | undefined, field = 'description'): void {
  if (typeof text !== 'string') {
    return;
  }
  // Measure what the store returns: leading spaces can turn a quote or a fence into code.
  // A description is stored trimmed, and a guidance draft's wording as sent.
  const excess = markdownExcess(field === 'description' ? text.trim() : text);
  if (excess === undefined) {
    return;
  }
  throw validation(
    `${field} ${describeMarkdownExcess(excess)}`,
    excess.kind === 'nesting'
      ? `flatten the quotes or lists on line ${excess.line}; nothing was saved`
      : 'define each link or footnote once; nothing was saved',
  );
}

/** The first of `description`/`next` that is a blank string, if any. */
export function blankProseField(fields: ProseFields): 'description' | 'next' | undefined {
  return (['description', 'next'] as const).find((field) => {
    const value = fields[field];
    return typeof value === 'string' && value.trim() === '';
  });
}

/**
 * Queue a `## Next` re-authoring for one record
 * — the shared half of the node and project update verbs. Replace-not-append:
 * the current section is read through the WRITER (MMR-379), so the read runs on
 * the open transaction itself — it sees anything this same transact wrote, and
 * it takes no second pooled connection while this one holds the transaction
 * open. The new prose replaces the section whole, and `null` clears it.
 * Returns whether anything was queued, so the caller co-writes the
 * `updated_at` stamp — the section ops carry no precondition of their own —
 * and so a rewrite with the identical text writes NOTHING at all, leaving the
 * stale clock where it was.
 */
async function applyNextSection(
  w: StoreWriter,
  entityType: 'node' | 'project',
  id: string,
  value: string | null | undefined,
): Promise<boolean> {
  if (value === undefined) {
    return false;
  }
  const text = normalizeNext(value);
  const current = await w.readNextSection(entityType, id);
  // A clear is a no-op only when the record carries no section at all: a
  // present-but-empty section is still removed.
  const unchanged = text === null ? !current.present : current.text === text;
  if (unchanged) {
    return false;
  }
  await w.setNextSection(entityType, id, { text });
  return true;
}

export type UpdateFields = {
  title?: string;
  description?: string | null;
  /**
   * The owned direction narrative — the `## Next` body section (MMR-321).
   * Container-only on a node (phase/initiative) and also a project's, never a
   * task's. Replace semantics: the value is the whole section, and `null`
   * clears it. Blank text is refused.
   */
  next?: string | null;
  /** The short list lede (MMR-162) — all-node, never type-gated. */
  summary?: string | null;
  priority?: Priority | null;
  size?: Size | null;
  target?: string | null;
  externalRef?: string | null;
  /** The task's delivery reservation. */
  delivery?: string | null;
  /** The requester-side seed pointer (`KEY-sN`), task-only, nullable (MMR-244). */
  upstream?: string | null;
  /** Container-only (phase/initiative) — opt in/out of open-ended (MMR-204). */
  openEnded?: boolean;
  /**
   * The in-flight resume handles — task-only free
   * strings. There is no claim verb: resume or takeover is an ordinary `update`
   * overwrite of these, and a blank clears one.
   */
  host?: string | null;
  harness?: string | null;
  session?: string | null;
  workerHarness?: string | null;
  workerSession?: string | null;
  branch?: string | null;
};

export type UpdateFieldKey = keyof UpdateFields;

/** Compile guard (MMR-320): {@link HandleFields} is declared standalone in
 * `handles.ts` — so the codec-side handle machinery needn't depend on the whole
 * `update` vocabulary — and must stay exactly a slice of {@link UpdateFields}.
 * A key that drifts out of the update plane makes this alias non-`never`. */
type UnregisteredHandleKey = Exclude<keyof HandleFields, UpdateFieldKey>;
type _HandleKeysAreUpdateKeys = AssertNever<UnregisteredHandleKey>;
type _HandleValuesMatchUpdate = AssertNever<
  HandleFields extends Pick<UpdateFields, keyof HandleFields> ? never : 'handle slice drifted'
>;

/**
 * The update targets outside the data-plane spec: `title` is
 * always-present node identity, and `description` and `next` (MMR-321) are body
 * prose rather than scalar fields — and each applies across at least one
 * non-node kind, so none is a node-typed spec field. Everything else in the
 * {@link UpdateFields} vocabulary is a spec `update` field, except `delivery`:
 * membership runs guarded events rather than a dumb scalar patch.
 */
const STRUCTURAL_UPDATE_KEYS = ['delivery', 'description', 'next', 'title'] as const;

/** Compile guard (MMR-306): every {@link UpdateFields} key must be reachable
 * from the field spec (a `update` field) or the two structural keys — a new key
 * that is neither makes this alias non-`never`, failing {@link Assert} below, so
 * a field can't silently escape the applicability sweep. */
type UnregisteredUpdateKey = Exclude<
  UpdateFieldKey,
  SpecUpdateKey | (typeof STRUCTURAL_UPDATE_KEYS)[number]
>;
type AssertNever<T extends never> = T;
type _AllUpdateKeysRegistered = AssertNever<UnregisteredUpdateKey>;

/**
 * The canonical {@link UpdateFields} vocabulary — the spec's `update` fields plus
 * the two structural targets, sorted into the canonical (alphabetical) order
 * rejection messages list fields in. Derived from the spec, not a parallel table: a new
 * spec field with an `update` key joins automatically.
 */
const UPDATE_FIELD_KEYS: readonly UpdateFieldKey[] = [
  ...SPEC_UPDATE_KEYS,
  ...STRUCTURAL_UPDATE_KEYS,
].toSorted();

/**
 * The three non-node identities the generic `update` verb also serves
 * (an {@link Identity} `kind` other than `node`) — each narrows
 * {@link UpdateFields} to the handful of keys it actually owns; a project
 * renames on its own `name` field (outside this vocabulary entirely), an
 * artifact's mutable fields are `title` and `summary`, and a seed's are
 * `title`/`description` (`kind` likewise outside this vocabulary).
 */
export type NarrowUpdateKind = 'project' | 'artifact' | 'seed';

const APPLICABLE_UPDATE_FIELDS: Record<NarrowUpdateKind, readonly UpdateFieldKey[]> = {
  artifact: ['summary', 'title'],
  // A project carries the owned `## Next` narrative alongside its description
  // (MMR-321) — direction-level prose is a container surface, and the project
  // doc is the outermost container.
  project: ['description', 'next'],
  seed: ['title', 'description'],
};

/**
 * The per-kind field-applicability table (MMR-306) — the single domain fact
 * of which {@link UpdateFields} keys a project/artifact/seed update rejects
 * (the complement of what it owns, in canonical order). The CLI and MCP
 * transports each used to hand-type this same "doesn't apply to a …" list
 * per kind; they now share this one declaration and keep only their own
 * rejection wording and flag/arg spelling (the established hint-seam split —
 * the table owns WHICH fields, the transport owns HOW that's phrased). A
 * plain node (`task`/`phase`/`initiative`) update has its own field-gating
 * inside {@link updateNode} below (task-only vs container-only fields) and is
 * out of scope here — this table is for the three kinds that aren't a `Node`
 * at all.
 */
export function inapplicableUpdateFields(kind: NarrowUpdateKind): readonly UpdateFieldKey[] {
  const applicable = new Set(APPLICABLE_UPDATE_FIELDS[kind]);
  return UPDATE_FIELD_KEYS.filter((key) => !applicable.has(key));
}

export async function updateNode(
  store: Store,
  id: string,
  fields: UpdateFields,
  expectedVersion?: string,
): Promise<Node> {
  return store.transact(async (w) => {
    const node = await requireNode(w, id, expectedVersion !== undefined);

    if (expectedVersion !== undefined) {
      if (
        node.type !== 'task' ||
        (fields.title === undefined && fields.description === undefined)
      ) {
        throw validation('expectedVersion requires a task title or description edit');
      }
      const versionOf = versionsOf(await w.agreementLatest([id]));
      if (versionOf(node) !== expectedVersion) {
        throw conflict(
          `${id} changed before the edit was saved`,
          'reread the agreement and compare the current task text and answers with your draft',
        );
      }
    }

    // The applicability gates derive from the spec's `appliesTo`: a field set on a node
    // whose type doesn't carry it is rejected.
    // The three checks keep their established precedence and wording; only WHICH
    // fields are task-only now comes from the spec, not a hand-typed condition.
    const taskOnly = updateKeysForTypes(['task']);
    if (taskOnly.some((key) => fields[key] !== undefined) && node.type !== 'task') {
      throw validation(
        'priority, size, external_ref, upstream, and the execution handles (host, harness, session, branch, worker_harness, worker_session) apply only to tasks',
      );
    }
    if (fields.target !== undefined && node.type !== 'phase') {
      throw validation('target applies only to phases');
    }
    if (fields.openEnded !== undefined && node.type === 'task') {
      throw validation('open_ended applies only to phases and initiatives');
    }
    // The direction narrative is a container surface: a
    // task's prose homes are its description and its annotations.
    if (fields.next !== undefined && node.type === 'task') {
      throw validation('next applies only to phases and initiatives');
    }
    refuseBlankProse(fields);
    refuseExcessMarkdown(fields.description);

    const patch: NodePatch = {};
    // Membership stamps the task itself, so a delivery-only update writes once.
    if (fields.delivery !== undefined) {
      await changeMembership(w, node, fields.delivery);
    }
    if (fields.title !== undefined) {
      patch.title = fields.title;
    }
    if (fields.description !== undefined) {
      patch.description = fields.description;
    }
    if (fields.summary !== undefined) {
      patch.summary = normalizeSummary(fields.summary);
    }
    if (fields.priority !== undefined) {
      patch.priority = fields.priority;
    }
    if (fields.size !== undefined) {
      patch.size = fields.size;
    }
    if (fields.target !== undefined) {
      patch.target = fields.target;
    }
    if (fields.externalRef !== undefined) {
      patch.external_ref = fields.externalRef;
    }
    if (fields.upstream !== undefined) {
      patch.upstream = fields.upstream;
    }
    if (fields.openEnded !== undefined) {
      patch.open_ended = fields.openEnded;
    }
    // The resume handles (MMR-320) run the shared normalizer, so a blank clears
    // one and a multi-line paste can't break its `## History` echo line.
    applyHandlePatch(patch, fields);
    if (node.lifecycle === 'queued' && patch.session === null) {
      throw validation(
        'a queued task must keep a nonblank session; unqueue it to release the reservation',
      );
    }

    validateAssignment(patch, node);
    const beforeAssignment = JSON.stringify(assignmentOf(node));
    const afterAssignment = JSON.stringify(assignmentOf({ ...node, ...patch }));

    // The `## Next` re-authoring is a body-section write, not a patch column —
    // but it must ride the same co-written `updated_at` stamp, so it is decided
    // before the stamp is taken and folded into the same write decision.
    const wroteNext = await applyNextSection(w, 'node', id, fields.next);

    if (Object.keys(patch).length > 0 || wroteNext) {
      patch.updated_at = now();
      await w.updateNode(id, patch);
      if (beforeAssignment !== afterAssignment) {
        await logTransition(w, {
          from_value: beforeAssignment,
          handles: handlesOf(await reloadNode(w, id)),
          kind: 'assignment',
          node_id: id,
          to_value: afterAssignment,
        });
      }
    }
    return reloadNode(w, id);
  });
}

export type UpdateProjectFields = {
  name?: string;
  description?: string | null;
  /** The owned `## Next` direction narrative (MMR-321) — body prose, not a
   * scalar field; `null` clears the section. Blank text is refused. */
  next?: string | null;
  /** Pin or unpin the project (MMR-493) — the operator's "keep at hand" mark. */
  pinned?: boolean;
  /** Turn the project's daily brief on or off (MMR-863). */
  briefed?: boolean;
  /** A Git remote URL, stored normalized (MMR-543); null clears it. */
  remote?: string | null;
};

/**
 * The dumb scalar patcher for a project row (MMR-88): `name`, `description`, and
 * `pinned` (MMR-493), `briefed` (MMR-863), and `remote` (MMR-543) are its mutable columns — `key` is immutable — joined since MMR-321 by
 * the `## Next` body section, which is written through the same transaction and
 * guarded by the same co-written `updated_at` stamp. No transition log
 * (projects have no status). Returns the updated project row directly.
 */
export async function updateProject(
  store: Store,
  id: string,
  fields: UpdateProjectFields,
): Promise<Project> {
  return store.transact(async (w) => {
    const project = await w.loadProject(id);
    if (project === undefined) {
      throw notFound(`${id} doesn't exist`);
    }
    await assertProjectActive(w, id);
    if (fields.name !== undefined && fields.name.trim() === '') {
      throw validation('project name cannot be blank');
    }
    refuseBlankProse(fields);
    refuseExcessMarkdown(fields.description);
    const patch: ProjectPatch = {};
    if (fields.name !== undefined) {
      patch.name = fields.name;
    }
    if (fields.description !== undefined) {
      patch.description = fields.description;
    }
    if (fields.pinned !== undefined) {
      patch.pinned = fields.pinned;
    }
    if (fields.briefed !== undefined) {
      patch.briefed = fields.briefed;
    }
    // Null or a blank string clears the remote. The remote as read, exactly or
    // trimmed, is no change, even one stored before today's rules, so a client
    // may send every field back without rewriting it (MMR-827).
    const unchanged = fields.remote === project.remote || fields.remote?.trim() === project.remote;
    if (fields.remote !== undefined && !unchanged) {
      patch.remote =
        fields.remote === null || fields.remote.trim() === ''
          ? null
          : normalizeRemoteInput(fields.remote);
    }

    const wroteNext = await applyNextSection(w, 'project', id, fields.next);

    if (Object.keys(patch).length > 0 || wroteNext) {
      patch.updated_at = now();
      await w.updateProject(id, patch);
    }
    const updated = await w.loadProject(id);
    if (updated === undefined) {
      throw invariant('the record vanished mid-transaction');
    }
    return updated;
  });
}

export async function annotate(store: Store, id: string, content: string): Promise<Node> {
  return store.transact(async (w) => {
    await requireNode(w, id);
    // Core-stamp the created-at (MMR-173) rather than lean on the DB default, so
    // every write path persists the same value.
    await w.insertAnnotation({ content, created_at: now(), node_id: id });
    await stamp(w, id); // in-flight activity moves the task (affects stale)
    return reloadNode(w, id);
  });
}

export type ArtifactUpdateFields = {
  title?: string;
  /** The lede (MMR-319) — same 256-char cap as a node's, cleared by a blank. */
  summary?: string | null;
};

/**
 * The dumb `update` for an artifact (MMR-40, MMR-319): `title` and the
 * `summary` lede are the mutable fields — content stays frozen, so a
 * mistitled or mis-led attach is repairable while the record itself remains
 * immutable. `summary` runs the same {@link normalizeSummary} a node's does, so
 * the cap and its refusal wording are one core fact. Unlogged, like every
 * metadata patch (the transition log records status transitions).
 * Keyed by canonical artifact stem (MMR-143), with no second identity scheme.
 */
export async function updateArtifact(
  store: Store,
  ref: { key: string; seq: number },
  fields: ArtifactUpdateFields,
): Promise<void> {
  if (fields.title !== undefined && fields.title.trim() === '') {
    throw validation('an artifact title cannot be blank');
  }
  const patch: ArtifactMetadataPatch = {};
  if (fields.title !== undefined) {
    patch.title = fields.title;
  }
  if (fields.summary !== undefined) {
    patch.summary = normalizeSummary(fields.summary);
  }
  await store.transact(async (w) => {
    const project = await w.loadProject(ref.key);
    if (project === undefined) {
      throw notFound(`${ref.key}-a${String(ref.seq)} doesn't exist`);
    }
    await assertProjectActive(w, project.key);
  });
  if (Object.keys(patch).length > 0) {
    const found = await store.artifacts.updateMetadata(ref.key, ref.seq, patch);
    if (!found) {
      throw notFound(`${ref.key}-a${String(ref.seq)} doesn't exist`);
    }
  }
}

export type AttachArtifactInput = {
  projectId: string;
  /** Required (MMR-34): the human handle every artifact carries. */
  title: string;
  content: string;
  /** Optional lede (MMR-319) — the same 256-char cap a node's summary carries. */
  summary?: string | null;
  linkNodeIds?: string[];
  /** Attach-and-classify is one intent — creation-time tags on the artifact. */
  tags?: string[];
};

/**
 * `attachArtifact`'s return, echoing the just-written record IN FULL (MMR-283,
 * mirroring `seeds.create`): `renderedId` for callers that only need the id
 * (CLI/MCP), `record` for a wire echo (HTTP) — everything a create response
 * renders, with no follow-up `getArtifact` read. Project-activeness is
 * asserted by `assertProjectActive` below, in the node transaction that
 * precedes the (separate, non-atomic) artifact write — an archive landing in
 * that window is the accepted concurrency posture, and the echo
 * truthfully reports the write that occurred rather than re-checking and
 * misreporting a landed write as absent.
 */
export type AttachArtifactResult = {
  renderedId: string;
  record: ArtifactRecord & { content: string };
};

/**
 * Attach an artifact (MMR-34). Node-side validation (project active, links
 * in-project) runs in one transaction; the artifact write is a separate call
 * because the artifact slice owns its own write path outside `StoreWriter`
 * (MMR-379), so it can't join the node write's transaction.
 *
 * Transitional non-atomicity: an `archive` that commits between the two would
 * let the artifact land against a now-archived project, where reads hide it —
 * but the artifact is *hidden, not lost* (`unarchive` restores it), and full
 * atomicity returns at Phase 3 when nodes and artifacts share one backend.
 */
export async function attachArtifact(
  store: Store,
  input: AttachArtifactInput,
): Promise<AttachArtifactResult> {
  if (input.title.trim() === '') {
    throw validation('attach requires a title');
  }
  // The lede runs the node summary's own normalizer (MMR-319) — one cap, one
  // refusal voice — and is checked before any write, like the title gate above.
  const summary = normalizeSummary(input.summary ?? null);
  // Validate the project and every link, and render the link stems, before the
  // artifact write — the invariants stay verb-side (MMR-143). `assertProjectActive`
  // runs BEFORE the artifact write below, so the project is known active at
  // write time — the echo needs no second active check (MMR-283).
  const { projectKey, linkStems } = await store.transact(async (w) => {
    const project = await w.loadProject(input.projectId);
    if (project === undefined) {
      throw notFound(`${input.projectId} doesn't exist`);
    }
    await assertProjectActive(w, input.projectId);
    const stems: string[] = [];
    for (const nodeId of input.linkNodeIds ?? []) {
      const node = await requireNode(w, nodeId);
      if (node.project_id !== input.projectId) {
        const rendered = (await renderNodeRef(w, nodeId)) ?? 'it';
        throw validation(`${rendered} is in a different project — links stay within one project`);
      }
      const rendered = await renderNodeRef(w, nodeId);
      if (rendered !== null) {
        stems.push(rendered);
      }
    }
    return { linkStems: stems, projectKey: project.key };
  });
  const record = await store.artifacts.create({
    content: input.content,
    key: projectKey,
    links: linkStems,
    summary,
    tags: input.tags ?? [],
    title: input.title,
  });
  return { record, renderedId: renderArtifactRef({ key: record.key, seq: record.seq }) };
}

/**
 * Transport-supplied hint lines for attach link-resolution errors — the
 * {@link resolveNodeTokenInSet} hint seam carried through, so each envelope can
 * point at its own surface (the CLI at `mimir list`, HTTP at its routes) while
 * the wording stays core-owned. Mirrors `CreateParentHints` (MMR-304/305).
 */
export type AttachLinkHints = {
  project?: string;
  artifact?: string;
  seed?: string;
  notFound?: string;
};

/** The resolved attach target: the owning project and the deduped link ids. */
export type AttachTargets = {
  projectId: string;
  linkNodeIds: string[];
};

/**
 * Resolve the attach link-set and its owning project (MMR-305) — the one
 * algorithm the CLI, MCP, and HTTP envelopes used to each re-implement. `tokens`
 * are the raw node refs a transport gathered (HTTP's path anchor is simply the
 * first token). Each is resolved against ONE working-set snapshot with the
 * kind-aware guard (a project/artifact/seed token is named as such rather than a
 * fake `doesn't exist`, MMR-304 parity; a genuine node miss keeps `X doesn't
 * exist`), deduped by resolved id (a link equal to the anchor, or any repeated
 * token, collapses), and required to share one project. An `explicitProject`
 * (CLI `--project`, MCP `project`) must agree with the links' project when links
 * exist; with no links it resolves the project on its own (`not_found` for an
 * unknown key).
 *
 * The zero-token / no-`explicitProject` case is the transport's own
 * required-argument error (its native class + wording) and is guarded upstream;
 * reaching it here is an internal invariant break.
 */
export async function resolveAttachTargets(
  store: Store,
  tokens: string[],
  explicitProject?: string,
  hints: AttachLinkHints = {},
): Promise<AttachTargets> {
  return resolveAttachTargetsInSet(
    deriveSet(await store.loadWorkingSet()),
    tokens,
    explicitProject,
    hints,
  );
}

/** Resolve links against an already loaded snapshot, without storage side effects. */
export function resolveAttachTargetsInSet(
  set: DerivationSet,
  tokens: string[],
  explicitProject?: string,
  hints: AttachLinkHints = {},
): AttachTargets {
  if (tokens.length === 0) {
    if (explicitProject === undefined) {
      throw invariant('attach resolution reached with neither a link nor a project');
    }
    return { linkNodeIds: [], projectId: resolveProjectKeyInSet(set, explicitProject) };
  }
  const linkNodeIds: string[] = [];
  let projectId: string | undefined;
  for (const token of tokens) {
    const id = resolveNodeTokenInSet(set, token, 'task, phase, or initiative', hints);
    const node = set.nodeById.get(id);
    if (node === undefined) {
      throw invariant('a resolved link vanished from the working set');
    }
    if (projectId === undefined) {
      projectId = node.project_id;
    } else if (node.project_id !== projectId) {
      throw validation('all the links must be in one project');
    }
    if (!linkNodeIds.includes(id)) {
      linkNodeIds.push(id);
    }
  }
  if (projectId === undefined) {
    throw invariant('links resolved but project is missing');
  }
  if (explicitProject !== undefined) {
    const explicit = resolveProjectKeyInSet(set, explicitProject);
    if (explicit !== projectId) {
      throw validation("the project disagrees with the links' project");
    }
  }
  return { linkNodeIds, projectId };
}

export async function reorder(
  store: Store,
  id: string,
  position: RankPosition,
  refId: string | null = null,
): Promise<Node> {
  return store.transact(async (w) => {
    const task = await requireTask(w, id, reorderContainerHint);
    if (task.rank === null) {
      throw validation(
        'cannot reorder a task outside the rankable set (terminal, held, under review, or staged)',
      );
    }
    await reorderTask(w, task.project_id, id, position, refId);
    return reloadNode(w, id);
  });
}
