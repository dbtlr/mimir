import type { AnnotationView, ExecutionHandles, HistoryEntry } from '@mimir/contract';
import { sql } from 'kysely';

import type {
  BodySections,
  BodySectionStore,
  NextFacet,
  ShownHistoryEntry,
} from '../body-sections/store';
import { inLists } from './batch';
import { shownInstant } from './dialect';
import type { StoreDialect } from './dialect';
import { storedProse } from './prose';
import type { Executor, Stored } from './schema';

/**
 * The SQL store's body-section slice. The output contract's prose and log
 * sections — `## Task Description`, `## Next`, `## Annotations`, `## History` —
 * are columns and rows here, so this module is the projection back onto the
 * seam's facet shapes.
 *
 * `readSectionsMany` is a BATCH by construction: one query per requested facet
 * over the whole stem list, never one round trip per stem — a per-stem loop
 * would be N queries where one `WHERE id IN (...)` does.
 */

/** The prose columns a node and a project share. */
type OwnerRow = {
  description: string | null;
  next_present: Stored<boolean>;
  next_text: string | null;
};

/** The `## Next` facet from its two columns — presence is its own stored fact. */
function nextFacet(row: OwnerRow, dialect: StoreDialect): NextFacet {
  return {
    present: dialect.codecs.bool.decode(row.next_present),
    text: storedProse(row.next_text),
  };
}

/** Which of the requested stems name a node, and which a project. */
type Owners = {
  nodes: Map<string, OwnerRow>;
  projects: Map<string, OwnerRow>;
};

async function resolveOwners(
  ex: Executor,
  dialect: StoreDialect,
  stems: readonly string[],
): Promise<Owners> {
  const owners: Owners = { nodes: new Map(), projects: new Map() };
  for (const chunk of inLists(stems, dialect.maxParameters)) {
    const nodeRows = await ex
      .selectFrom('node')
      .select(['id', 'description', 'next_present', 'next_text'])
      .where('id', 'in', chunk)
      .execute();
    const projectRows = await ex
      .selectFrom('project')
      .select(['key', 'description', 'next_present', 'next_text'])
      .where('key', 'in', chunk)
      .execute();
    for (const row of nodeRows) {
      owners.nodes.set(row.id, row);
    }
    for (const row of projectRows) {
      owners.projects.set(row.key, row);
    }
  }
  return owners;
}

/** The `## Annotations` rows of many nodes, keyed by stem, in append order. */
async function annotationsByStem(
  ex: Executor,
  dialect: StoreDialect,
  stems: readonly string[],
): Promise<Map<string, AnnotationView[]>> {
  const out = new Map<string, AnnotationView[]>();
  // A stem's rows all land in its one chunk, so the per-stem order holds.
  for (const chunk of inLists(stems, dialect.maxParameters)) {
    await annotationsInto(out, ex, chunk);
  }
  return out;
}

async function annotationsInto(
  out: Map<string, AnnotationView[]>,
  ex: Executor,
  stems: string[],
): Promise<void> {
  const rows = await ex
    .selectFrom('annotation')
    .select(['node_id', 'content', 'created_at'])
    .where('node_id', 'in', stems)
    // Insert order, NOT timestamp order (MMR-380). A node's `## Annotations`
    // order is the stored fact, the same reasoning `canonicalTransitionOrder`
    // spells out: an imported node whose notes are not timestamp-monotonic
    // (hand-edited, backfilled, clock-skewed) would otherwise re-export in a
    // different order than it was imported in, and then refuse its own resume.
    .orderBy('id')
    .execute();
  for (const row of rows) {
    const view: AnnotationView = { content: row.content, createdAt: row.created_at };
    out.set(row.node_id, [...(out.get(row.node_id) ?? []), view]);
  }
}

/**
 * The transitions that clear a task's run handles and record what they cleared
 * (ADR 0026 Decision 3): `done` (a delivery `land` completes through the same
 * path), `abandon`, and a release to `todo` (`unqueue`, a delivery's release
 * of a worked member) on the lifecycle; `park` and `block` on the hold. Every
 * other row that carries handles records ones it set: a claim (`start`,
 * `queue`) and an `update`'s assignment row.
 */
const CLEARING_LIFECYCLES = ['done', 'abandoned', 'todo'];
const CLEARING_HOLDS = ['parked', 'blocked'];

/**
 * Each node's last run (MMR-945): the handles on its latest transition that
 * cleared any ({@link CLEARING_LIFECYCLES}, {@link CLEARING_HOLDS}), one query
 * per `IN`-list chunk. The inner select takes each node's highest such id off
 * `idx_transition_node`, so the cost grows with the named nodes' own
 * histories, and only those rows come back. A row that set handles never
 * counts: a claim echoes what the task carried once claimed, which a later
 * `update` may have cleared, and an `update` after `done` is not the run. A
 * node no row cleared handles for is absent.
 */
async function lastRunByStem(
  ex: Executor,
  dialect: StoreDialect,
  stems: readonly string[],
): Promise<Map<string, ExecutionHandles>> {
  const out = new Map<string, ExecutionHandles>();
  // Each stem binds twice: in the outer filter and in the inner select.
  for (const chunk of inLists(stems, dialect.maxParameters, 2)) {
    const rows = await ex
      .selectFrom('transition_log')
      .select(['node_id', 'handles'])
      .where('node_id', 'in', chunk)
      .where('id', 'in', (eb) =>
        eb
          .selectFrom('transition_log')
          .select((inner) => inner.fn.max('id').as('id'))
          .where('node_id', 'in', chunk)
          .where('handles', 'is not', null)
          .where((inner) =>
            inner.or([
              inner.and([
                inner('kind', '=', 'lifecycle'),
                inner('to_value', 'in', CLEARING_LIFECYCLES),
              ]),
              inner.and([inner('kind', '=', 'hold'), inner('to_value', 'in', CLEARING_HOLDS)]),
            ]),
          )
          .groupBy('node_id'),
      )
      .execute();
    for (const row of rows) {
      if (row.node_id !== null && row.handles !== null) {
        out.set(row.node_id, dialect.codecs.json.decode(row.handles));
      }
    }
  }
  return out;
}

/** A stored time's instant key as the instant it shows, null when it held no instant. */
function shownAt(key: string | null | undefined): string | null {
  return key === null || key === undefined ? null : shownInstant(key);
}

/**
 * The `## History` rows of many nodes and projects, keyed by stem, in log order.
 * `shown` reads each row's time through `StoreDialect.instant` (MMR-841), so an
 * imported time shows as the millisecond UTC instant it names, or null when it
 * is no instant; otherwise a time is the text the log holds.
 */
async function historyByStem<At extends string | null>(
  ex: Executor,
  dialect: StoreDialect,
  stems: readonly string[],
  shown: boolean,
  timeOf: (row: { at: string; at_key?: string | null }) => At,
): Promise<Map<string, (Omit<HistoryEntry, 'at'> & { at: At })[]>> {
  const out = new Map<string, (Omit<HistoryEntry, 'at'> & { at: At })[]>();
  // Two parameters per stem: it is matched against both owner columns.
  for (const chunk of inLists(stems, dialect.maxParameters, 2)) {
    await historyInto(out, ex, dialect, chunk, shown, timeOf);
  }
  return out;
}

async function historyInto<At extends string | null>(
  out: Map<string, (Omit<HistoryEntry, 'at'> & { at: At })[]>,
  ex: Executor,
  dialect: StoreDialect,
  stems: string[],
  shown: boolean,
  timeOf: (row: { at: string; at_key?: string | null }) => At,
): Promise<void> {
  const rows = await ex
    .selectFrom('transition_log')
    .selectAll()
    .$if(shown, (qb) => qb.select(dialect.instant(sql.ref('at')).as('at_key')))
    .where((eb) => eb.or([eb('node_id', 'in', stems), eb('project_key', 'in', stems)]))
    .orderBy('id')
    .execute();
  for (const row of rows) {
    const stem = row.node_id ?? row.project_key;
    if (stem === null) {
      continue;
    }
    const entry: Omit<HistoryEntry, 'at'> & { at: At } = {
      at: timeOf(row),
      from: row.from_value,
      kind: row.kind,
      reason: row.reason,
      to: row.to_value,
    };
    // The resume-handle echo (ADR 0026 Decision 3) rides only the boundary rows
    // that moved handles, so a non-boundary row carries no key at all.
    if (row.handles !== null) {
      entry.handles = dialect.codecs.json.decode(row.handles);
    }
    out.set(stem, [...(out.get(stem) ?? []), entry]);
  }
}

export function createSqlBodySectionStore(ex: Executor, dialect: StoreDialect): BodySectionStore {
  const readSectionsMany: BodySectionStore['readSectionsMany'] = async (stems, want) => {
    const out = new Map<string, BodySections>();
    const unique = [...new Set(stems)];
    if (unique.length === 0) {
      return out;
    }
    const owners = await resolveOwners(ex, dialect, unique);
    const present = unique.filter((stem) => owners.nodes.has(stem) || owners.projects.has(stem));
    const annotations =
      want.annotations === true
        ? await annotationsByStem(
            ex,
            dialect,
            present.filter((stem) => owners.nodes.has(stem)),
          )
        : new Map<string, AnnotationView[]>();
    const shownHistory =
      want.shownHistory === true
        ? await historyByStem(ex, dialect, present, true, (row) => shownAt(row.at_key))
        : new Map<string, ShownHistoryEntry[]>();
    const history =
      want.history === true
        ? await historyByStem(ex, dialect, present, false, (row) => row.at)
        : new Map<string, HistoryEntry[]>();
    const lastRuns =
      want.lastRun === true
        ? await lastRunByStem(
            ex,
            dialect,
            present.filter((stem) => owners.nodes.has(stem)),
          )
        : new Map<string, ExecutionHandles>();
    for (const stem of present) {
      const row = owners.nodes.get(stem) ?? owners.projects.get(stem);
      if (row === undefined) {
        continue;
      }
      const sections: BodySections = {};
      if (want.description === true) {
        sections.description = storedProse(row.description);
      }
      if (want.next === true) {
        sections.next = nextFacet(row, dialect);
      }
      if (want.annotations === true) {
        sections.annotations = annotations.get(stem) ?? [];
      }
      if (want.history === true) {
        sections.history = history.get(stem) ?? [];
      }
      if (want.shownHistory === true) {
        sections.shownHistory = shownHistory.get(stem) ?? [];
      }
      if (want.lastRun === true) {
        sections.lastRun = lastRuns.get(stem) ?? null;
      }
      out.set(stem, sections);
    }
    return out;
  };

  const readSections: BodySectionStore['readSections'] = async (stem, want) =>
    (await readSectionsMany([stem], want)).get(stem) ?? {};

  return {
    readAnnotations: async (stem) =>
      (await readSections(stem, { annotations: true })).annotations ?? [],
    readDescription: async (stem) =>
      (await readSections(stem, { description: true })).description ?? null,
    readHistory: async (stem) => (await readSections(stem, { history: true })).history ?? [],
    readNext: async (stem) =>
      (await readSections(stem, { next: true })).next ?? { present: false, text: null },
    readSections,
    readSectionsMany,
  };
}
