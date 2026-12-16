import { CHEAP_FACETS } from '@mimir/contract';
import type {
  ArtifactDetail,
  ArtifactSummary,
  FacetName,
  ListFacetName,
  FieldFilter,
  NodeView,
  OverviewAttentionTask,
  OverviewAwaitingTask,
  OverviewDirection,
  OverviewReport,
  OverviewScratchpad,
  OverviewSeed,
  OverviewSessions,
  Priority,
  SetResult,
  Size,
  Scratchpad,
  StatusSelector,
  StatusView,
  StatusWord,
  ValueWarning,
  VerdictSelector,
} from '@mimir/contract';

import type { ArtifactListQuery } from '../artifacts/store';
import { dateFilterWindows } from '../dates';
import type { DateFilter } from '../dates';
import { requireDeliveryRef } from '../deliveries/intent';
import type { DerivationSet } from '../derive';
import {
  deriveSet,
  findNodeInSet,
  isInFlightWord,
  isTerminalWord,
  nodeStatusWord,
  statusOf,
  statusOfProject,
} from '../derive';
import { notFound, projectNotFound, validation } from '../errors';
import { canonicalSetOrder } from '../export';
import { parseIdentity, renderArtifactRef, renderDeliveryRef, renderSeedRef } from '../ids';
import type { Node } from '../model';
import {
  isAwaiting,
  isBlocking,
  isNextCandidate,
  withinIgnoredWaits,
  isOrphaned,
  isReady,
  isStale,
} from '../predicates';
import { compileFilters } from '../query';
import type { QueryRow } from '../query';
import { deriveLede } from '../seeds/lede';
import type { Store } from '../store';
import type { LatestLifecycle } from '../transitions/store';
import type { SessionRow } from './sessions';
import { SESSION_SUMMARY_TAG, groupSessionRows, joinSessionSummaries } from './sessions';
import {
  abandonedOf,
  finishedAtOf,
  buildArtifactDetail,
  buildAwaitingOn,
  buildNodeView,
  buildProjectView,
} from './view';

/**
 * The intent layer — the read surface both the CLI and MCP render. Commands
 * differ only in *how they identify rows* (predicate vs. identity); everything
 * downstream is one projection contract (output-contract reference).
 *
 * Set selections (`next`, `list`) read through the coarse `Store` seam (ADR
 * 0016 Phase 0): one working-set projection, selection and ordering in
 * memory. Identity selections (`get`, `status_of`) resolve their target via
 * point reads, then derive over one working-set snapshot of their own —
 * derivation needs arbitrary graph reach (rollups, cross-project prereqs), so
 * the set IS the right input even for one row; O(views) counts this as one view.
 */

/** Resolve a scope `KEY` against the working set (an archived project resolves — its rows are hidden downstream). */
function resolveScope(set: DerivationSet, key: string): string {
  const project = set.ws.projects.find((p) => p.key === key);
  if (project === undefined) {
    throw projectNotFound(key);
  }
  return project.key;
}

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

/** ASCII-only lowering (non-ASCII left untouched). */
const asciiLower = (s: string): string => s.replace(/[A-Z]/g, (c) => c.toLowerCase());

/**
 * Compiles the SQL path's `lower(title) LIKE '%' || q || '%'` to an exact
 * regex equivalent — `%`/`_` act as wildcards inside `q` (LIKE passthrough).
 * The `u` flag makes `[\s\S]` consume a full code point, matching LIKE's
 * `_`-is-one-character semantics for astral characters (emoji).
 */
function likeMatcher(loweredQ: string): (text: string) => boolean {
  // `%`/`_` are not regex specials, so they survive escaping and substitute cleanly.
  const pattern = escapeRegExp(loweredQ)
    .replaceAll('%', String.raw`[\s\S]*`)
    .replaceAll('_', String.raw`[\s\S]`);
  const re = new RegExp(pattern, 'u');
  return (text) => re.test(asciiLower(text));
}

/**
 * The `q` selection over a node list (MMR-78, MMR-454): the LIKE-equivalent
 * substring over the title OR the rendered id, so `q=mmr-45` finds `MMR-45` and
 * `MMR-450` as well as titles naming them. `undefined` when `q` is absent/empty.
 */
function nodeQueryMatcher(q: string | undefined): ((node: Node) => boolean) | undefined {
  if (q === undefined || q === '') {
    return undefined;
  }
  const matches = likeMatcher(q.toLowerCase());
  return (node) => matches(node.title) || matches(node.id);
}

function cmpStr(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  return a > b ? 1 : 0;
}

/** A node's project KEY — identity and the portable grouping key. */
function projectKey(_set: DerivationSet, n: Node): string {
  return n.project_id;
}

/** Board order: rank (nulls last), then (project KEY, numeric seq) — a portable,
 * numerically-correct tiebreak (seq is per-project, so KEY groups first). */
export function byRankOrder(set: DerivationSet) {
  return (a: Node, b: Node): number =>
    (a.rank === null ? 1 : 0) - (b.rank === null ? 1 : 0) ||
    (a.rank ?? 0) - (b.rank ?? 0) ||
    cmpStr(projectKey(set, a), projectKey(set, b)) ||
    a.seq - b.seq;
}

/** `next` order: project KEY, then rank, then numeric seq. */
function byProjectRank(set: DerivationSet) {
  return (a: Node, b: Node): number =>
    cmpStr(projectKey(set, a), projectKey(set, b)) ||
    (a.rank ?? 0) - (b.rank ?? 0) ||
    a.seq - b.seq;
}

function setResult(items: NodeView[], total: number, startsAt = 0): SetResult<NodeView> {
  return { items, returned: items.length, startsAt, total };
}

/** Does this Status word fall inside the selected universe? */
function inUniverse(word: StatusWord, selector: StatusSelector): boolean {
  if (selector === 'all') {
    return true;
  }
  if (selector === 'live') {
    return !isTerminalWord(word);
  }
  if (selector === 'terminal') {
    return isTerminalWord(word);
  }
  return word === selector;
}

/** Does the selector's universe include any live (non-terminal) words? */
function coversLive(selector: StatusSelector): boolean {
  if (selector === 'live' || selector === 'all') {
    return true;
  }
  if (selector === 'terminal') {
    return false;
  }
  return !isTerminalWord(selector);
}

/** Does the selector's universe include any terminal words? */
function coversTerminal(selector: StatusSelector): boolean {
  if (selector === 'terminal' || selector === 'all') {
    return true;
  }
  if (selector === 'live') {
    return false;
  }
  return isTerminalWord(selector);
}

/** AND every `--is` / `--not-is` verdict against a node. */
function passesVerdicts(
  set: DerivationSet,
  node: Node,
  verdicts: readonly VerdictSelector[],
): boolean {
  for (const { verdict, negate } of verdicts) {
    let holds: boolean;
    if (verdict === 'stale') {
      holds = isStale(set, node);
    } else if (verdict === 'blocking') {
      holds = isBlocking(set, node);
    } else {
      holds = isOrphaned(set, node);
    }
    if (holds === negate) {
      return false;
    }
  }
  return true;
}

/**
 * Assemble a node's filter-evaluation row — the projection's bare values
 * under their external names, all served from the working set. `needed`
 * keeps unread values off the row (parity with the filter compiler's
 * contract; every source is in memory now, so it is thrift, not necessity).
 */
function toQueryRow(
  set: DerivationSet,
  node: Node,
  word: StatusWord,
  needed: ReadonlySet<string>,
): QueryRow {
  const values: Record<string, string | null> = {
    block_owner: node.block_owner,
    // The resume handles (branch/harness/host/session, MMR-320) are ordinary
    // queryable strings — `--eq session:…` / `--has branch` is how a caller finds
    // the work a given session or machine still holds.
    branch: node.branch,
    completed_at: node.completed_at,
    created_at: node.created_at,
    // No `description`: it left the query surface (MMR-162) — it is body prose,
    // and `node.description` is null on the working set, so filtering it
    // would silently diverge. `summary` is the queryable field.
    external_ref: node.external_ref,
    grooming: node.grooming,
    harness: node.harness,
    hold: node.hold,
    hold_reason: node.hold_reason,
    host: node.host,
    lifecycle: node.lifecycle,
    priority: node.priority,
    session: node.session,
    size: node.size,
    status: word,
    summary: node.summary,
    target: node.target,
    title: node.title,
    type: node.type,
    updated_at: node.updated_at,
    upstream: node.upstream,
    worker_harness: node.worker_harness,
    worker_session: node.worker_session,
  };
  if (needed.has('id')) {
    values.id = node.id;
  }
  if (needed.has('parent')) {
    const parent = node.parent_id === null ? undefined : set.nodeById.get(node.parent_id);
    values.parent = parent?.id ?? null;
  }
  let tags: readonly string[] = [];
  if (needed.has('tag')) {
    tags = (set.ws.nodeTags.get(node.id) ?? []).map((t) => t.tag);
  }
  return { tags, values };
}

const emptyResult = (warnings: ValueWarning[]): SetResult<NodeView> => ({
  items: [],
  returned: 0,
  startsAt: 0,
  total: 0,
  warnings,
});

export type NextOptions = {
  delivery?: string;
  /** With `delivery`: count only waits inside it and name the ignored ones (ADR 0042, MMR-755). */
  within?: boolean;
  /** Case-insensitive substring over the title or the rendered id (MMR-78, MMR-454; LIKE, FTS5 deferred). */
  q?: string;
  scope?: string;
  priority?: Priority;
  size?: Size;
  verdicts?: VerdictSelector[];
  filters?: FieldFilter[];
  /** The caller's IANA timezone — how every bare date in `filters` resolves (ADR 0029). */
  timeZone?: string;
  limit?: number;
  facets?: readonly FacetName[];
};

/**
 * `next` — the headline "what's next": **ready** tasks (todo, un-held, every
 * dependency settled) in **rank** order. Scoped to a project if given; ordered
 * (project, rank) otherwise. `priority`/`size`/operators filter, never sort
 * (ADR 0007). With `delivery` and `within` (ADR 0042, MMR-755) it selects the
 * delivery's members that are ready counting only the delivery's own waits; such
 * a row may read `awaiting`, so filters test each row's displayed status word.
 */
export async function nextTasks(
  store: Store,
  opts: NextOptions = {},
): Promise<SetResult<NodeView>> {
  if (opts.within === true && opts.delivery === undefined) {
    throw validation('within needs a delivery', 'pass delivery KEY-dN with within');
  }
  const compiled = compileFilters(opts.filters ?? [], opts.timeZone);
  if (compiled.warnings.length > 0) {
    return emptyResult(compiled.warnings);
  }
  const set = deriveSet(await store.loadWorkingSet());
  const scopeId = opts.scope === undefined ? undefined : resolveScope(set, opts.scope);
  let delivery: string | undefined;
  if (opts.delivery !== undefined) {
    const ref = requireDeliveryRef(opts.delivery);
    const deliveryId = renderDeliveryRef(ref);
    if (set.archivedProjects.has(ref.key) || !set.ws.deliveries.has(deliveryId)) {
      throw notFound(`${opts.delivery} doesn't exist`);
    }
    if (scopeId !== undefined && scopeId !== ref.key) {
      throw validation(
        'delivery must belong to the selected project',
        `${deliveryId} belongs to ${ref.key}; pass -s ${ref.key}`,
      );
    }
    delivery = deliveryId;
  }
  const matchesQ = nodeQueryMatcher(opts.q);
  const ignoredById = new Map<string, string[]>();
  const withinDelivery = opts.within === true ? delivery : undefined;
  const isCandidate = (n: Node): boolean => {
    if (withinDelivery === undefined) {
      return isNextCandidate(set, n, delivery);
    }
    const ignored = withinIgnoredWaits(set, n, withinDelivery);
    if (ignored === undefined) {
      return false;
    }
    ignoredById.set(n.id, ignored);
    return true;
  };
  const candidates = set.ws.nodes
    .filter(
      (n) =>
        n.type === 'task' &&
        !set.archivedProjects.has(n.project_id) &&
        (scopeId === undefined || n.project_id === scopeId) &&
        (matchesQ === undefined || matchesQ(n)) &&
        (opts.priority === undefined || n.priority === opts.priority) &&
        (opts.size === undefined || n.size === opts.size) &&
        isCandidate(n),
    )
    .toSorted(byProjectRank(set));

  const verdicts = opts.verdicts ?? [];
  const ready: Node[] = [];
  for (const row of candidates) {
    if (!passesVerdicts(set, row, verdicts)) {
      continue;
    }
    const word = withinDelivery === undefined ? 'ready' : nodeStatusWord(set, row);
    if (!compiled.test(toQueryRow(set, row, word, compiled.needed))) {
      continue;
    }
    ready.push(row);
  }
  const limited = opts.limit !== undefined ? ready.slice(0, opts.limit) : ready;
  const facets = new Set(opts.facets);
  const items = await Promise.all(
    limited.map(async (node) => {
      const view = await buildNodeView(store.bodySections, store.artifacts, set, node, facets);
      if (withinDelivery !== undefined) {
        view.ignoredWaits = ignoredById.get(node.id) ?? [];
      }
      return view;
    }),
  );
  if (facets.has('lede')) {
    await attachNodeLedes(store, items);
  }
  return setResult(items, ready.length);
}

export type ListOptions = {
  scope?: string;
  /** The selection universe (MMR-33). Default `live`. An array ORs the
   * selectors into one union universe (MMR-228 — the tasks browser's
   * multi-status filter). */
  status?: StatusSelector | readonly StatusSelector[];
  verdicts?: VerdictSelector[];
  filters?: FieldFilter[];
  priority?: Priority;
  size?: Size;
  tag?: string;
  /** Case-insensitive substring over the title or the rendered id (MMR-78, MMR-454; LIKE, FTS5 deferred). */
  q?: string;
  /** The caller's IANA timezone — how every bare date in `filters` resolves (ADR 0029). */
  timeZone?: string;
  limit?: number;
  /** Matched rows to skip before the `limit` window — pages the ordered list (MMR-460). */
  offset?: number;
  /** The node facets, plus the list-only ones (MMR-849) that only this read fills. */
  facets?: readonly ListFacetName[];
};

/**
 * `list` — broad selection (MMR-33): `--status` picks the universe (the
 * closed status words + `live`/`terminal`/`all` unions), `--is`/`--not-is`
 * verdicts and field operators filter within it, all AND-composed. Tasks
 * only, unless a `type` filter widens the selection to containers. Live
 * universes order by rank (nulls last); `terminal` orders by when each task
 * finished, newest first (no rank outside the rankable set).
 */
export async function listNodes(
  store: Store,
  opts: ListOptions = {},
): Promise<SetResult<NodeView>> {
  const compiled = compileFilters(opts.filters ?? [], opts.timeZone);
  if (compiled.warnings.length > 0) {
    return emptyResult(compiled.warnings);
  }
  const statusOpt = opts.status ?? 'live';
  const asGiven: readonly StatusSelector[] =
    typeof statusOpt === 'string' ? [statusOpt] : statusOpt;
  const selectors: readonly StatusSelector[] = asGiven.length > 0 ? asGiven : ['live'];
  const widened = (opts.filters ?? []).some((f) => f.field === 'type');
  const anyLive = selectors.some(coversLive);
  const anyTerminal = selectors.some(coversTerminal);
  // A purely terminal selection orders by completion; anything touching the
  // live universe keeps rank order (mixed unions included — rank nulls sort last).
  const terminalOrder = anyTerminal && !anyLive;

  const set = deriveSet(await store.loadWorkingSet());
  const scopeId = opts.scope === undefined ? undefined : resolveScope(set, opts.scope);
  const matchesQ = nodeQueryMatcher(opts.q);
  const rows = set.ws.nodes
    .filter((n) => {
      if (!widened) {
        if (n.type !== 'task') {
          return false;
        }
        // Task words map 1:1 onto lifecycle terminality — the coarse universe
        // cut: drop the terminality bucket no selector's universe can reach.
        const terminal = n.lifecycle === 'done' || n.lifecycle === 'abandoned';
        if (terminal ? !anyTerminal : !anyLive) {
          return false;
        }
      }
      if (scopeId !== undefined && n.project_id !== scopeId) {
        return false;
      }
      if (opts.priority !== undefined && n.priority !== opts.priority) {
        return false;
      }
      if (opts.size !== undefined && n.size !== opts.size) {
        return false;
      }
      if (
        opts.tag !== undefined &&
        !(set.ws.nodeTags.get(n.id) ?? []).some((t) => t.tag === opts.tag)
      ) {
        return false;
      }
      if (matchesQ !== undefined && !matchesQ(n)) {
        return false;
      }
      // Hide archived projects' subtrees (ADR 0015). Archived projects are
      // listed only by `projects`, never by listNodes.
      return !set.archivedProjects.has(n.project_id);
    })
    .toSorted(byRankOrder(set));

  const verdicts = opts.verdicts ?? [];
  const matched: { node: Node; word: StatusWord }[] = [];
  for (const row of rows) {
    const word = nodeStatusWord(set, row);
    if (!selectors.some((selector) => inUniverse(word, selector))) {
      continue;
    }
    if (!passesVerdicts(set, row, verdicts)) {
      continue;
    }
    if (!compiled.test(toQueryRow(set, row, word, compiled.needed))) {
      continue;
    }
    matched.push({ node: row, word });
  }
  // Finished rows order by when each task finished, which an abandoned task's
  // log alone knows: ONE batched read over every matched abandoned candidate,
  // before the sort and the window, never a history read per row. A list that
  // is not finished-ordered reads only its window's abandoned rows, below.
  const facets = new Set(opts.facets);
  let latest: ReadonlyMap<string, LatestLifecycle> | undefined;
  let lifecycleFault: string | undefined;
  if (terminalOrder) {
    try {
      latest = await latestLifecycleOf(
        store,
        matched.map(({ node }) => node),
      );
    } catch (error) {
      // The order needs the read: with no log, an abandoned row files at its
      // `updated_at` and the reasons degrade (ADR 0017: degraded, never silent).
      lifecycleFault = error instanceof Error ? error.message : String(error);
      latest = new Map();
    }
    matched.sort(byFinishedOrder(set, latest));
  }
  // The window is cut before views and ledes are built, so those cost only the
  // returned rows; `total` stays the whole matched count.
  const start = opts.offset ?? 0;
  const windowed = matched.slice(start, opts.limit === undefined ? undefined : start + opts.limit);
  const items = await Promise.all(
    windowed.map(({ node }) =>
      buildNodeView(store.bodySections, store.artifacts, set, node, facets),
    ),
  );
  if (facets.has('lede')) {
    await attachNodeLedes(store, items);
  }
  const wantReasons = facets.has('abandonReason');
  if (latest === undefined && (wantReasons || items.some(isFinishedItem))) {
    // Not finished-ordered: one batched read over the window's abandoned rows.
    try {
      latest = await latestLifecycleOf(
        store,
        windowed.map(({ node }) => node),
      );
    } catch (error) {
      lifecycleFault = error instanceof Error ? error.message : String(error);
      latest = new Map();
    }
  }
  if (latest !== undefined) {
    attachFinishedAts(set, items, latest);
    if (wantReasons) {
      attachAbandonReasons(set, items, latest, lifecycleFault);
    }
  }
  return setResult(items, matched.length, start);
}

/**
 * Attach the list `lede` facet (MMR-454, ADR 0021 Refinement) to `items`, in
 * place: the stored `summary` when non-empty, else the lede derived from the
 * node's description, else `null`. The descriptions of the rows without a
 * summary ride ONE batched section read.
 *
 * The lede is decorative, so a rejected batch read never fails the list: the
 * rows needing a derivation degrade to `lede: null` and the fault is noted on
 * stderr (ADR 0017's diagnosability rule — degraded, never silent), matching
 * the seeds queue.
 */
async function attachNodeLedes(store: Store, items: NodeView[]): Promise<void> {
  const needing: NodeView[] = [];
  for (const item of items) {
    if (item.summary != null && item.summary !== '') {
      item.lede = item.summary;
    } else {
      item.lede = null;
      needing.push(item);
    }
  }
  if (needing.length === 0) {
    return;
  }
  try {
    const sections = await store.bodySections.readSectionsMany(
      needing.map((item) => item.id),
      { description: true },
    );
    for (const item of needing) {
      item.lede = deriveLede(sections.get(item.id)?.description ?? null);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`mimir: node lede read failed — listing without previews (${message})`);
  }
}

/** A finished task's list item. */
const isFinishedItem = (item: NodeView): boolean =>
  item.lifecycle === 'done' || item.lifecycle === 'abandoned';

/**
 * The latest lifecycle transition of every abandoned task in `nodes`, in ONE
 * batched store read; no abandoned task, no read.
 */
async function latestLifecycleOf(
  store: Store,
  nodes: readonly Node[],
): Promise<ReadonlyMap<string, LatestLifecycle>> {
  const abandoned = nodes.filter((n) => n.lifecycle === 'abandoned').map((n) => n.id);
  return abandoned.length === 0 ? new Map() : store.transitions.latestLifecycle(abandoned);
}

/**
 * Finished order, newest finish first ({@link finishedAtOf}); ties break by
 * (project KEY, seq), so a page boundary is stable.
 */
function byFinishedOrder(set: DerivationSet, latest: ReadonlyMap<string, LatestLifecycle>) {
  return (a: { node: Node }, b: { node: Node }): number =>
    cmpStr(
      finishedAtOf(b.node, latest.get(b.node.id)),
      finishedAtOf(a.node, latest.get(a.node.id)),
    ) ||
    cmpStr(projectKey(set, a.node), projectKey(set, b.node)) ||
    a.node.seq - b.node.seq;
}

/** Set `finishedAt` on the finished `items`, in place, from the batched read. */
function attachFinishedAts(
  set: DerivationSet,
  items: NodeView[],
  latest: ReadonlyMap<string, LatestLifecycle>,
): void {
  for (const item of items) {
    const node = set.nodeById.get(item.id);
    if (node !== undefined && isFinishedItem(item)) {
      item.finishedAt = finishedAtOf(node, latest.get(node.id));
    }
  }
}

/**
 * Attach the `abandonReason` facet to the abandoned `items`, in place: the
 * reason on each one's latest lifecycle transition when that transition is the
 * abandon, else null. It shares the one batched read the list already made
 * (`latest`), which picks just that row per task, never a whole history.
 *
 * The reason is decorative like the lede, so a rejected read never fails the
 * list: the abandoned rows degrade to `abandonReason: null` and the fault is
 * noted on stderr (ADR 0017's diagnosability rule — degraded, never silent).
 */
function attachAbandonReasons(
  set: DerivationSet,
  items: NodeView[],
  latest: ReadonlyMap<string, LatestLifecycle>,
  fault: string | undefined,
): void {
  const abandoned = items.filter((item) => item.lifecycle === 'abandoned');
  if (fault !== undefined) {
    for (const item of abandoned) {
      item.abandonReason = null;
    }
    console.error(`mimir: abandon reason read failed — listing without reasons (${fault})`);
    return;
  }
  for (const item of abandoned) {
    const node = set.nodeById.get(item.id);
    item.abandonReason = node === undefined ? null : abandonedOf(node, latest.get(item.id)).reason;
  }
}

export type GetOptions = {
  facets?: readonly FacetName[];
};

/**
 * `get <id>` — identity selection by the full grammar (MMR-32): a node
 * (`KEY-seq`) or a whole project (bare `KEY`), as one shared projection. Full
 * record: all bare fields + cheap facets by default (`history` stays opt-in).
 * A missing target throws (non-zero exit — identity selection). Artifacts
 * (`KEY-aN`) have their own shape — see {@link getArtifact}.
 */
export async function getNode(store: Store, id: string, opts: GetOptions = {}): Promise<NodeView> {
  const facets = new Set<FacetName>(opts.facets ?? CHEAP_FACETS);
  const identity = parseIdentity(id);
  const set = deriveSet(await store.loadWorkingSet());
  if (identity?.kind === 'project') {
    const project = set.ws.projects.find((p) => p.key === identity.key);
    if (project === undefined || project.archived_at !== null) {
      throw projectNotFound(identity.key);
    }
    return buildProjectView(
      store,
      set,
      project,
      await store.loadProjectActivity([project.key]),
      facets,
    );
  }
  if (identity?.kind === 'artifact') {
    throw validation(`${id} is an artifact, not a project or a task/phase/initiative`);
  }
  if (identity?.kind === 'delivery') {
    throw validation(`${id} is a delivery, not a tree node — read it with get`);
  }
  if (identity?.kind === 'seed') {
    // A seed id is a grooming record — reject it as a kind-error, not a fake
    // `doesn't exist`. `get KEY-sN` is served by the seed reader (MMR-245/B4).
    throw validation(
      `${id} is a seed, not a task, phase, or initiative`,
      'read it: mimir get (seed)',
    );
  }
  const node = findNodeInSet(set, id);
  if (node === undefined || set.archivedProjects.has(node.project_id)) {
    throw notFound(`${id} doesn't exist`);
  }
  return buildNodeView(store.bodySections, store.artifacts, set, node, facets);
}

/**
 * `get KEY-aN` — identity selection of an artifact: metadata + links + tags
 * (MMR-32); the frozen body via the opt-in `content` column (MMR-34).
 */
export async function getArtifact(
  store: Store,
  id: string,
  opts: { content?: boolean } = {},
): Promise<ArtifactDetail> {
  const identity = parseIdentity(id);
  if (identity?.kind !== 'artifact') {
    throw notFound(`${id} is not an artifact id`, 'artifact ids look like KEY-aN');
  }
  // The artifact's owning project must exist and be active (ADR 0015 hiding).
  const { projects } = await store.loadWorkingSet();
  const project = projects.find((p) => p.key === identity.key);
  if (project === undefined || project.archived_at !== null) {
    throw notFound(`${id} doesn't exist`);
  }
  const record = await store.artifacts.load(identity.key, identity.seq, opts);
  if (record === undefined) {
    throw notFound(`${id} doesn't exist`);
  }
  return buildArtifactDetail(record);
}

/**
 * `status_of <id>` — a rollup distribution and its single `interpret` label,
 * for a node (`KEY-seq`) or a whole project (bare `KEY`, MMR-32).
 */
export async function statusOfNode(store: Store, id: string): Promise<StatusView> {
  const identity = parseIdentity(id);
  const set = deriveSet(await store.loadWorkingSet());
  if (identity?.kind === 'project') {
    const project = set.ws.projects.find((p) => p.key === identity.key);
    if (project === undefined || set.archivedProjects.has(project.key)) {
      throw projectNotFound(identity.key);
    }
    const { status, distribution } = statusOfProject(set, project.key);
    return { distribution, id: identity.key, status, type: 'project' };
  }
  if (identity?.kind === 'artifact') {
    throw validation(`${id} is an artifact, not a project or a task/phase/initiative`);
  }
  if (identity?.kind === 'delivery') {
    throw validation(`${id} is a delivery, not a tree node — read it with get`);
  }
  if (identity?.kind === 'seed') {
    // A seed id is a grooming record — reject it as a kind-error, not a fake
    // `doesn't exist`. `get KEY-sN` is served by the seed reader (MMR-245/B4).
    throw validation(
      `${id} is a seed, not a task, phase, or initiative`,
      'read it: mimir get (seed)',
    );
  }
  const node = findNodeInSet(set, id);
  if (node === undefined || set.archivedProjects.has(node.project_id)) {
    throw notFound(`${id} doesn't exist`);
  }
  const { status, distribution } = statusOf(set, node);
  return { distribution, id: node.id, status, type: node.type };
}

/** The section cap — the head of each queue and listing, per ADR 0024's orientation
 * surface (the tails live one `mimir list`/`mimir next`/`mimir artifacts` away).
 * In flight is uncapped. */
const OVERVIEW_CAP = 5;

/** Compact public projection shared by Overview's human and wire transports. */
export function overviewScratchpadOf(scratchpad: Scratchpad): OverviewScratchpad {
  return {
    delivery: scratchpad.delivery,
    id: scratchpad.id,
    linkedWork: scratchpad.anchors,
    openAgenda: scratchpad.agenda.filter((item) => item.state === 'open').length,
    project: scratchpad.project,
    state: scratchpad.freezingAt === null ? 'active' : 'freezing',
    title: scratchpad.title,
    updatedAt: scratchpad.updatedAt,
  };
}

/**
 * How many of the project's tasks the recent-sessions layer reads `## History`
 * for (MMR-322) — the read-amplification bound. History is a body section: a
 * per-task read that a big board would otherwise multiply by every task it
 * holds, for a section that shows five entries. The scan takes the most
 * recently touched tasks first, which is exactly the population the newest
 * sessions moved, so the bound costs coverage only for sessions already far
 * below the cap.
 */
const SESSION_SCAN_CAP = 20;

/** How many `session_summary` artifacts the join considers (MMR-322) — newest-first,
 * deep enough to cover the capped entries plus their orphans without paging the
 * project's whole retrospective shelf. */
const SESSION_SUMMARY_CAP = 20;

export type OverviewOptions = {
  /** Reference time for the stale hygiene count (ISO-ms-Z); defaults to now — injectable for tests. */
  asOf?: string;
};

/**
 * The recent-sessions section (MMR-322, ADR 0026 Decision 4).
 *
 * **Read path.** The mechanical layer comes from `## History` over the working
 * set overview already holds — NOT from the {@link
 * import('../transitions/store').TransitionsFeed}. The feed is whole-store by
 * construction (no scope push-down), so routing a one-project orientation
 * surface through it would read every other project's board to answer a
 * question about this one. The {@link SESSION_SCAN_CAP} most recently
 * touched tasks in scope are read in ONE batched
 * {@link import('../body-sections/store').BodySectionStore.readSectionsMany}
 * call, so a per-task fan-out never lands on the session-boot path.
 *
 * **What the section can and cannot see.** Two bounds shape the result, and
 * neither is recoverable without unbounded reads — which is why the section
 * reports what it saw rather than a true total (see {@link
 * import('@mimir/contract').OverviewSessions}):
 *
 * - a session whose tasks have all fallen below the scan window is invisible.
 *   `updated_at` moves on ANY write, not just a transition, so a busy board can
 *   evict a session-bearing task without that session having ended;
 * - only the boundaries that ECHO a session handle are visible at all — `start`
 *   (the claim) and the clearing verbs (`done`/`abandon`, `park`/`block`).
 *   `submit`/`return`/`reopen`/`unpark`/`unblock` move no handle and echo none
 *   (MMR-320), so a session that only reviewed work leaves no mechanical trace;
 *   its retrospective artifact, if it wrote one, still surfaces as its own entry.
 */
async function recentSessions(
  store: Store,
  scopeKey: string,
  tasks: readonly Node[],
): Promise<OverviewSessions> {
  const scanned = tasks
    .toSorted((a, b) => -cmpStr(a.updated_at, b.updated_at))
    .slice(0, SESSION_SCAN_CAP);

  const rows: SessionRow[] = [];
  const histories = await store.bodySections.readSectionsMany(
    scanned.map((node) => node.id),
    { history: true },
  );
  for (const node of scanned) {
    for (const entry of histories.get(node.id)?.history ?? []) {
      // A row that moved no handle carries no session, so it joins no group —
      // it is not "unknown session" activity, it is activity the log cannot
      // attribute. Rows written before the handles existed read the same way.
      const session = entry.handles?.session;
      if (session !== undefined && session !== '') {
        rows.push({ at: entry.at, session, task: { id: node.id, title: node.title } });
      }
    }
  }

  const summaries = await store.artifacts.list({
    limit: SESSION_SUMMARY_CAP,
    project: scopeKey,
    tag: SESSION_SUMMARY_TAG,
  });
  const entries = joinSessionSummaries(
    groupSessionRows(rows),
    summaries.items.map((record) => ({
      createdAt: record.created_at,
      id: renderArtifactRef({ key: record.key, seq: record.seq }),
      links: record.links,
      summary: record.summary,
      title: record.title,
    })),
  );
  return { entries: entries.slice(0, OVERVIEW_CAP), shown: entries.length };
}

/**
 * The direction block (MMR-322) — the owned `## Next` prose (MMR-321) of the
 * project plus of the containers parenting live work, in ONE batched section
 * read alongside the project's own.
 *
 * **Filter, then cap** — never the reverse. The section's population is the
 * DIRECT parents of every live task: in-flight or ready, the FULL ready set and
 * not the capped head. Prose is then read for all of them, and only the
 * resulting list caps.
 *
 * Both widenings exist for the same reason — a cap upstream of the prose read
 * silently drops direction. Capping the containers first lets five prose-less
 * ones hide the only container with something to say; taking parents from the
 * capped ready head instead of the whole ready set does the same thing one step
 * earlier, hiding a container whose work merely sits below rank 5. Neither costs
 * anything to widen: the candidate set is DISTINCT PARENTS of live work (a
 * handful of containers, not the board), and
 * {@link import('../body-sections/store').BodySectionStore.readSectionsMany}
 * batches the read into one round-trip however many stems it carries.
 *
 * `count` is therefore a TRUE total over that population, and only the rendered
 * list caps at {@link OVERVIEW_CAP} — the prose is uncapped in length, so a board
 * with many parallel claims would otherwise turn a boot surface into a prose
 * dump. A dormant container's prose stays one `mimir get` away by design.
 */
async function directionOf(
  store: Store,
  set: DerivationSet,
  scopeKey: string,
  live: readonly Node[],
): Promise<OverviewDirection> {
  const candidates: Node[] = [];
  const seen = new Set<string>();
  for (const node of live) {
    const parent = node.parent_id === null ? undefined : set.nodeById.get(node.parent_id);
    if (parent === undefined || parent.type === 'task' || seen.has(parent.id)) {
      continue;
    }
    seen.add(parent.id);
    candidates.push(parent);
  }
  const ordered = candidates.toSorted((a, b) => a.seq - b.seq);
  // The project's stem is its bare KEY, so it rides the same batched read.
  const prose = await store.bodySections.readSectionsMany(
    [scopeKey, ...ordered.map((node) => node.id)],
    { next: true },
  );
  const withProse: OverviewDirection['containers'] = [];
  for (const node of ordered) {
    const next = prose.get(node.id)?.next?.text;
    if (next != null && next !== '') {
      withProse.push({ id: node.id, next, title: node.title });
    }
  }
  return {
    containers: withProse.slice(0, OVERVIEW_CAP),
    count: withProse.length,
    project: prose.get(scopeKey)?.next?.text ?? null,
  };
}

/** A needs-attention listing row (MMR-322) — the lean task plus the `going cold`
 * modifier. */
async function attentionRows(
  store: Store,
  set: DerivationSet,
  nodes: readonly Node[],
  asOf: string | undefined,
): Promise<OverviewAttentionTask[]> {
  return Promise.all(
    nodes.slice(0, OVERVIEW_CAP).map(async (node) => ({
      stale: isStale(set, node, { asOf }),
      task: await buildNodeView(store.bodySections, store.artifacts, set, node),
    })),
  );
}

/**
 * `overview` — one project's session-boot orientation surface (MMR-278, expanded
 * MMR-322 per ADR 0026): a flat, id-free, scope-honoring read composing the whole
 * board state into attention-ordered sections. Still ONE `loadWorkingSet` +
 * `deriveSet` over the existing pure predicates — never a `next`/`list`/`status`
 * entry point (each reloads the store), never a doctor pass.
 *
 * The composed sections add reads the working set cannot serve, each **bounded by
 * construction** rather than by the board's size: one seeds read (the untriaged
 * lane, triage's one-load precedent) plus one batched description read for its
 * ledes; `## History` for the {@link SESSION_SCAN_CAP} most recently touched
 * tasks; one `session_summary` artifact page; and `## Next` for the project plus
 * the deduped parents of live work.
 *
 * Counts before contents: every section carries its TRUE total even where the
 * list is capped.
 */
export async function overviewOf(
  store: Store,
  key: string,
  opts: OverviewOptions = {},
): Promise<OverviewReport> {
  const set = deriveSet(await store.loadWorkingSet());
  const scopeId = resolveScope(set, key);
  // An archived project 404s here exactly like `status`/`get`/`tree` (ADR 0015
  // hiding) — overview must never surface a shelf the siblings hide.
  if (set.archivedProjects.has(scopeId)) {
    throw projectNotFound(key);
  }
  const { status, distribution } = statusOfProject(set, scopeId);

  // Staged freezes are the recovery-requiring state, so they lead the section;
  // within each state, newest activity leads and UUID makes ties deterministic.
  const scratchpads = (await store.scratchpads.list(scopeId))
    .map(overviewScratchpadOf)
    .toSorted((a, b) => {
      if (a.state !== b.state) {
        return a.state === 'freezing' ? -1 : 1;
      }
      return -cmpStr(a.updatedAt, b.updatedAt) || cmpStr(a.id, b.id);
    });

  const tasks = set.ws.nodes.filter((n) => n.type === 'task' && n.project_id === scopeId);

  // in flight — the tasks under active hand (queued + in_progress + under_review + staged), uncapped.
  const inFlightNodes = tasks
    .filter((n) => isInFlightWord(nodeStatusWord(set, n)))
    .toSorted(byRankOrder(set));

  // ready — every ranked ready task, rank order. A task a live delivery
  // reserves is still ready work, so it counts here and keeps its container's
  // prose in direction.
  const readyNodes = tasks
    .filter((n) => n.rank !== null && isReady(set, n))
    .toSorted(byRankOrder(set));
  // next — the ready-queue head (matches `next`: todo, un-held, ranked, every
  // prerequisite settled, and reserved by no live delivery), rank order.
  const nextNodes = readyNodes.filter((n) => isNextCandidate(set, n));

  // awaiting — dependency-gated tasks (the `awaiting` status word), rank order.
  const awaitingNodes = tasks.filter((n) => isAwaiting(set, n)).toSorted(byRankOrder(set));

  const lean = (nodes: readonly Node[]): Promise<NodeView[]> =>
    Promise.all(nodes.map((node) => buildNodeView(store.bodySections, store.artifacts, set, node)));

  const inFlightTasks = await lean(inFlightNodes);
  const nextTop = await lean(nextNodes.slice(0, OVERVIEW_CAP));
  const awaitingTasks: OverviewAwaitingTask[] = await Promise.all(
    awaitingNodes.slice(0, OVERVIEW_CAP).map(async (node) => ({
      // The upstream ids this row awaits — the deps facet's awaiting-on data (own
      // or ancestor-inherited unsettled prerequisites), reduced to ids for the clause.
      awaitingOn: buildAwaitingOn(set, node.id).map((ref) => ref.id),
      task: await buildNodeView(store.bodySections, store.artifacts, set, node),
    })),
  );

  // hygiene — the counts, each with the capped head of its own listing (MMR-322).
  // Untriaged is the one seeds read (a `new` seed IS the untriaged lane); the same
  // read counts the parked seeds (MMR-473), a reminder that is never listed.
  const seeds = await store.seeds.listForProject(scopeId);
  const untriagedSeeds = seeds.filter((seed) => seed.lifecycle === 'new');
  const parkedSeeds = seeds.filter((seed) => seed.lifecycle === 'parked').length;
  const blockedNodes = tasks
    .filter((n) => nodeStatusWord(set, n) === 'blocked')
    .toSorted(byRankOrder(set));
  const staleNodes = tasks
    .filter((n) => isStale(set, n, { asOf: opts.asOf }))
    .toSorted(byRankOrder(set));

  const [direction, sessions, blockedRows, staleRows, untriagedRows] = await Promise.all([
    // The FULL ready set, not the capped head: the cap is a display bound on
    // `next`, and letting it reach back into the direction candidates would hide
    // a container's prose for no reason but its work's rank.
    directionOf(store, set, scopeId, [...inFlightNodes, ...readyNodes]),
    recentSessions(store, scopeId, tasks),
    attentionRows(store, set, blockedNodes, opts.asOf),
    attentionRows(store, set, staleNodes, opts.asOf),
    untriagedRowsOf(store, untriagedSeeds.slice(0, OVERVIEW_CAP)),
  ]);

  return {
    awaiting: { count: awaitingNodes.length, tasks: awaitingTasks },
    direction,
    hygiene: {
      blocked: blockedNodes.length,
      listings: { blocked: blockedRows, stale: staleRows, untriaged: untriagedRows },
      parkedSeeds,
      stale: staleNodes.length,
      untriaged: untriagedSeeds.length,
    },
    inFlight: { count: inFlightNodes.length, tasks: inFlightTasks },
    next: { count: nextNodes.length, tasks: nextTop },
    project: { distribution, id: scopeId, status },
    provisionalDecisions: await store.decisions.countProvisional(scopeId),
    scratchpads: { count: scratchpads.length, scratchpads: scratchpads.slice(0, OVERVIEW_CAP) },
    sessions,
  };
}

/**
 * The untriaged listing rows (MMR-322) — id, title, and the derived
 * `## Seed Description` lede, off ONE batched section read for the capped set
 * (the `mimir seeds` queue's own MMR-263 path). The lede is decorative, so a
 * rejected batch read degrades the rows to `lede: null` rather than failing the
 * whole orientation surface (ADR 0017).
 */
async function untriagedRowsOf(
  store: Store,
  seeds: readonly { key: string; seq: number; title: string }[],
): Promise<OverviewSeed[]> {
  const rows = seeds.map((seed) => ({
    id: renderSeedRef({ key: seed.key, seq: seed.seq }),
    lede: null as string | null,
    title: seed.title,
  }));
  if (rows.length === 0) {
    return rows;
  }
  let descriptions: ReadonlyMap<string, string | null>;
  try {
    descriptions = await store.seeds.loadDescriptions(
      seeds.map((seed) => ({ key: seed.key, seq: seed.seq })),
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`mimir: seed description read failed — overview without previews (${message})`);
    return rows;
  }
  for (const row of rows) {
    row.lede = deriveLede(descriptions.get(row.id) ?? null);
  }
  return rows;
}

/** Portfolio artifact search options (MMR-322) — the CLI/MCP-facing shape of the
 * {@link import('../artifacts/store').ArtifactListQuery} seam query. */
export type ArtifactQueryOptions = {
  /** A project KEY, or undefined for the cross-project feed. */
  scope?: string;
  tag?: string;
  /** `created_at` date filters in the shared grammar (ADR 0029), AND-composed. */
  dates?: readonly DateFilter[];
  /** The caller's IANA timezone — how every bare date in `dates` resolves. */
  timeZone?: string;
  q?: string;
  limit?: number;
  offset?: number;
};

/**
 * The artifact feed's `created_at` date field — the one date field the resource
 * exposes, and the field every transport's date tokens must name (ADR 0029).
 */
export const ARTIFACT_DATE_FIELD = 'created_at';

/**
 * `artifacts` — the cross-project artifact feed (MMR-52, surfaced as a verb in
 * MMR-322): a thin read-only envelope over the {@link
 * import('../artifacts/store').ArtifactStore} `list` query, newest-first,
 * metadata only (a body is `get KEY-aN --col content`). Unlike `overview` it
 * spans projects — an omitted `scope` IS the portfolio query.
 *
 * Archived projects' artifacts read as absent (ADR 0015). Archived state lives
 * with the node store, which the artifact seam must not reach into, so the
 * exclude set is resolved here off the same working-set read every other
 * intent-layer query takes.
 */
export async function listArtifacts(
  store: Store,
  opts: ArtifactQueryOptions = {},
): Promise<SetResult<ArtifactSummary>> {
  // Resolved BEFORE the read: an unreadable date is a refusal, and a refusal
  // should never have cost a store load (MMR-39's rule, at the intent seam).
  const created =
    opts.dates === undefined || opts.dates.length === 0
      ? undefined
      : dateFilterWindows(opts.dates, opts.timeZone);
  const ws = await store.loadWorkingSet();
  if (opts.scope !== undefined && !ws.projects.some((p) => p.key === opts.scope)) {
    throw projectNotFound(opts.scope);
  }
  const query: ArtifactListQuery = {
    excludeProjects: ws.projects.filter((p) => p.archived_at !== null).map((p) => p.key),
  };
  if (opts.scope !== undefined) {
    query.project = opts.scope;
  }
  if (opts.tag !== undefined) {
    query.tag = opts.tag;
  }
  if (opts.q !== undefined && opts.q !== '') {
    query.q = opts.q;
  }
  if (created !== undefined) {
    query.created = created;
  }
  if (opts.limit !== undefined) {
    query.limit = opts.limit;
  }
  if (opts.offset !== undefined) {
    query.offset = opts.offset;
  }
  const result = await store.artifacts.list(query);
  const items = result.items.map((record) => {
    const summary: ArtifactSummary = {
      createdAt: record.created_at,
      delivery: record.delivery,
      id: renderArtifactRef({ key: record.key, seq: record.seq }),
      links: canonicalSetOrder(record.links),
      project: record.key,
      tags: record.tags,
      title: record.title,
    };
    // Optional (MMR-319): no lede, no key on the wire.
    if (record.summary !== null) {
      summary.summary = record.summary;
    }
    return summary;
  });
  return {
    items,
    returned: items.length,
    startsAt: opts.offset ?? 0,
    total: result.total,
  };
}
