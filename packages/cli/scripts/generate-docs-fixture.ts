import { Database } from 'bun:sqlite';
// Dev script, not a test body.
// oxlint-disable vitest/require-hook
/**
 * Docs fixture generator — build a throwaway SQLite store holding a
 * one-of-everything set of work states, so the docs screenshots and the
 * console's visual smokes capture state-dependent UI treatments without
 * pointing at a real store.
 *
 * The store is built through the SAME core mutations the product uses (create
 * verbs, lifecycle/hold transitions, dependency edges, tags, the artifact seam,
 * the seed surface) over the SQLite store — never raw table writes — so every
 * derived reading (status words, rollups, stale, seed lanes) is exactly what the app derives at runtime.
 *
 * Backdating rides a frozen clock (`setSystemTime`, verified under plain
 * `bun run`): the "going cold" cohort is created ~20 days in the past so the
 * 14-day stale threshold fires, then the clock is restored for the fresh work.
 *
 * Run: `bun run fixtures:docs [target-file]` (default
 * `.dev/fixtures/docs/store.sqlite`), then serve it with the development host:
 * `MIMIR_DATA_DIR=<target directory> bun run dev:ui`. The host opens
 * `store.sqlite` from its data directory, so keep that file name. The default
 * sits outside every installation's data directory, so no installation opens it
 * unasked.
 *
 * The {@link Board} helper carries canonical project keys and node stems through
 * every operation, matching the runtime store seam.
 */
import { setSystemTime } from 'bun:test';
import { lstatSync, mkdirSync, rmSync } from 'node:fs';
import type { Stats } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

import type { BriefPiece, SeedLane, StatusWord, TaskStatusWord } from '@mimir/contract';
import {
  abandonTask,
  annotate,
  archiveProject,
  attachArtifact,
  blockTask,
  buildSqliteStore,
  completeTask,
  createInitiative,
  createPhase,
  createProject,
  createTask,
  depend,
  deriveSet,
  fileSeed,
  findNodeInSet,
  findProjectInSet,
  isStale,
  listSeeds,
  LocalEngine,
  nodeStatusWord,
  parkSeed,
  parkTask,
  promoteSeed,
  queueTask,
  renderArtifactRef,
  renderId,
  seedLane,
  startTask,
  stageTask,
  submitTask,
  tagEntities,
  transitionSeed,
  updateNode,
  updateProject,
} from '@mimir/core';
import type { Store } from '@mimir/core';

/** How far back the "going cold" cohort is stamped — comfortably past the 14-day
 * stale threshold so backdated in_progress/ready tasks read as stale. */
const COLD_EPOCH_DAYS = 20;

/** Default target — under the gitignored `.dev/` dev tree, and beside rather
 * than at the from-source store (`.dev/store.sqlite`), so no installation opens
 * it unless a host is pointed at its directory. */
const DEFAULT_TARGET = join('.dev', 'fixtures', 'docs', 'store.sqlite');

/**
 * The projects this generator creates. The replace guard keys on them: an
 * existing store is replaced only when every project in it is one of these,
 * so pointing the script at a real store refuses instead of destroying it.
 */
export const FIXTURE_PROJECTS: readonly string[] = ['AUR', 'BCN', 'CIR', 'DLT', 'EMB'];

/**
 * A board-scoped verb façade over canonical project keys and node stems.
 */
class Board {
  private readonly store: Store;
  readonly key: string;

  constructor(store: Store, key: string) {
    this.store = store;
    this.key = key;
  }

  private async projectId(): Promise<string> {
    const set = deriveSet(await this.store.loadWorkingSet());
    const project = findProjectInSet(set, this.key);
    if (project === undefined) {
      throw new Error(`project ${this.key} not found`);
    }
    return project.key;
  }

  private async nodeId(stem: string): Promise<string> {
    const set = deriveSet(await this.store.loadWorkingSet());
    const node = findNodeInSet(set, stem);
    if (node === undefined) {
      throw new Error(`node ${stem} not found`);
    }
    return node.id;
  }

  private stem(seq: number): string {
    return renderId({ key: this.key, seq });
  }

  async initiative(input: {
    title: string;
    summary?: string;
    openEnded?: boolean;
  }): Promise<string> {
    const node = await createInitiative(this.store, {
      ...input,
      projectId: await this.projectId(),
    });
    return this.stem(node.seq);
  }

  async direction(content: string): Promise<void> {
    await updateProject(this.store, await this.projectId(), { next: content });
  }

  async phase(parentStem: string, input: { title: string; openEnded?: boolean }): Promise<string> {
    const node = await createPhase(this.store, {
      ...input,
      parentId: await this.nodeId(parentStem),
    });
    return this.stem(node.seq);
  }

  async task(
    parentStem: string,
    input: { title: string; size?: 'small' | 'medium' | 'large'; description?: string },
  ): Promise<string> {
    const node = await createTask(this.store, {
      ...input,
      parentId: await this.nodeId(parentStem),
    });
    return this.stem(node.seq);
  }

  /** Append a freeform annotation (the core `annotate` verb) — the timeline note
   * the console's expand-in-place treatment renders. */
  async note(stem: string, content: string): Promise<void> {
    await annotate(this.store, await this.nodeId(stem), content);
  }

  /**
   * Submit-for-review metadata (MMR-256): `submitTask` itself takes only an id
   * (ADR 0001/0007) — a summary/ref rides two separate surfaces instead. The
   * `summary` field is set directly; a matching annotation lands right after
   * so the task page's verdict block — which derives its summary from the
   * latest annotation authored at/after the submit transition — has one to
   * find. `externalRef` is the real `external_ref` field, read as-is. Call after
   * `drive(stem, 'under_review')`.
   */
  async submitWith(stem: string, input: { summary: string; externalRef: string }): Promise<void> {
    const id = await this.nodeId(stem);
    await updateNode(this.store, id, { externalRef: input.externalRef, summary: input.summary });
    await annotate(this.store, id, input.summary);
  }

  /** Drive a fresh todo task to `word`; `awaiting` wires a dependency on `prereq`. */
  async drive(stem: string, word: TaskStatusWord, prereq?: string): Promise<void> {
    const id = await this.nodeId(stem);
    switch (word) {
      case 'ready': {
        return; // a fresh todo, un-held task with no unmet deps is already ready
      }
      case 'queued': {
        await queueTask(this.store, id, { harness: 'codex', session: 'docs-run' });
        return;
      }
      case 'in_progress': {
        await startTask(this.store, id);
        return;
      }
      case 'under_review': {
        await startTask(this.store, id);
        await submitTask(this.store, id);
        return;
      }
      case 'staged': {
        await startTask(this.store, id);
        await submitTask(this.store, id);
        await stageTask(this.store, id);
        return;
      }
      case 'done': {
        await startTask(this.store, id);
        await completeTask(this.store, id);
        return;
      }
      case 'abandoned': {
        await abandonTask(this.store, id, 'superseded by the new architecture');
        return;
      }
      case 'blocked': {
        await blockTask(this.store, id, 'waiting on an external dependency');
        return;
      }
      case 'parked': {
        await parkTask(this.store, id, 'deferred to the next milestone');
        return;
      }
      case 'awaiting': {
        if (prereq === undefined) {
          throw new Error('an awaiting task needs a prerequisite');
        }
        await depend(this.store, id, [await this.nodeId(prereq)]);
        return;
      }
    }
  }

  async tag(stem: string, tags: string[]): Promise<void> {
    await tagEntities(
      this.store,
      [{ entityId: await this.nodeId(stem), entityType: 'node' }],
      tags,
    );
  }

  async attach(input: {
    title: string;
    content: string;
    link?: string;
    tags?: string[];
  }): Promise<void> {
    await attachArtifact(this.store, {
      content: input.content,
      linkNodeIds: input.link === undefined ? [] : [await this.nodeId(input.link)],
      projectId: await this.projectId(),
      tags: input.tags ?? [],
      title: input.title,
    });
  }
}

/**
 * The Aurora status zoo (project `AUR`) — every container rollup word the
 * interpret() cascade can produce, each backed by a single leaf in the matching
 * task state (`new` is the empty-container reading, with no leaf). Adding a
 * visual state is adding a row. The `awaiting` leaf is wired to depend on the
 * `in_progress` leaf (its unsettled prerequisite) after the phases exist.
 *
 * A representative subset also carries description/annotation/review content
 * (MMR-256) so the description clamp, the timeline's expand-in-place note, and
 * the verdict block's summary/ref line are all screenshotable: `description`
 * (one long multi-paragraph, several short), `notes` (1-2 short annotations, one
 * 3+ line note), and `review` (the lone `under_review` leaf's submit summary +
 * external ref).
 */
const AURORA_ZOO: readonly {
  word: StatusWord;
  phase: string;
  task?: {
    title: string;
    leaf: TaskStatusWord;
    description?: string;
    notes?: string[];
    review?: { summary: string; externalRef: string };
  };
}[] = [
  {
    phase: 'Onboarding Flow',
    task: {
      description:
        'Replace the static onboarding splash with a three-panel carousel that walks new users through account setup, notification permissions, and the home feed. Panels advance on swipe or a 4s auto-advance timer that pauses on touch.\n\nThe carousel needs to respect reduced-motion settings (drop the auto-advance and cross-fade instead of slide) and cold-start under 400ms on a mid-tier Android device, since it sits on the critical first-run path.\n\nAnalytics: fire a `carousel_panel_viewed` event per panel with the dwell time, plus `carousel_skipped` if the user taps past before the timer completes. Design signed off on the panel copy in Figma; still waiting on final illustration exports for panel three.',
      leaf: 'in_progress',
      notes: [
        'Confirmed with design: use the existing ease-out-quad curve for the slide transition, not a new easing token.',
        'Illustration exports for panel three are still pending from brand — blocking the final QA pass.',
      ],
      title: 'Wire up the welcome carousel',
    },
    word: 'in_progress',
  },
  {
    phase: 'Push Notifications',
    task: {
      description:
        'Log a delivery receipt back to the ingestion service when a silent push actually wakes the app, so delivered can be told apart from just-sent.',
      leaf: 'under_review',
      review: {
        externalRef: 'GH-482',
        summary:
          'Delivery receipts now round-trip through the ingestion service; added retry-with-backoff for the three transient failure codes we saw in staging. Tests green, ready for a look.',
      },
      title: 'Silent push delivery receipts',
    },
    word: 'under_review',
  },
  {
    phase: 'Release Staging',
    task: { leaf: 'staged', title: 'Land the reviewed export change' },
    word: 'staged',
  },
  {
    phase: 'Queued Run',
    task: { leaf: 'queued', title: 'Prepare the next offline batch' },
    word: 'queued',
  },
  {
    phase: 'Offline Mode',
    task: {
      description:
        'Persist the last-fetched home feed to local storage so cold app opens render instantly, then refresh in the background once connectivity is confirmed.',
      leaf: 'ready',
      notes: [
        'Talked through the caching approach with the platform team today:\n- IndexedDB for web, SQLite-backed cache for the native shell\n- 24h TTL before we treat the cached feed as stale and force a refetch\n- Falls back to the empty state (not a spinner) if both the cache and the network miss\nNo objections raised — moving ahead with this shape for the v1 cut.',
      ],
      title: 'Cache the home feed locally',
    },
    word: 'ready',
  },
  {
    phase: 'Deep Linking',
    task: { leaf: 'awaiting', title: 'Route universal links to screens' },
    word: 'awaiting',
  },
  {
    phase: 'Payments',
    task: {
      description:
        'Wire the App Store server-to-server notification webhook into the payments service so receipt validation happens without a client round-trip.',
      leaf: 'blocked',
      notes: [
        'External dependency confirmed blocking — the App Store Connect webhook config is owned by the platform-infra team; waiting on their sprint slot.',
      ],
      title: 'Integrate App Store receipts',
    },
    word: 'blocked',
  },
  {
    phase: 'Home Widgets',
    task: { leaf: 'parked', title: 'Home-screen glance widget' },
    word: 'parked',
  },
  {
    phase: 'Authentication',
    task: {
      description:
        'Add Face ID / Touch ID as an alternate to the PIN unlock screen, gated behind the existing biometric capability check.',
      leaf: 'done',
      title: 'Biometric unlock',
    },
    word: 'done',
  },
  {
    phase: 'Legacy Bridge',
    task: {
      leaf: 'abandoned',
      title: 'Port the old settings sheet',
    },
    word: 'abandoned',
  },
  { phase: 'Localization', word: 'new' }, // empty container → new
];

/** Aurora (`AUR`) — the rich board: the status zoo, the two open-ended homes,
 * the dependency chain, tags, artifacts, and the seed queue in every lane. */
async function buildAurora(store: Store): Promise<void> {
  await createProject(store, {
    description: 'Consumer mobile client — the flagship surface.',
    key: 'AUR',
    name: 'Aurora Mobile App',
    tags: ['release:v1'],
  });
  const board = new Board(store, 'AUR');
  await board.direction(
    'Finish onboarding and delivery-receipt review before widening the release. Offline work follows once the welcome flow is stable.',
  );

  const core = await board.initiative({
    summary: 'The everyday screens users touch first.',
    title: 'Core Experience',
  });

  // The status zoo: one phase per rollup word, each with its lone leaf. The
  // in_progress leaf (the carousel task) doubles as the dependency-chain
  // prerequisite and the tag/artifact anchor below.
  let awaitingLeaf: string | undefined;
  let carousel: string | undefined;
  let receipts: string | undefined;
  for (const row of AURORA_ZOO) {
    const phase = await board.phase(core, { title: row.phase });
    if (row.task === undefined) {
      continue; // `new` — a deliberately empty container
    }
    const task = await board.task(phase, {
      description: row.task.description,
      title: row.task.title,
    });
    if (row.task.leaf === 'awaiting') {
      awaitingLeaf = task; // wired after the loop, once its prerequisite exists
    } else {
      await board.drive(task, row.task.leaf);
    }
    for (const note of row.task.notes ?? []) {
      await board.note(task, note);
    }
    if (row.task.review !== undefined) {
      // Applied after `drive` has already carried the leaf to under_review, so
      // the submit-summary annotation lands after the submit transition.
      await board.submitWith(task, row.task.review);
    }
    if (row.task.leaf === 'in_progress') {
      carousel = task;
    }
    if (row.task.leaf === 'blocked') {
      receipts = task;
    }
  }

  // Dependency chain: the deep-linking task awaits the in-progress carousel task,
  // which becomes a blocking prerequisite (it now has an unsettled dependent).
  if (awaitingLeaf !== undefined && carousel !== undefined) {
    await board.drive(awaitingLeaf, 'awaiting', carousel);
  }

  // Two open-ended homes (MMR-204): an idle one (empty → reads `ready`, "open
  // for filing") and an active one (a live child → reads its rollup).
  await board.initiative({
    openEnded: true,
    summary: 'Standing home for finish-work — never auto-closes.',
    title: 'Polish',
  });
  const bugBash = await board.initiative({
    openEnded: true,
    summary: 'Rolling defect intake.',
    title: 'Bug Bash',
  });
  const coldStartCrash = await board.task(bugBash, {
    description:
      "Users on iOS 17 devices with low storage are hitting a crash during cold start when the asset cache directory can't be created; guard the mkdir call and fall back to in-memory caching.",
    title: 'Fix crash on cold start',
  });
  await board.drive(coldStartCrash, 'in_progress');
  await board.note(
    coldStartCrash,
    "Reproduced locally by filling the simulator's disk to <200MB free — matches the crash signature from Crashlytics.",
  );

  // Tags — a project tag (set at create) plus node tags.
  if (carousel !== undefined) {
    await board.tag(carousel, ['area:onboarding', 'release:v1']);
  }
  if (receipts !== undefined) {
    await board.tag(receipts, ['area:payments']);
  }

  // Artifacts — one attached to a task, one project-level (no links).
  await board.attach({
    content: '# Onboarding UX spec\n\nThe welcome carousel copy, timing, and analytics.\n',
    link: carousel,
    tags: ['spec'],
    title: 'Onboarding UX spec',
  });
  await board.attach({
    content: '# Q3 architecture overview\n\nModule boundaries and the sync strategy.\n',
    tags: ['architecture'],
    title: 'Q3 architecture overview',
  });
  await board.attach({
    content:
      '# Release readiness\n\nThe onboarding flow and receipt delivery are the remaining release gates.\n',
    tags: ['plan', 'release:v1'],
    title: 'Release readiness plan',
  });
  await board.attach({
    content:
      '# Session summary\n\nConfirmed the offline cache boundary and left image exports as the only external dependency.\n',
    tags: ['session_summary'],
    title: 'Session summary — onboarding and offline review',
  });

  await buildAuroraSeeds(store, board);
}

/** The Aurora seed queue — every lane, exercising file / park / promote / resolve /
 * reject. Spawned work lands under a normal "Groomed Work" phase. */
async function buildAuroraSeeds(store: Store, board: Board): Promise<void> {
  const requests = await board.initiative({ title: 'Requests' });
  const grooming = await board.phase(requests, { title: 'Groomed Work' });

  // untriaged (new)
  await fileSeed(store, {
    kind: 'feature',
    project: 'AUR',
    title: 'Dark mode across the whole app',
  });

  // parked (set aside on purpose — remembered, not untriaged)
  const offlineSeed = await fileSeed(store, {
    kind: 'idea',
    project: 'AUR',
    title: 'Offline mode for the whole app',
  });
  await parkSeed(store, offlineSeed.id, 'after the sync rewrite');

  // promoted (in flight — spawned work outstanding)
  const rotateBug = await fileSeed(store, {
    kind: 'bug',
    project: 'AUR',
    title: 'Crash when rotating during an upload',
  });
  await promoteSeed(store, rotateBug.id, {
    parent: grooming,
    title: 'Guard the upload session across rotation',
  });

  // ready (promoted + all spawned work settled → ready to resolve)
  const hapticSeed = await fileSeed(store, {
    kind: 'feature',
    project: 'AUR',
    title: 'Add haptic feedback to primary buttons',
  });
  const haptic = await promoteSeed(store, hapticSeed.id, {
    parent: grooming,
    title: 'Add haptics to the primary button component',
  });
  if (haptic.created !== undefined) {
    await board.drive(haptic.created, 'done');
  }

  // settled — one resolved, one rejected
  const drainSeed = await fileSeed(store, {
    kind: 'bug',
    project: 'AUR',
    title: 'Investigate overnight battery drain',
  });
  await transitionSeed(store, drainSeed.id, 'resolved', 'fixed by the background-fetch throttle');
  const rewriteSeed = await fileSeed(store, {
    kind: 'idea',
    project: 'AUR',
    title: 'Rewrite the client in another framework',
  });
  await transitionSeed(store, rewriteSeed.id, 'rejected', 'not worth the migration cost right now');
}

/** Beacon (`BCN`) — the going-cold board, built under a frozen past clock so its
 * in_progress and ready leaves read as stale. */
async function buildBeaconCold(store: Store): Promise<void> {
  await createProject(store, {
    description: 'Event ingestion and analytics platform.',
    key: 'BCN',
    name: 'Beacon Analytics',
  });
  const board = new Board(store, 'BCN');
  await board.direction(
    'Restore momentum on the schema backfill before starting the cold-store partitioning work.',
  );
  const ingestion = await board.initiative({ title: 'Ingestion Pipeline' });
  const stream = await board.phase(ingestion, { title: 'Stream Processing' });

  const backfill = await board.task(stream, {
    size: 'large',
    title: 'Backfill the event schema to v2',
  });
  await board.drive(backfill, 'in_progress'); // stale in_progress once the clock restores
  await board.task(stream, { title: 'Partition the cold store by tenant' }); // stale ready (untouched todo)
  await board.attach({
    content:
      '# Schema v2 migration plan\n\nBackfill in tenant batches, verify counts, then switch readers.\n',
    link: backfill,
    tags: ['plan'],
    title: 'Event schema v2 migration plan',
  });
}

/** Cirrus (`CIR`) — the needs-unsticking board: a merge-engine phase whose only
 * live leaf is blocked, and that leaf is orphaned (its siblings are terminal). */
async function buildCirrus(store: Store): Promise<void> {
  await createProject(store, {
    description: 'Cross-device sync engine.',
    key: 'CIR',
    name: 'Cirrus Sync',
  });
  const board = new Board(store, 'CIR');
  await board.direction(
    'Unblock wall-clock skew handling before accepting more merge-engine work.',
  );
  const conflict = await board.initiative({ title: 'Conflict Resolution' });
  const engine = await board.phase(conflict, { title: 'Merge Engine' });

  await board.drive(await board.task(engine, { title: 'Three-way merge of diffs' }), 'done');
  await board.drive(await board.task(engine, { title: 'Resolve tombstone races' }), 'abandoned');
  // The lone live sibling among terminals → orphaned (normal parent).
  const skew = await board.task(engine, { title: 'Handle wall-clock skew' });
  await board.drive(skew, 'blocked');
  await board.attach({
    content:
      '# Conflict model\n\nUse causal order where available and surface ambiguous wall-clock ties for review.\n',
    link: skew,
    tags: ['decision'],
    title: 'Conflict-resolution model',
  });
}

/** Delta (`DLT`) — the at-rest board, and the orphan-mute case: a parked leaf
 * whose sibling is done, but under an open-ended home, so it is NOT orphaned. */
async function buildDelta(store: Store): Promise<void> {
  await createProject(store, {
    description: 'Long-term archival records service.',
    key: 'DLT',
    name: 'Delta Records',
  });
  const board = new Board(store, 'DLT');
  await board.direction(
    'Keep the backlog quiet until the next records-import milestone is funded.',
  );
  const backlog = await board.initiative({
    openEnded: true,
    summary: 'Standing home — filed work outliving its siblings is normal here.',
    title: 'Backlog',
  });
  await board.drive(await board.task(backlog, { title: 'Archive the tape imports' }), 'done');
  await board.drive(await board.task(backlog, { title: 'Vendor CSV adapter' }), 'parked'); // orphan-muted
}

/** Ember (`EMB`) — a completed pilot retained as an archived portfolio card. */
async function buildEmberArchived(
  store: Store,
  beforeArchive: () => Promise<void> = async () => {},
): Promise<void> {
  await createProject(store, {
    description: 'Completed prototype for the retired notification gateway.',
    key: 'EMB',
    name: 'Ember Gateway',
  });
  const board = new Board(store, 'EMB');
  const pilot = await board.initiative({ title: 'Gateway Pilot' });
  const rollout = await board.phase(pilot, { title: 'Pilot Rollout' });
  await board.drive(
    await board.task(rollout, { title: 'Validate delivery at pilot scale' }),
    'done',
  );
  await board.attach({
    content:
      '# Pilot closeout\n\nThe pilot met its delivery target. The production path moved into Aurora.\n',
    tags: ['session_summary'],
    title: 'Ember pilot closeout',
  });
  await beforeArchive();
  await archiveProject(store, 'EMB', 'pilot completed and folded into Aurora');
}

// ── Project briefs (MMR-868, MMR-869) ────────────────────────────────────
//
// The daily brief's states on a project page and in the inbox: Aurora's unread
// four-piece brief after an earlier one it read (so it has a strip), one piece
// citing an Ember record that no longer resolves once Ember is archived;
// Cirrus's brief with no pieces, after an unread one with pieces that stays in
// the inbox, since a brief with no pieces displaces none; Delta's switch on
// with no brief yet; and Beacon's last brief kept, unread, after its switch
// went off. The inbox lists Aurora, Beacon, and Cirrus's earlier brief. Briefs
// are saved through the Engine, so the host's checks run on each one.

/** The model a fixture brief names as its writer. */
const BRIEF_MODEL = 'Claude Fable 5.2';

/** A record's id by its title in `project`: a node, a seed, or an artifact. */
async function recordId(store: Store, project: string, title: string): Promise<string> {
  const ws = await store.loadWorkingSet();
  const node = ws.nodes.find((n) => n.project_id === project && n.title === title);
  if (node !== undefined) {
    return renderId({ key: project, seq: node.seq });
  }
  const seed = (await listSeeds(store, { status: 'all' })).find(
    (view) => view.project === project && view.title === title,
  );
  if (seed !== undefined) {
    return seed.id;
  }
  const artifact = (await store.artifacts.listForProject(project)).find((a) => a.title === title);
  if (artifact !== undefined) {
    return renderArtifactRef({ key: project, seq: artifact.seq });
  }
  throw new Error(`no record titled "${title}" in ${project}`);
}

/** A piece citing the records titled `cites` in `project` (or `[key, title]` elsewhere). */
async function briefPiece(
  store: Store,
  project: string,
  piece: Omit<BriefPiece, 'related_records'> & { cites: (string | [string, string])[] },
): Promise<BriefPiece> {
  const { cites, ...fields } = piece;
  const related_records = await Promise.all(
    cites.map((cite) =>
      typeof cite === 'string' ? recordId(store, project, cite) : recordId(store, cite[0], cite[1]),
    ),
  );
  return { ...fields, related_records };
}

const HOUR_MS = 60 * 60 * 1000;

async function buildProjectBriefs(store: Store): Promise<void> {
  const engine = new LocalEngine(store);
  const save = (project: string, pieces: BriefPiece[], pageReadAt: Date) =>
    engine.saveBrief({
      brief: { pieces, project },
      model: BRIEF_MODEL,
      page_read_at: pageReadAt,
      project,
    });
  for (const key of ['AUR', 'BCN', 'CIR', 'DLT']) {
    await updateProject(store, key, { briefed: true });
  }
  const now = Date.now();

  // Aurora: yesterday's brief, saved under yesterday's clock and read, then
  // this morning's, unread.
  setSystemTime(new Date(now - 24 * HOUR_MS));
  const earlier = await save(
    'AUR',
    [
      await briefPiece(store, 'AUR', {
        action_prompt: null,
        action_statement: null,
        brief:
          'The receipts integration is parked behind the release, and the release waits on the cold-start crash. Clearing the crash moves both.',
        cites: ['Fix crash on cold start', 'Integrate App Store receipts'],
        theme: 'momentum',
        title: 'The cold-start crash is what the release waits on.',
      }),
    ],
    new Date(now - 24 * HOUR_MS - 5 * 60 * 1000),
  );
  setSystemTime();
  await engine.markBriefRead({ id: earlier.id });
  await save(
    'AUR',
    [
      await briefPiece(store, 'AUR', {
        action_prompt:
          'Fix the crash on cold start in Aurora. Read the release readiness plan first: it names this crash as the one blocker. Reproduce it on a mid-tier Android device, fix it, and say what the receipts work needs next.',
        action_statement: 'Fix the cold-start crash',
        brief:
          'The crash on cold start is still in progress, and the release readiness plan names it as the one blocker. The receipts integration waits behind the same release, so every day the crash stays open holds both.',
        cites: [
          'Fix crash on cold start',
          'Release readiness plan',
          'Integrate App Store receipts',
          'Session summary — onboarding and offline review',
          'Bug Bash',
          'Land the reviewed export change',
        ],
        theme: 'urgent',
        title: 'The cold-start crash blocks the release, and the receipts work waits behind it.',
      }),
      await briefPiece(store, 'AUR', {
        action_prompt: null,
        action_statement: null,
        brief:
          'The welcome carousel has its motion settled, and only the third panel’s illustration is missing. The onboarding spec is signed off, and the gateway pilot that proved the delivery path is closed, so the final pass can start when the illustration arrives.',
        cites: [
          'Wire up the welcome carousel',
          'Onboarding UX spec',
          'Core Experience',
          ['EMB', 'Validate delivery at pilot scale'],
        ],
        theme: 'momentum',
        title: 'Onboarding is one illustration away from its final pass.',
      }),
      await briefPiece(store, 'AUR', {
        action_prompt:
          'Plan the offline groundwork for Aurora: the offline mode seed and the local feed cache both need a store on the device. Propose one store that serves both, and say which of the two to build first.',
        action_statement: 'Plan the offline groundwork',
        brief:
          'Offline mode and the local feed cache both need a store on the device, and the cache is already planned. Handling the parked offline request as part of that work avoids building the store twice.',
        cites: [
          'Offline mode for the whole app',
          'Cache the home feed locally',
          'Prepare the next offline batch',
        ],
        theme: 'seed_pattern',
        title: 'Two pieces of waiting work ask for the same offline groundwork.',
      }),
      await briefPiece(store, 'AUR', {
        action_prompt:
          'Update the Q3 architecture overview in Aurora so it describes the settings port as it stands, not the old sheet.',
        action_statement: 'Update the architecture overview',
        brief:
          'The architecture overview was written before the settings port began, and it still shows the old sheet as the way in. Anyone reading it for the port gets the wrong picture.',
        cites: ['Q3 architecture overview', 'Port the old settings sheet'],
        theme: 'outdated',
        title: 'The architecture overview still describes the old settings sheet.',
      }),
    ],
    new Date(now),
  );

  // Beacon: a brief kept after its switch went off, saved three minutes after
  // its board read, so the inbox lists it after Aurora's.
  setSystemTime(new Date(now - HOUR_MS + 3 * 60 * 1000));
  await save(
    'BCN',
    [
      await briefPiece(store, 'BCN', {
        action_prompt: null,
        action_statement: null,
        brief:
          'The schema backfill started three weeks ago and nothing has moved since. The tenant partitioning waits on it, and the migration plan assumes both land together.',
        cites: [
          'Backfill the event schema to v2',
          'Partition the cold store by tenant',
          'Event schema v2 migration plan',
        ],
        theme: 'forgotten',
        title: 'The schema backfill has sat untouched for three weeks.',
      }),
      await briefPiece(store, 'BCN', {
        action_prompt:
          'Decide whether the tenant partitioning in Beacon still needs the v2 backfill first, or can start on its own.',
        action_statement: 'Decide the partitioning order',
        brief:
          'The migration plan orders the partitioning after the backfill. With the backfill stalled, partitioning on its own may be the faster way to unblock the cold store.',
        cites: ['Partition the cold store by tenant', 'Event schema v2 migration plan'],
        theme: 'next_direction',
        title: 'The partitioning may not need to wait for the backfill.',
      }),
    ],
    new Date(now - HOUR_MS),
  );
  setSystemTime();
  await updateProject(store, 'BCN', { briefed: false });

  // Cirrus: yesterday's brief, saved under yesterday's clock and left unread,
  // then this morning's, where nothing stood out.
  setSystemTime(new Date(now - 24 * HOUR_MS));
  await save(
    'CIR',
    [
      await briefPiece(store, 'CIR', {
        action_prompt:
          'Read the blocked skew task and its conflict model, then propose the smallest change that lets merge work continue while the clock question stays open.',
        action_statement: 'Plan a way around the skew block',
        brief:
          'Handling wall-clock skew is the one live task in the merge engine, and it is blocked. Its siblings are finished or abandoned, so the phase cannot close until it moves.',
        cites: ['Handle wall-clock skew', 'Conflict-resolution model'],
        theme: 'urgent',
        title: 'The merge engine waits on one blocked task',
      }),
      await briefPiece(store, 'CIR', {
        action_prompt: null,
        action_statement: null,
        brief:
          'The three-way merge shipped while the tombstone work was abandoned, so deletes still rely on the older path.',
        cites: ['Three-way merge of diffs', 'Resolve tombstone races'],
        theme: 'outdated',
        title: 'Deletes still take the path the merge replaced',
      }),
      await briefPiece(store, 'CIR', {
        action_prompt: null,
        action_statement: null,
        brief:
          'The direction asks for skew handling before more merge work, and the board agrees: nothing else is queued.',
        cites: ['Handle wall-clock skew'],
        theme: 'next_direction',
        title: 'The direction and the board point the same way',
      }),
    ],
    new Date(now - 24 * HOUR_MS - 5 * 60 * 1000),
  );
  setSystemTime();
  await save('CIR', [], new Date(now - HOUR_MS));
}

export type FixtureSummary = {
  storePath: string;
  projects: string[];
  archived: number;
  /** Every node's Status word (leaf + container rollup) → count across the store. */
  statusWords: Partial<Record<StatusWord, number>>;
  /** Seed lane → seed count. */
  seedLanes: Partial<Record<SeedLane, number>>;
  /** Leaf tasks whose Status word reads stale (going cold). */
  stale: number;
  /** Attached artifacts across the store. */
  artifacts: number;
};

/**
 * Guard the target. Replacement is allowed ONLY for a store holding nothing but
 * {@link FIXTURE_PROJECTS} — a previous fixture, or one a crashed run left half
 * built. An absent path proceeds. Anything else refuses: a symlink (even a
 * dangling one, whose destination the open would create), a directory, a file
 * that is not a SQLite store, and in particular a REAL store with its own
 * projects. The check opens the file read-only, so a refused store's data is
 * never migrated or written.
 */
function prepareTarget(target: string): void {
  const entry = lstatSync(target, { throwIfNoEntry: false });
  if (entry === undefined) {
    return;
  }
  const foreign = foreignContents(target, entry);
  if (foreign.length > 0) {
    throw new Error(
      `${target} is not a generated docs fixture (holds ${foreign.join(', ')}) — refusing to replace it. ` +
        'Point the generator at an absent path or a previously generated fixture.',
    );
  }
  for (const file of [target, `${target}-wal`, `${target}-shm`]) {
    rmSync(file, { force: true });
  }
}

/** What at `target` the fixture does not own: everything when it is not a
 * plain file, else the store's non-fixture projects. */
function foreignContents(target: string, entry: Stats): string[] {
  if (entry.isSymbolicLink()) {
    return ['(a symlink)'];
  }
  if (entry.isDirectory()) {
    return ['(a directory)'];
  }
  return foreignProjects(target);
}

/** The projects in the store at `file` that the fixture does not own; a file
 * that is not a readable store reports itself as foreign. */
function foreignProjects(file: string): string[] {
  let database: Database | undefined;
  try {
    database = new Database(file, { readonly: true });
    const keys = database.query<{ key: string }, []>('select key from project').all();
    return keys.map((row) => row.key).filter((key) => !FIXTURE_PROJECTS.includes(key));
  } catch {
    return ['(not a SQLite store)'];
  } finally {
    database?.close();
  }
}

/**
 * Freeze the process clock `days` in the past and PROVE the freeze took effect
 * — `setSystemTime` is a `bun:test` API exercised here under plain `bun run`,
 * so if a future Bun makes it a no-op outside the test runner, the going-cold
 * cohort would silently ship fresh and defeat the fixture's purpose. Fail loud
 * instead.
 */
function freezeClockDaysAgo(days: number): void {
  const realNow = Date.now();
  const offsetMs = days * 24 * 60 * 60 * 1000;
  setSystemTime(new Date(realNow - offsetMs));
  const observed = realNow - Date.now();
  // The frozen clock should read ~offsetMs behind the captured real time; allow
  // a generous minute of slack for the calls themselves.
  if (Math.abs(observed - offsetMs) > 60_000) {
    setSystemTime();
    throw new Error(
      'setSystemTime did not take effect under `bun run` — the backdated (going-cold) ' +
        'cohort cannot be generated. Check the Bun version.',
    );
  }
}

/**
 * Generate the docs fixture store at `target` (created fresh; a previous
 * fixture is replaced). Returns a coverage summary read back through the
 * derivation surface. Exported so the integration test drives the same entry
 * point the CLI does.
 */
export async function generateDocsFixture(target: string): Promise<FixtureSummary> {
  const absTarget = isAbsolute(target) ? target : resolve(target);
  prepareTarget(absTarget);
  mkdirSync(dirname(absTarget), { recursive: true });

  const built = await buildSqliteStore(absTarget);
  try {
    const { store } = built;

    // Epoch 1: the going-cold cohort, under a frozen (and verified) past clock.
    freezeClockDaysAgo(COLD_EPOCH_DAYS);
    await buildBeaconCold(store);
    setSystemTime(); // restore the real clock for every fresh cohort

    // Epoch 2: the fresh boards.
    await buildAurora(store);
    await buildCirrus(store);
    await buildDelta(store);
    // The project briefs cite an Ember record while Ember is active, so one
    // cited record no longer resolves once Ember is archived (MMR-868).
    await buildEmberArchived(store, () => buildProjectBriefs(store));

    return await summarize(store, absTarget);
  } finally {
    setSystemTime(); // belt-and-suspenders: never leave the process clock frozen
    await built.close();
  }
}

/** Read the whole store back and compute the coverage summary via derivation. */
async function summarize(store: Store, storePath: string): Promise<FixtureSummary> {
  const ws = await store.loadWorkingSet();
  const set = deriveSet(ws);

  const statusWords: Partial<Record<StatusWord, number>> = {};
  let stale = 0;
  for (const node of ws.nodes) {
    const word = nodeStatusWord(set, node);
    statusWords[word] = (statusWords[word] ?? 0) + 1;
    if (node.type === 'task' && isStale(set, node)) {
      stale += 1;
    }
  }

  const seedViews = await listSeeds(store, { status: 'all' });
  const seedLanes: Partial<Record<SeedLane, number>> = {};
  for (const view of seedViews) {
    const lane = seedLane(view);
    seedLanes[lane] = (seedLanes[lane] ?? 0) + 1;
  }

  let artifacts = 0;
  for (const project of ws.projects) {
    artifacts += (await store.artifacts.listForProject(project.key)).length;
  }

  return {
    archived: set.archivedProjects.size,
    artifacts,
    projects: ws.projects.map((p) => p.key).toSorted(),
    seedLanes,
    stale,
    statusWords,
    storePath,
  };
}

// ── CLI entry ────────────────────────────────────────────────────────────────

/** A `key=count` line, sorted by key — one summary row's value. */
function kvLine(rec: Partial<Record<string, number>>): string {
  return Object.entries(rec)
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${String(v)}`)
    .join('  ');
}

/** Render the summary as an aligned, human-readable block. */
function formatSummary(s: FixtureSummary): string {
  return [
    `store:        ${s.storePath}`,
    `projects:     ${s.projects.join(', ')}`,
    `archived:     ${String(s.archived)}`,
    `status words: ${kvLine(s.statusWords)}`,
    `seed lanes:   ${kvLine(s.seedLanes)}`,
    `stale tasks:  ${String(s.stale)}`,
    `artifacts:    ${String(s.artifacts)}`,
  ].join('\n');
}

async function main(): Promise<number> {
  const arg = Bun.argv[2];
  const target = arg !== undefined && arg.trim() !== '' ? arg : DEFAULT_TARGET;
  const summary = await generateDocsFixture(target);
  console.log('docs fixture generated:\n');
  console.log(formatSummary(summary));
  if (summary.stale === 0) {
    console.error(
      '\n✗ no stale tasks manifested — the backdated (going-cold) cohort did not land; ' +
        'the fixture is incomplete.',
    );
    return 1;
  }
  console.log('\nserve it with the development host:');
  console.log(`  MIMIR_DATA_DIR=${dirname(summary.storePath)} bun run dev:ui`);
  return 0;
}

// Run only as a script, never on import (the integration test imports the fn).
if (import.meta.main) {
  process.exitCode = await main();
}
