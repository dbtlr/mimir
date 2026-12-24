import { SEED_KIND_VALUES } from '@mimir/contract';
import type {
  Priority,
  SeedDetail,
  SeedKind,
  SeedLifecycle,
  SeedStatusSelector,
  Size,
  SeedView,
} from '@mimir/contract';
import { isMember } from '@mimir/helpers';

import { assertBoardActive } from '../archive-lock';
import { insertCheckedTask } from '../create';
import { dateFilterWindows, withinWindow } from '../dates';
import type { DateFilter } from '../dates';
import type { DerivationSet } from '../derive';
import { deriveSet, findNodeInSet, findProjectInSet, isNodeSettled } from '../derive';
import { invariant, notFound, projectNotFound, validation } from '../errors';
import { parseId, parseSeedRef, renderId, renderSeedRef } from '../ids';
import type { Node, Project } from '../model';
import { blankProseField, refuseBlankProse, refuseExcessMarkdown } from '../mutations/data';
import { refuseWrongKind } from '../record-refusal';
import type { Store } from '../store';
import { isCanonicalInstant } from '../time';
import { assertTitleWithinCap, splitCapture } from './capture';
import { deriveLede } from './lede';
import { isTerminalSeed } from './store';
import type { SeedRecord } from './store';

/**
 * The seed verb surface (MMR-245) — the transport-agnostic read + mutation
 * layer the CLI, MCP, and HTTP all render, paralleling the node intent layer.
 *
 * **The resolving read seam.** Every verb-facing read routes through a
 * {@link SeedResolver} + {@link resolveSeedView}: the per-record store read stays
 * dumb, and it is HERE that a read nulls/prunes a reference that names nothing
 * live — an unknown or archived `requester` reads as `null`, a `spawned` ref
 * that resolves to no live work node is pruned. The resolver is project-scoped
 * (MMR-251): the single-seed reads and every write echo build it from an
 * all-projects read plus only the spawned targets' nodes — never a whole-store
 * load — while the read still computes `readyToResolve` live (the house rule:
 * derive, never store).
 */

/** The seed queue universe (MMR-245): a lifecycle word, or the `live`/`all` unions.
 * Single-sourced in `@mimir/contract`; re-exported so `core` consumers (the three
 * transports) import it from one place. */
export type { SeedStatusSelector } from '@mimir/contract';

/** The default `live` queue — the untriaged and in-flight seeds. A parked seed is
 * set aside on purpose (MMR-473), so it is listed only by `parked` or `all`. */
const isLive = (lifecycle: SeedLifecycle): boolean =>
  lifecycle === 'new' || lifecycle === 'promoted';

/** Narrow a raw `kind` value to the closed seed-kind enum, or `null` when it is
 * absent/non-string/foreign — the ONE narrowing every transport boundary shares
 * (CLI/MCP/HTTP), each throwing its own error type on `null` (M4). */
export function asSeedKind(value: unknown): SeedKind | null {
  return typeof value === 'string' && isMember(value, SEED_KIND_VALUES) ? value : null;
}

/**
 * The shared read context: the active project keys (an unknown `requester`
 * nulls against this) plus the derived working set (spawned refs + settledness
 * resolve against its surviving nodes). Archived projects read as absent, so their keys and
 * nodes are excluded from resolution.
 *
 * **Project-scoped (MMR-251).** The single-seed reads and every write echo build
 * this from a lightweight all-projects read plus ONLY the nodes of the seed's
 * spawned targets' projects — never a whole-store load. All projects are present
 * (the requester-null and archived-board-hiding derive over them); only the spawned
 * targets' nodes are loaded (a task settles by its own lifecycle, a container by its
 * in-project descendant rollup, so the target's project is the whole settledness
 * closure). {@link resolveSeedView} reads the
 * `DerivationSet` API, so scoping is invisible to it.
 */
type SeedResolver = { projectKeys: ReadonlySet<string>; set: DerivationSet };

/** The active (non-archived) project keys — an archived board reads as absent, so its key is not "known" for board/requester resolution. */
function activeKeys(projects: readonly Project[]): Set<string> {
  return new Set(projects.filter((p) => p.archived_at === null).map((p) => p.key));
}

/** The distinct owning-project keys of the seeds' spawned work-node stems — the
 * projects whose nodes the resolving read must load to settle/prune the refs. A
 * non-`KEY-seq` stem contributes nothing (it resolves to no node either way). */
function spawnedTargetKeys(records: readonly Pick<SeedRecord, 'spawned'>[]): string[] {
  const keys = new Set<string>();
  for (const rec of records) {
    for (const stem of rec.spawned) {
      const ref = parseId(stem);
      if (ref !== null) {
        keys.add(ref.key);
      }
    }
  }
  return [...keys];
}

/** Assemble a resolver from an all-projects read + the (project-scoped) nodes that
 * settle/prune the spawned refs. Edges and tags are irrelevant to seed resolution
 * (settledness never consults edges), so the derived set carries none. */
function buildResolver(projects: readonly Project[], nodes: readonly Node[]): SeedResolver {
  const set = deriveSet({
    deliveries: new Map(),
    edges: [],
    nodeTags: new Map(),
    nodes,
    projectTags: new Map(),
    projects,
    settledRules: new Map(),
    taskChecks: new Map(),
  });
  return { projectKeys: activeKeys(projects), set };
}

/**
 * Read a seed and render its resolved view (MMR-251), scoping the resolution to the
 * spawned targets' projects rather than the whole store. `projects` is the
 * already-loaded all-projects read (shared with the caller's guard, so it is read
 * once per verb); an absent seed throws `not_found`. Every write verb echoes through
 * here so it resolves its references the same way as {@link getSeed}.
 */
async function echoSeed(
  store: Store,
  ref: { key: string; seq: number },
  projects: readonly Project[],
  opts: { content?: boolean } = {},
): Promise<SeedView> {
  const rec = await store.seeds.load(ref.key, ref.seq, opts);
  if (rec === undefined) {
    throw notFound(`${renderSeedRef(ref)} doesn't exist`);
  }
  return resolveSingleSeed(store, rec, projects);
}

async function resolveSingleSeed(
  store: Store,
  rec: SeedRecord & { description?: string | null },
  projects: readonly Project[],
): Promise<SeedView> {
  const keys = spawnedTargetKeys([rec]);
  // Presence for the scoped node read derives from the projects read (MMR-251), never
  // the requested spawned-target keys: a target in an unknown project loads no nodes,
  // exactly as over the whole-store load, so the ref prunes.
  const valid = new Set(projects.map((p) => p.key));
  const nodes = keys.length > 0 ? await store.loadNodesForProjects(keys, valid) : [];
  return resolveSeedView(rec, buildResolver(projects, nodes));
}

/**
 * A stored seed record → its resolved verb-facing view. The one seam where the
 * verbs null/prune what the validator would drop: an unknown `requester` → null,
 * a dangling `spawned` ref → pruned. `readyToResolve` is derived from the pruned
 * survivors — a `promoted` seed with ≥1 surviving spawned node, all settled.
 */
function resolveSeedView(
  rec: SeedRecord & { description?: string | null },
  r: SeedResolver,
): SeedView {
  const requester =
    rec.requester !== null && !r.projectKeys.has(rec.requester) ? null : rec.requester;
  // Each spawned ref → its work node, keeping only those that resolve. A ref whose
  // node was deleted (truly dangling) drops from both display and readiness.
  const resolved = rec.spawned
    .map((stem) => ({ node: findNodeInSet(r.set, stem), stem }))
    .filter((x): x is { node: NonNullable<typeof x.node>; stem: string } => x.node !== undefined);
  // DISPLAY facet: a ref whose board is since-archived reads as absent,
  // so it is hidden from `spawned[]` — but it still counts for readiness below.
  const spawned = resolved
    .filter((x) => !r.set.archivedProjects.has(x.node.project_id))
    .map((x) => x.stem);
  // READINESS is derived over the UNPRUNED survivors: an archived-board node is
  // settled (archiving is a stronger "this is over" than done), so spawned work in a since-archived
  // board never pins readyToResolve false forever, and readiness reverts on unarchive.
  const readyToResolve =
    rec.lifecycle === 'promoted' &&
    resolved.length > 0 &&
    resolved.every(
      (x) => r.set.archivedProjects.has(x.node.project_id) || isNodeSettled(r.set, x.node),
    );
  const view: SeedView = {
    createdAt: rec.created_at,
    id: renderSeedRef({ key: rec.key, seq: rec.seq }),
    kind: rec.kind,
    lifecycle: rec.lifecycle,
    project: rec.key,
    readyToResolve,
    requester,
    spawned,
    title: rec.title,
    updatedAt: rec.updated_at,
  };
  if ('description' in rec) {
    view.description = rec.description ?? null;
  }
  return view;
}

export type ListSeedsOptions = {
  /** The target board whose queue to read; absent (or the literal `'all'`) = every
   * active project. Honoring `'all'` at the seam is what lets all three transports
   * converge on one mapping (MMR-245/B5b). */
  project?: string;
  /** Requester-side filter — seeds whose (resolved) requester is this project key. */
  requester?: string;
  /** The queue universe (default `live` = new + promoted). */
  status?: SeedStatusSelector;
  /** Order by age (`created_at`): `asc` = oldest-first (FIFO, the default). */
  sort?: 'asc' | 'desc';
  /** `created_at` date filters in the shared grammar, AND-composed. */
  dates?: readonly DateFilter[];
  /** The caller's IANA timezone — how every bare date in `dates` resolves. */
  timeZone?: string;
};

/** The seed queue's `created_at` date field — the one date field it exposes. */
export const SEED_DATE_FIELD = 'created_at';

/**
 * `seeds` — the queue read (MMR-245). Default: LIVE only (new + promoted),
 * OLDEST-first (the longest-waiting seed is the triage priority). Scoped to one
 * board via `project`, or every active project when absent; `requester` filters
 * to the requester-side listing. Reads through the resolving seam, so an unknown
 * requester and dangling spawned refs are already nulled/pruned.
 */
export async function listSeeds(store: Store, opts: ListSeedsOptions = {}): Promise<SeedView[]> {
  return (await listSeedsResolved(store, opts)).views;
}

/**
 * The queue read PLUS the working set it resolved over (MMR-251/D4) — so the triage
 * pass reuses ONE load for both its live-seed checks (this listing) and its own
 * board-task check, rather than each deriving a whole-store set. Unlike the
 * single-seed reads, the listing stays a whole-store load: it is inherently
 * board-wide and its set is what triage's check (c) reads the board's own tasks from.
 */
export async function listSeedsResolved(
  store: Store,
  opts: ListSeedsOptions = {},
): Promise<{ views: SeedView[]; set: DerivationSet }> {
  // Resolved BEFORE the read: an unreadable date is a refusal, and a refusal
  // should never have cost a store load (MMR-39's rule, at the intent seam).
  const created =
    opts.dates === undefined || opts.dates.length === 0
      ? undefined
      : dateFilterWindows(opts.dates, opts.timeZone);
  const set = deriveSet(await store.loadWorkingSet());
  const r: SeedResolver = { projectKeys: activeKeys(set.ws.projects), set };
  // `'all'` is the every-active-board selector, equivalent to omitting `project` —
  // handled HERE so CLI `-p all`, HTTP `?project=all`, and MCP converge (B5b).
  const project = opts.project === 'all' ? undefined : opts.project;
  if (project !== undefined && !r.projectKeys.has(project)) {
    throw projectNotFound(project);
  }
  // Bound: one project's inventory. Unbound: ONE whole-store find (E1), filtered to
  // ACTIVE boards (archived-parity — an archived board's seeds read as absent).
  const records: SeedRecord[] =
    project !== undefined
      ? await store.seeds.listForProject(project)
      : (await store.seeds.listAll()).filter((rec) => r.projectKeys.has(rec.key));
  const status = opts.status ?? 'live';
  let views = records.map((rec) => resolveSeedView(rec, r));
  if (opts.requester !== undefined) {
    views = views.filter((v) => v.requester === opts.requester);
  }
  if (created !== undefined) {
    views = views.filter((v) => withinWindow(created, v.createdAt));
  }
  views = views.filter((v) => {
    if (status === 'all') {
      return true;
    }
    if (status === 'live') {
      return isLive(v.lifecycle);
    }
    return v.lifecycle === status;
  });
  // Oldest-first FIFO by created_at; the tiebreak is project key then NUMERIC seq
  // (matching the node queues' `cmpStr(projectKey) || a.seq - b.seq` shape) so a
  // same-timestamp KEY-s10 sorts after KEY-s2, not before it lexically. desc reverses.
  views.sort(
    (a, b) =>
      cmp(a.createdAt, b.createdAt) ||
      cmp(a.project, b.project) ||
      (parseSeedRef(a.id)?.seq ?? 0) - (parseSeedRef(b.id)?.seq ?? 0),
  );
  if (opts.sort === 'desc') {
    views.reverse();
  }
  // Derive-at-read lede (MMR-263): batch-read the `## Seed Description` for the
  // LIVE seeds in ONE native section read, then derive the bounded lede server-side
  // (the single source every transport renders). Settled rows carry no lede — their
  // body comes on demand from the detail read. Nothing is stored.
  await attachLede(store, views);
  return { set, views };
}

/** Attach the derived lede to the non-terminal views in `views` (mutated in place)
 * from a single batched section read (MMR-263). A no-op when every view is settled.
 *
 * The lede is decorative, so a REJECTED batch read (a transport-level fault)
 * must not abort the queue: the live rows degrade to `lede: null` and the fault is noted on stderr —
 * the one channel every transport shares (CLI terminal, host log, MCP
 * server stderr) without a wire change — so the degradation is diagnosable, not
 * silent. */
async function attachLede(store: Store, views: SeedView[]): Promise<void> {
  const live = views.filter((v) => !isTerminalSeed(v.lifecycle));
  const refs = live
    .map((v) => parseSeedRef(v.id))
    .filter((ref): ref is { key: string; seq: number } => ref !== null);
  if (refs.length === 0) {
    return;
  }
  let descriptions: ReadonlyMap<string, string | null>;
  try {
    descriptions = await store.seeds.loadDescriptions(refs);
  } catch (error) {
    for (const view of live) {
      view.lede = null;
    }
    const message = error instanceof Error ? error.message : String(error);
    console.error(`mimir: seed description read failed — listing without previews (${message})`);
    return;
  }
  for (const view of live) {
    view.lede = deriveLede(descriptions.get(view.id) ?? null);
  }
}

function cmp(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  return a > b ? 1 : 0;
}

/**
 * One seed's resolved view and lifecycle history, with the `## Seed Description`
 * prose via `content`. Callers can skip the history read with `history: false`.
 * A seed whose owning project reads as absent (or a non-seed id) throws `not_found`.
 */
export async function getSeed(
  store: Store,
  id: string,
  opts: { content?: boolean; history?: boolean } = {},
): Promise<SeedDetail> {
  const ref = requireSeedRef(id);
  // Project-scoped (MMR-251): the lightweight all-projects read gates the board,
  // then resolve only the seed's spawned targets.
  const projects = await store.loadProjects();
  if (!activeKeys(projects).has(ref.key)) {
    throw notFound(`${id} doesn't exist`);
  }
  if (opts.history === false) {
    return { ...(await echoSeed(store, ref, projects, opts)), history: [] };
  }
  const rec = await store.seeds.loadDetail(ref.key, ref.seq, opts);
  if (rec === undefined) {
    throw notFound(`${renderSeedRef(ref)} doesn't exist`);
  }
  const view = await resolveSingleSeed(store, rec, projects);
  // Import preserves legacy timestamps verbatim. Doctor reports malformed entries.
  const history = rec.history
    .filter((entry) => entry.kind === 'lifecycle' && isCanonicalInstant(entry.at))
    .map(({ at, caller, from, reason, to }) => ({ at, caller, from, reason, to }));
  return { ...view, history };
}

export type FileSeedInput = {
  /** The target project (the board the seed is filed against). */
  project: string;
  /** The capture blob (MMR-263): the first line is the title, the rest is the body
   * (split at the first newline). A single line is a title-only capture. */
  title: string;
  kind: SeedKind;
  /** Explicit prose for the `## Seed Description` body section — wins over the
   * capture blob's split body when provided. */
  description?: string | null;
  /** Requester-side project key; `null` = self-filed at the target board. */
  requester?: string | null;
};

/**
 * `seed` — file a seed (MMR-245). The target project must be active; a
 * non-`null` requester must name a known project. Echoes the created record.
 */
export async function fileSeed(store: Store, input: FileSeedInput): Promise<SeedView> {
  // One-blob capture grammar (MMR-263): the first line is the title, the rest is
  // the body; an explicit description wins over the split. The hard title cap is
  // the forcing function that keeps prose out of the title.
  const { title, description } = splitCapture(input.title, input.description);
  if (title === '') {
    throw validation('a seed requires a title');
  }
  assertTitleWithinCap(title);
  refuseExcessMarkdown(description);
  // Project-scoped guard (MMR-251): the lightweight all-projects read is all the
  // target/requester active-checks need — a fresh seed spawns nothing.
  const projects = await store.loadProjects();
  const keys = activeKeys(projects);
  if (!keys.has(input.project)) {
    throw projectNotFound(input.project);
  }
  // Coerce '' → null up front so an empty requester can NEVER bypass the
  // known-project guard nor store an empty requester (B5c); it self-files.
  const requester = input.requester == null || input.requester === '' ? null : input.requester;
  if (requester !== null && !keys.has(requester)) {
    throw validation(
      `requester ${requester} is not a known project`,
      'the requester is a board key (KEY); omit it to self-file',
    );
  }
  // `create` returns the held record IN FULL (MMR-251/MMR-196): a fresh seed adds no
  // work node and changes no project, so the projects read still resolves the echo —
  // no read-back of the seed just written, no whole-store load.
  const created = await store.seeds.create({
    description,
    key: input.project,
    kind: input.kind,
    requester,
    title,
  });
  return resolveSeedView(created, buildResolver(projects, []));
}

export type PromoteSeedInput = {
  /** Create mode: the parent node (`KEY-seq`) for the new task. */
  parent?: string;
  /** Link mode: an EXISTING work node (`KEY-seq`) to record as spawned (no create). */
  link?: string;
  // Create-task args (inherited by the spawned task; title/desc default from the seed).
  title?: string;
  description?: string | null;
  priority?: Priority | null;
  size?: Size | null;
  tags?: string[];
};

/**
 * `promote KEY-sN` — germinate the seed into work (MMR-245). Create mode
 * (`--parent`) creates a task via `insertCheckedTask` (inheriting its guarantees) with
 * the seed's title/description as defaults, inside the seed write, so the task
 * and its spawned link land together or not at all (MMR-952); link mode (`--link`) records an
 * existing node as spawned without creating. Either way it appends the spawned
 * provenance link and, on the FIRST promote, transitions `new → promoted`
 * (repeatable while promoted). `--parent` and `--link` are mutually exclusive.
 * Returns the updated seed, the created id (create mode only), and
 * `spawnedId` — the task a composer wants (the created task in `--parent`
 * mode, the linked id in `--link` mode; MMR-259). Every promote spawns or
 * links exactly one, so `spawnedId` is never undefined.
 */
export async function promoteSeed(
  store: Store,
  id: string,
  input: PromoteSeedInput,
): Promise<{ seed: SeedView; created?: string; spawnedId: string }> {
  const ref = requireSeedRef(id);
  if (input.parent !== undefined && input.link !== undefined) {
    throw validation('promote takes a parent (to file a task) or a link (to record one), not both');
  }
  if (input.link !== undefined) {
    const { description, priority, size, tags, title } = input;
    const given = Object.entries({ description, priority, size, tags, title })
      .filter(([, value]) => value !== undefined && value !== null)
      .map(([name]) => name);
    if (given.length > 0) {
      throw validation(
        `promote with a link takes no ${given.join(', ')}`,
        `they describe a new task; change ${input.link} itself instead`,
      );
    }
  }
  const rec = await store.seeds.load(ref.key, ref.seq, { content: true });
  if (rec === undefined) {
    throw notFound(`${id} doesn't exist`);
  }
  if (isTerminalSeed(rec.lifecycle)) {
    throw validation(
      `seed ${id} is ${rec.lifecycle} — a terminal seed cannot be promoted`,
      'promote applies to a new, parked, or promoted seed',
    );
  }

  // The mid-promote whole-store load resolves an ARBITRARY `--parent`/`--link` node
  // (any board), so it stays whole-store; the echo reuses it (below) rather than
  // paying a second find.
  const ws = await store.loadWorkingSet();
  const set = deriveSet(ws);
  // Assert the seed's OWN board is active up front, for its error — a promote on
  // an archived board must create nothing and mutate nothing.
  // The seed write holds the board's lock again, for an archive that lands after
  // this check (MMR-685, MMR-952).
  assertBoardActive(findProjectInSet(set, ref.key), ref.key);
  let createdStem: string;
  let created: string | undefined;
  // The just-spawned task post-dates the mid-promote load, so it is stitched into
  // the echo set below (create mode only); link mode targets a node already in `set`.
  let createdNode: Node | undefined;
  if (input.link !== undefined) {
    const node = findNodeInSet(set, input.link);
    if (node === undefined || set.archivedProjects.has(node.project_id)) {
      throw notFound(
        `${input.link} doesn't exist`,
        'find its id with search, or list the tasks of its project',
      );
    }
    createdStem = node.id;
    // ONE atomic seed write from ONE load: append the spawned link, cross
    // new → promoted (first promote only), stamp updated_at, append the History
    // record. Idempotent: a re-run with the stem already linked and the seed
    // already promoted is a no-op, so a retried `--link` cannot double-record (B2).
    await store.seeds.germinate(ref.key, ref.seq, createdStem);
  } else if (input.parent !== undefined) {
    refuseWrongKind(input.parent, 'node', 'phase or initiative');
    const parent = findNodeInSet(set, input.parent);
    if (parent === undefined || set.archivedProjects.has(parent.project_id)) {
      throw notFound(`${input.parent} doesn't exist`, 'a task parent is a phase or initiative');
    }
    const key = parent.project_id;
    const taskInput = {
      description: input.description ?? rec.description ?? null,
      parentId: parent.id,
      priority: input.priority,
      size: input.size,
      tags: input.tags,
      title: input.title ?? rec.title,
    };
    // The same seed write, with the task created inside it (MMR-952): one
    // transaction under the seed board's archive lock, so an archive that
    // commits meanwhile leaves neither a task nor a spawned link, and a retry
    // after unarchiving cannot duplicate the task.
    let task: Node | undefined;
    await store.seeds.germinate(ref.key, ref.seq, async (w) => {
      task = await insertCheckedTask(w, taskInput);
      return renderId({ key, seq: task.seq });
    });
    if (task === undefined) {
      throw invariant('a create-mode germinate committed without creating its task');
    }
    createdStem = renderId({ key, seq: task.seq });
    created = createdStem;
    createdNode = { ...task, id: createdStem };
  } else {
    throw validation('promote needs a parent to file a task under, or a link to an existing task');
  }
  // Echo by reusing the mid-promote load (MMR-251/D2): resolution is project-scoped,
  // so the whole-store set already resolves every spawned ref; create mode just
  // stitches in the task it spawned. No second whole-store find. Only the now-promoted
  // seed record is re-read (its lifecycle/spawned/updated_at changed).
  const echoSet =
    createdNode === undefined ? set : deriveSet({ ...ws, nodes: [...ws.nodes, createdNode] });
  const echoResolver: SeedResolver = {
    projectKeys: activeKeys(ws.projects),
    set: echoSet,
  };
  const post = await store.seeds.load(ref.key, ref.seq, { content: true });
  if (post === undefined) {
    throw notFound(`${id} doesn't exist`);
  }
  return { created, seed: resolveSeedView(post, echoResolver), spawnedId: createdStem };
}

/**
 * `reject` / `resolve KEY-sN "<reason>"` — the terminal transitions (MMR-245).
 * Both are reachable from any live state; the reason is required and rides the
 * `## History` record. The store's lifecycle machine enforces the legal edge and
 * terminal-freeze.
 */
export async function transitionSeed(
  store: Store,
  id: string,
  to: 'resolved' | 'rejected',
  reason: string,
): Promise<SeedView> {
  requireSeedRef(id);
  if (reason.trim() === '') {
    throw validation(`${to === 'rejected' ? 'reject' : 'resolve'} requires a reason`);
  }
  return moveSeed(store, id, to, reason);
}

/**
 * `park KEY-sN ["<reason>"]` — set an untriaged seed aside on purpose (MMR-473).
 * A parked seed stops counting as untriaged but stays a live record: it can still
 * be edited, promoted, resolved, or rejected. The reason is optional, as on a
 * task park, and rides the `## History` record.
 */
export async function parkSeed(store: Store, id: string, reason?: string): Promise<SeedView> {
  return moveSeed(
    store,
    id,
    'parked',
    reason === undefined || reason.trim() === '' ? null : reason,
  );
}

/** `unpark KEY-sN` — return a parked seed to the untriaged queue (MMR-473). */
export async function unparkSeed(store: Store, id: string): Promise<SeedView> {
  return moveSeed(store, id, 'new', null, 'parked');
}

/** Parse a seed id. An id of another kind is refused as `validation` naming its
 * kind; a string that parses as no id gets the one `not_found`. */
function requireSeedRef(id: string): { key: string; seq: number } {
  refuseWrongKind(id, 'seed');
  const ref = parseSeedRef(id);
  if (ref === null) {
    throw notFound(`${id} is not a seed id`, 'seed ids look like KEY-sN');
  }
  return ref;
}

/** Move a seed along its lifecycle machine on an active board and echo it — the
 * shared body of the terminal and parking verbs. `from`, when given, names the one
 * state the verb applies to, refused in the verb's own words rather than as a bare
 * illegal edge — checked after the board guard, so an archived board never
 * reveals a seed's state. */
async function moveSeed(
  store: Store,
  id: string,
  to: SeedLifecycle,
  reason: string | null,
  from?: SeedLifecycle,
): Promise<SeedView> {
  const ref = requireSeedRef(id);
  // One projects read serves the board-active guard AND the echo (MMR-251): no
  // whole-store load for either, and no second read for the echo.
  const projects = await store.loadProjects();
  assertBoardActive(
    projects.find((p) => p.key === ref.key),
    ref.key,
  );
  if (from !== undefined) {
    const rec = await store.seeds.load(ref.key, ref.seq);
    if (rec !== undefined && rec.lifecycle !== from) {
      throw validation(`seed ${id} is not ${from} (is ${rec.lifecycle})`);
    }
  }
  await store.seeds.transition(ref.key, ref.seq, to, reason);
  return echoSeed(store, ref, projects, { content: true });
}

export type UpdateSeedFields = {
  title?: string;
  kind?: SeedKind;
  /** The `## Seed Description` prose; `null` clears it, blank text is refused. */
  description?: string | null;
};

/**
 * `update KEY-sN` — patch a LIVE seed's title/kind/description (MMR-245). The
 * store refuses a terminal (frozen) seed and an absent one; `requester`/`spawned`
 * are verb-owned and never hand-patched here. With `expected`, the values the
 * saved fields held when the edit began, the store refuses the whole patch as a
 * conflict when one of them has changed since (MMR-990).
 */
export async function updateSeed(
  store: Store,
  id: string,
  fields: UpdateSeedFields,
  expected?: UpdateSeedFields,
): Promise<SeedView> {
  const ref = requireSeedRef(id);
  refuseGuardOnUnsavedField(fields, expected);
  // `update --title` inherits the capture title cap (MMR-263) — the same forcing
  // function, so a title can never grow past the cap after the fact.
  if (fields.title !== undefined) {
    if (fields.title.trim() === '') {
      throw validation('a seed requires a title');
    }
    assertTitleWithinCap(fields.title);
  }
  // One projects read serves the board-active guard AND the echo (MMR-251).
  const projects = await store.loadProjects();
  assertBoardActive(
    projects.find((p) => p.key === ref.key),
    ref.key,
  );
  await refuseBlankProseOnLiveSeed(store, ref, fields);
  refuseExcessMarkdown(fields.description);
  await store.seeds.patch(ref.key, ref.seq, fields, expected);
  return echoSeed(store, ref, projects, { content: true });
}

/**
 * A guard (MMR-990) names the value a saved field held when its edit began, so
 * it names only fields the update saves: a guard on a field left alone would
 * refuse the save over a change it never overwrites.
 */
function refuseGuardOnUnsavedField(fields: UpdateSeedFields, expected?: UpdateSeedFields): void {
  if (expected === undefined) {
    return;
  }
  const unsaved = (['title', 'kind', 'description'] as const).filter(
    (field) => expected[field] !== undefined && fields[field] === undefined,
  );
  if (unsaved.length > 0) {
    throw validation(`a seed update guards only the fields it saves: ${unsaved.join(', ')}`);
  }
}

/**
 * Refuse blank prose, but let an absent or terminal seed keep its own refusal.
 * An absent seed is refused here with the store's not-found error, so a seed
 * created between this read and the patch never takes the blank. A terminal
 * seed falls through to `patch`'s frozen refusal, which raises before it writes
 * anything; a terminal seed never turns live again. The seed is read only when
 * the fields carry a blank, so an ordinary update costs no extra read.
 */
async function refuseBlankProseOnLiveSeed(
  store: Store,
  ref: { key: string; seq: number },
  fields: UpdateSeedFields,
): Promise<void> {
  if (blankProseField(fields) === undefined) {
    return;
  }
  const seed = await store.seeds.load(ref.key, ref.seq);
  if (seed === undefined) {
    throw notFound(`${renderSeedRef(ref)} doesn't exist`);
  }
  if (!isTerminalSeed(seed.lifecycle)) {
    refuseBlankProse(fields);
  }
}
