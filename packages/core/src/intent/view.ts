import type {
  ArtifactDetail,
  ArtifactView,
  AwaitingRef,
  BlockingRef,
  DepsFacet,
  FacetName,
  ListFacetName,
  NodeRef,
  NodeView,
  TagView,
} from '@mimir/contract';

import type { ArtifactRecord, ArtifactStore } from '../artifacts/store';
import type { BodySectionStore } from '../body-sections/store';
import type { DerivationSet } from '../derive';
import {
  childDistribution,
  deriveSet,
  findProjectInSet,
  isPrereqSettled,
  leafDistribution,
  lineageIds,
  nodeStatusWord,
  rootDistribution,
  taskStanding,
  walkInheritedDependents,
} from '../derive';
import { compactStanding } from '../guidance/task-standing';
import { renderArtifactRef } from '../ids';
import type { Node, Project } from '../model';
import { verdictsOf } from '../predicates';
import { interpret } from '../status';
import type { Store } from '../store';
import type { LatestLifecycle } from '../transitions';

/**
 * Projection assembly — build a {@link NodeView} from a node row plus the
 * requested facets. Bare fields are always populated (the row is in hand);
 * task-only / phase-only fields appear only for that type. Derivation-backed
 * facets (status, distribution, deps, verdicts, children, node and project tags)
 * serve from the working-set snapshot; artifacts route
 * through the artifact seam; the body-section facets (annotations, history,
 * last run) read through the {@link BodySectionStore} seam (MMR-154).
 */

function toRef(set: DerivationSet, nodeId: string): NodeRef {
  const node = set.nodeById.get(nodeId);
  if (node === undefined) {
    return { id: 'unknown' };
  }
  return {
    id: node.id,
    status: nodeStatusWord(set, node),
    title: node.title,
  };
}

/**
 * An abandoned task's abandon time and reason, from its latest lifecycle
 * transition ({@link import('../transitions').TransitionsFeed.latestLifecycle}).
 * Only a latest row that IS the abandon counts: when the log is silent, or its
 * latest lifecycle row is something else (an imported log that ends in a
 * reopen), the time falls back to the row's stamp and the reason is null, never
 * an earlier abandon's.
 */
export function abandonedOf(
  task: Node,
  latest: LatestLifecycle | undefined,
): { at: string; reason: string | null } {
  return latest?.to === 'abandoned'
    ? { at: latest.at, reason: latest.reason }
    : { at: task.updated_at, reason: null };
}

/**
 * When a finished task finished: a done task at `completed_at`, an abandoned
 * one at its abandon ({@link abandonedOf} over `latest`), falling back to the
 * row's `updated_at` when no stamp says. The one rule behind the finished-list
 * order, the `finishedAt` view field, and the shipped window.
 */
export function finishedAtOf(task: Node, latest: LatestLifecycle | undefined): string {
  return task.lifecycle === 'abandoned'
    ? abandonedOf(task, latest).at
    : (task.completed_at ?? task.updated_at);
}

export async function buildNodeView(
  bodySections: BodySectionStore,
  artifacts: ArtifactStore,
  set: DerivationSet,
  node: Node,
  facets: ReadonlySet<ListFacetName> = new Set(),
): Promise<NodeView> {
  const parent = node.parent_id === null ? undefined : set.nodeById.get(node.parent_id);
  const view: NodeView = {
    createdAt: node.created_at,
    id: node.id,
    parent: parent?.id ?? null,
    status: nodeStatusWord(set, node),
    summary: node.summary,
    title: node.title,
    type: node.type,
    updatedAt: node.updated_at,
  };

  if (node.type === 'task') {
    view.priority = node.priority;
    view.size = node.size;
    view.lifecycle = node.lifecycle ?? undefined;
    view.grooming = node.grooming ?? undefined;
    view.guidance = compactStanding(taskStanding(set, node));
    view.hold = node.hold ?? undefined;
    view.holdReason = node.hold_reason;
    view.blockOwner = node.block_owner;
    view.externalRef = node.external_ref;
    view.delivery = node.delivery;
    view.upstream = node.upstream;
    // The resume handles (MMR-320) ride like every other task scalar — present
    // and null when unset, so a consumer reads one stable key set per task.
    view.host = node.host;
    view.harness = node.harness;
    view.session = node.session;
    view.workerHarness = node.worker_harness;
    view.workerSession = node.worker_session;
    view.branch = node.branch;
    view.completedAt = node.completed_at;
  } else if (node.type === 'phase') {
    view.target = node.target;
  }
  if (node.type !== 'task') {
    // Container-only (MMR-204) — surfaced for phase and initiative alike.
    view.open_ended = node.open_ended;
  }

  if (facets.has('deps')) {
    view.deps = buildDeps(set, node.id);
  }
  if (facets.has('children')) {
    view.children = buildChildren(set, node.id);
  }
  if (facets.has('distribution') && node.type !== 'task') {
    view.distribution = childDistribution(set, node.id);
  }
  if (facets.has('tags')) {
    view.tags = buildTags(set, node.id);
  }
  // The body-section facets ride one batched read — every requested section in
  // a single call (MMR-164, F6).
  const wantDescription = facets.has('description');
  // The direction narrative is container-only, so
  // a task never pays for the heading and never carries the key.
  const wantNext = facets.has('next') && node.type !== 'task';
  const wantAnnotations = facets.has('annotations');
  const wantHistory = facets.has('history');
  // A finished task's last run (MMR-945): done and abandon clear the live
  // handles, so the run is read from the transition that
  // cleared them.
  const wantLastRun =
    facets.has('lastRun') && (node.lifecycle === 'done' || node.lifecycle === 'abandoned');
  if (wantDescription || wantNext || wantAnnotations || wantHistory || wantLastRun) {
    const sections = await bodySections.readSections(view.id, {
      annotations: wantAnnotations,
      description: wantDescription,
      history: wantHistory,
      lastRun: wantLastRun,
      next: wantNext,
    });
    if (wantDescription) {
      view.description = sections.description ?? null;
    }
    // Omit-when-absent (MMR-321): a container with no narrative carries no key,
    // so an empty section and a missing one read identically.
    if (wantNext && sections.next?.text != null) {
      view.next = sections.next.text;
    }
    if (wantAnnotations) {
      view.annotations = sections.annotations ?? [];
    }
    if (wantHistory) {
      view.history = sections.history ?? [];
    }
    if (wantLastRun) {
      view.lastRun = sections.lastRun ?? null;
    }
  }
  if (facets.has('artifacts')) {
    view.artifacts = await buildArtifacts(artifacts, set, node.id);
  }
  if (facets.has('verdicts')) {
    view.verdicts = verdictsOf(set, node);
  }
  if (facets.has('home')) {
    // Where the row lives (MMR-228) — resolved here so portfolio lists render
    // `project › parent ∞` without fetching every parent. The parent is in the
    // same project, so archived-project hiding needs no extra guard.
    view.home = {
      parentId: view.parent,
      parentOpenEnded: parent === undefined ? null : parent.open_ended,
      parentTitle: parent === undefined ? null : parent.title,
      projectKey: node.project_id,
    };
  }
  return view;
}

/**
 * Refs for a set of linked node ids, dropping any whose owning project is
 * archived — a cross-project edge must not leak an archived node's id/title/
 * status through the `deps` facet (the facet is a read side-door that bypasses the id-level
 * not_found guards).
 */
function visibleRefs(set: DerivationSet, nodeIds: readonly string[]): NodeRef[] {
  const refs: NodeRef[] = [];
  for (const id of nodeIds) {
    const node = set.nodeById.get(id);
    if (node !== undefined && set.archivedProjects.has(node.project_id)) {
      continue;
    }
    refs.push(toRef(set, id));
  }
  return refs;
}

function buildDeps(set: DerivationSet, nodeId: string): DepsFacet {
  return {
    awaitingOn: buildAwaitingOn(set, nodeId),
    blocking: buildBlocking(set, nodeId),
    dependsOn: visibleRefs(set, set.prereqsByNode.get(nodeId) ?? []),
  };
}

/**
 * What this node holds up: every dependent declared on it, then each unsettled
 * dependent still awaiting one of an unsettled task's ancestors, tagged with
 * the ancestor it comes `via` — the mirror of {@link buildAwaitingOn}. A
 * dependent reached directly keeps its direct entry, and one reached through
 * several ancestors is listed once, via the nearest.
 */
function buildBlocking(set: DerivationSet, nodeId: string): BlockingRef[] {
  const direct = set.dependentsByNode.get(nodeId) ?? [];
  const out: BlockingRef[] = visibleRefs(set, direct);
  const node = set.nodeById.get(nodeId);
  if (node === undefined) {
    return out;
  }
  const seen = new Set(direct);
  for (const { dependent, via } of walkInheritedDependents(set, node)) {
    if (seen.has(dependent.id)) {
      continue;
    }
    seen.add(dependent.id);
    out.push({ ...toRef(set, dependent.id), via });
  }
  return out;
}

/**
 * The still-unsettled **effective** prerequisites gating this node — its own
 * edges and any inherited from an ancestor — each tagged with the ancestor it
 * came `via` when inherited. The self-orienting answer to "what unblocks me?". Only
 * unsettled prereqs appear; settled ones no longer
 * gate.
 */
export function buildAwaitingOn(set: DerivationSet, nodeId: string): AwaitingRef[] {
  const out: AwaitingRef[] = [];
  const seen = new Set<string>();
  // lineage is node-first, so a prereq reached both directly and via an ancestor
  // keeps its direct (no-`via`) entry — list each unsettled prerequisite once.
  for (const ancestorId of lineageIds(set, nodeId)) {
    for (const prereqId of set.prereqsByNode.get(ancestorId) ?? []) {
      if (seen.has(prereqId)) {
        continue;
      }
      const prereq = set.nodeById.get(prereqId);
      if (prereq === undefined || isPrereqSettled(set, prereq, ancestorId)) {
        continue;
      }
      // A prereq in an archived project reads as absent — don't surface it.
      if (set.archivedProjects.has(prereq.project_id)) {
        continue;
      }
      seen.add(prereqId);
      const ref: AwaitingRef = toRef(set, prereqId);
      if (ancestorId !== nodeId) {
        const ancestor = set.nodeById.get(ancestorId);
        ref.via = ancestor?.id;
      }
      out.push(ref);
    }
  }
  return out;
}

const bySeq = (a: Node, b: Node): number => a.seq - b.seq;

function buildChildren(set: DerivationSet, nodeId: string): NodeRef[] {
  const children = (set.childrenByParent.get(nodeId) ?? []).toSorted(bySeq);
  return children.map((child) => toRef(set, child.id));
}

function buildTags(set: DerivationSet, nodeId: string): TagView[] {
  const records = set.ws.nodeTags.get(nodeId) ?? [];
  return records.map((r) => ({ createdAt: r.created_at, tag: r.tag }));
}

/** Map a seam record to the metadata-only `artifacts` facet view. */
function toArtifactView(record: ArtifactRecord): ArtifactView {
  const view: ArtifactView = {
    createdAt: record.created_at,
    id: renderArtifactRef({ key: record.key, seq: record.seq }),
    tags: record.tags,
    title: record.title,
  };
  // Optional (MMR-319): an artifact without a lede carries no key at all.
  if (record.summary !== null) {
    view.summary = record.summary;
  }
  return view;
}

async function buildArtifacts(
  artifacts: ArtifactStore,
  set: DerivationSet,
  nodeId: string,
): Promise<ArtifactView[]> {
  const node = set.nodeById.get(nodeId);
  if (node === undefined) {
    return [];
  }
  const records = await artifacts.listForNode(node.id);
  return records.map(toArtifactView);
}

/** All of a project's artifacts — the inventory behind `get KEY --col artifacts` (MMR-32/34). */
async function buildProjectArtifacts(
  artifacts: ArtifactStore,
  project: Project,
): Promise<ArtifactView[]> {
  const records = await artifacts.listForProject(project.key);
  return records.map(toArtifactView);
}

/**
 * The whole-project view (`get KEY`, MMR-32) — the project rendered through the
 * same projection contract as a node: `type: "project"`, status = `interpret`
 * over its root nodes. Facets that don't apply to a project (deps,
 * annotations, history) are silently absent.
 */
export async function buildProjectView(
  stores: Pick<Store, 'artifacts' | 'bodySections' | 'seeds'>,
  set: DerivationSet,
  project: Project,
  activity: ReadonlyMap<string, string>,
  facets: ReadonlySet<FacetName> = new Set(),
): Promise<NodeView> {
  const distribution = rootDistribution(set, project.key);
  const view: NodeView = {
    briefed: project.briefed,
    createdAt: project.created_at,
    description: project.description,
    id: project.key,
    lastActivityAt: activity.get(project.key) ?? project.updated_at,
    parent: null,
    pinned: project.pinned,
    remote: project.remote,
    status: interpret(distribution),
    title: project.name,
    type: 'project',
    updatedAt: project.updated_at,
  };
  // The archived axis — non-null only when archived; the wire omits it otherwise.
  if (project.archived_at !== null) {
    view.archivedAt = project.archived_at;
  }
  if (facets.has('children')) {
    const roots = (set.nodesByProject.get(project.key) ?? [])
      .filter((n) => n.parent_id === null)
      .toSorted(bySeq);
    view.children = roots.map((root) => toRef(set, root.id));
  }
  if (facets.has('distribution')) {
    view.distribution = distribution;
  }
  if (facets.has('leafCounts')) {
    view.leafCounts = leafDistribution(set, project.key);
  }
  if (facets.has('artifactCount')) {
    // A count, not the inventory — the archived shelf's `N artifacts` line
    // (MMR-125); archived projects 404 on the detail get, so the list facet is
    // the only address for it.
    view.artifactCount = (await stores.artifacts.listForProject(project.key)).length;
  }
  if (facets.has('seedCounts')) {
    // Counted in the store: the Seeds tab needs only the tally, not the history.
    view.seedCounts = await stores.seeds.countForProject(project.key);
  }
  if (facets.has('tags')) {
    const records = set.ws.projectTags.get(project.key) ?? [];
    view.tags = records.map((r) => ({ createdAt: r.created_at, tag: r.tag }));
  }
  if (facets.has('artifacts')) {
    view.artifacts = await buildProjectArtifacts(stores.artifacts, project);
  }
  // The project's own `## Next` body section (MMR-321) — the one body facet
  // a project carries; its `description` rides the project row, above. Omitted
  // when the section is absent, exactly as on a container node.
  if (facets.has('next')) {
    const sections = await stores.bodySections.readSections(project.key, { next: true });
    // The PROSE is the view's field — a present-but-empty section reads as no
    // direction to a human, and the heading's presence is a write-path fact.
    if (sections.next?.text != null) {
      view.next = sections.next.text;
    }
  }
  return view;
}

/**
 * A standalone artifact record (`get KEY-aN`, MMR-32/34) — metadata + linked
 * nodes + tags; the frozen body only when opted in (`--col content`). The seam
 * record already carries links (node stems) and tags, so this is a pure map
 * (MMR-143).
 */
export function buildArtifactDetail(record: ArtifactRecord & { content?: string }): ArtifactDetail {
  const detail: ArtifactDetail = {
    createdAt: record.created_at,
    delivery: record.delivery,
    id: renderArtifactRef({ key: record.key, seq: record.seq }),
    links: record.links,
    project: record.key,
    tags: record.tags,
    title: record.title,
  };
  if (record.summary !== null) {
    detail.summary = record.summary;
  }
  if (record.content !== undefined) {
    detail.content = record.content;
  }
  return detail;
}

/** A node view over a fresh snapshot — the one-off echo path (verbs, transports). */
export async function nodeViewOf(
  store: Store,
  node: Node,
  facets: ReadonlySet<FacetName> = new Set(),
): Promise<NodeView> {
  return buildNodeView(
    store.bodySections,
    store.artifacts,
    deriveSet(await store.loadWorkingSet()),
    node,
    facets,
  );
}

/**
 * A node view resolved by canonical stem over a fresh snapshot (MMR-160) — the
 * write-echo path when the caller holds only the id (the verb was invoked for
 * effect, not its return). Loads the working set once, finds the node in it,
 * and derives — no raw db read. `undefined` if the id is absent from the set.
 */
export async function nodeViewById(
  store: Store,
  id: string,
  facets: ReadonlySet<FacetName> = new Set(),
): Promise<NodeView | undefined> {
  const set = deriveSet(await store.loadWorkingSet());
  const node = set.nodeById.get(id);
  return node === undefined
    ? undefined
    : buildNodeView(store.bodySections, store.artifacts, set, node, facets);
}

/** A project view resolved by `KEY` over a fresh snapshot (MMR-160) — the
 * project write-echo path; `undefined` if no project has that key. */
export async function projectViewByKey(
  store: Store,
  key: string,
  facets: ReadonlySet<FacetName> = new Set(),
): Promise<NodeView | undefined> {
  const set = deriveSet(await store.loadWorkingSet());
  const project = findProjectInSet(set, key);
  return project === undefined
    ? undefined
    : buildProjectView(store, set, project, await store.loadProjectActivity([project.key]), facets);
}

/** A project view over a fresh snapshot — the one-off echo path (verbs, transports). */
export async function projectViewOf(
  store: Store,
  project: Project,
  facets: ReadonlySet<FacetName> = new Set(),
): Promise<NodeView> {
  return buildProjectView(
    store,
    deriveSet(await store.loadWorkingSet()),
    project,
    await store.loadProjectActivity([project.key]),
    facets,
  );
}
