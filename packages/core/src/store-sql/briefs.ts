import type { BriefView } from '@mimir/contract';
import type { Kysely } from 'kysely';

import { assertBoardActive } from '../archive-lock';
import { briefSwitchOff } from '../daily-brief/store';
import type { BriefStore } from '../daily-brief/store';
import { notFound, validation } from '../errors';
import { canonicalStringOrder } from '../export';
import { isCanonicalInstant, now } from '../time';
import { insertBatched } from './batch';
import { countBriefChanges } from './brief-changes';
import { loadCitedRecords } from './brief-records';
import type { StoreDialect } from './dialect';
import { markBriefEntryRead } from './inbox';
import { loadBriefDueProjects } from './project-activity';
import type { BriefTable, DB, Executor } from './schema';

/**
 * The SQL store's `BriefStore`. A brief is one row keyed by
 * its `KEY-bN` id; its pieces are written once, and `read_at` is the only
 * column that changes afterwards. Saving writes the project's `last_brief_seq`
 * and nothing else on the project row, so a brief never moves the project's
 * `updated_at` or last activity.
 */

/** A row as the contract serializes it, its keys in the view's order. */
function toView(row: BriefTable, dialect: StoreDialect): BriefView {
  return {
    id: row.id,
    model: row.model,
    page_read_at: row.page_read_at,
    // Keys in the contract's order, so jsonb's own key order never shows in an export.
    pieces: dialect.codecs.json.decode(row.pieces).map((piece) => ({
      action_prompt: piece.action_prompt,
      action_statement: piece.action_statement,
      brief: piece.brief,
      related_records: piece.related_records,
      theme: piece.theme,
      title: piece.title,
    })),
    project_key: row.project_key,
    read_at: row.read_at,
    saved_at: row.saved_at,
    seq: row.seq,
  };
}

function toRow(view: BriefView, dialect: StoreDialect): BriefTable {
  return { ...view, pieces: dialect.codecs.json.encode(view.pieces) };
}

async function loadRow(ex: Executor, id: string): Promise<BriefTable | undefined> {
  return ex.selectFrom('brief').selectAll().where('id', '=', id).executeTakeFirst();
}

export function createSqlBriefStore(db: Kysely<DB>, dialect: StoreDialect): BriefStore {
  return {
    changes: (project, window) => countBriefChanges(db, dialect, project, window),
    cited: (ids) => loadCitedRecords(db, dialect, ids),
    due: () => loadBriefDueProjects(db, dialect),
    inbox: () =>
      dialect.snapshot(db, async (tx) => {
        // The newest brief with pieces is the project's inbox candidate: an
        // empty brief, saved read, never displaces an unread one.
        const rows = await tx
          .selectFrom('brief')
          .innerJoin('project', 'project.key', 'brief.project_key')
          .selectAll('brief')
          .where('project.archived_at', 'is', null)
          .where('brief.read_at', 'is', null)
          .where((eb) => eb(dialect.jsonArrayLength(eb.ref('brief.pieces')), '>', 0))
          .where((eb) =>
            eb.not(
              eb.exists(
                eb
                  .selectFrom('brief as newer')
                  .select('newer.id')
                  .whereRef('newer.project_key', '=', 'brief.project_key')
                  .whereRef('newer.seq', '>', 'brief.seq')
                  .where((inner) =>
                    inner(dialect.jsonArrayLength(inner.ref('newer.pieces')), '>', 0),
                  ),
              ),
            ),
          )
          .execute();
        // Ordered in JS: SQL text order follows the server's collation (see canonicalSetOrder).
        return rows
          .toSorted(
            (a, b) =>
              canonicalStringOrder(b.saved_at, a.saved_at) || canonicalStringOrder(a.id, b.id),
          )
          .map((row) => toView(row, dialect));
      }),
    latest: async (project, belowSeq) => {
      let query = db.selectFrom('brief').selectAll().where('project_key', '=', project);
      if (belowSeq !== undefined) {
        query = query.where('seq', '<', belowSeq);
      }
      const row = await query.orderBy('seq', 'desc').limit(1).executeTakeFirst();
      return row === undefined ? null : toView(row, dialect);
    },
    load: async (id) => {
      const row = await loadRow(db, id);
      return row === undefined ? null : toView(row, dialect);
    },
    markRead: (id, at) =>
      dialect.write(db, async (tx) => {
        const row = await loadRow(tx, id);
        if (row === undefined) {
          throw notFound(`${id} doesn't exist`);
        }
        assertBoardActive(
          await tx
            .selectFrom('project')
            .select('archived_at')
            .where('key', '=', row.project_key)
            .executeTakeFirst(),
          row.project_key,
        );
        // The entry follows the brief in this transaction; a brief read before its entry
        // opened (or by an earlier build) still has the entry marked.
        if (row.read_at !== null) {
          await markBriefEntryRead(tx, id, row.read_at);
          return toView(row, dialect);
        }
        const readAt = at ?? now();
        await markBriefEntryRead(tx, id, readAt);
        await tx
          .updateTable('brief')
          .set({ read_at: readAt })
          .where('id', '=', id)
          .where('read_at', 'is', null)
          .execute();
        return toView({ ...row, read_at: readAt }, dialect);
      }),
    save: (input) =>
      dialect.write(db, async (tx) => {
        const project = await tx
          .selectFrom('project')
          .select(['archived_at', 'briefed', 'last_brief_seq'])
          .where('key', '=', input.project)
          .executeTakeFirst();
        assertBoardActive(project, input.project);
        if (!dialect.codecs.bool.decode(project.briefed)) {
          throw briefSwitchOff(input.project);
        }
        const savedAt = input.savedAt ?? now();
        if (!isCanonicalInstant(input.pageReadAt) || input.pageReadAt > savedAt) {
          throw validation(
            `a brief's page time ${input.pageReadAt} is not an instant at or before its save ${savedAt}`,
            'the page time is when the packed page was read, never after the save',
          );
        }
        const seq = project.last_brief_seq + 1;
        if (seq > 2147483647) {
          throw validation('brief ids exhausted');
        }
        const view: BriefView = {
          id: `${input.project}-b${String(seq)}`,
          model: input.model,
          page_read_at: input.pageReadAt,
          pieces: [...input.pieces],
          project_key: input.project,
          // A brief with no pieces is never unread.
          read_at: input.pieces.length === 0 ? savedAt : null,
          saved_at: savedAt,
          seq,
        };
        // Only the counter moves: a brief is not project activity.
        await tx
          .updateTable('project')
          .set({ last_brief_seq: seq })
          .where('key', '=', input.project)
          .execute();
        await tx.insertInto('brief').values(toRow(view, dialect)).execute();
        return view;
      }),
  };
}

/** Briefs in project-key then sequence order, as the transfer document carries them. */
export async function exportBriefs(ex: Executor, dialect: StoreDialect): Promise<BriefView[]> {
  const rows = await ex
    .selectFrom('brief')
    .selectAll()
    .orderBy('project_key')
    .orderBy('seq')
    .execute();
  return rows.map((row) => toView(row, dialect));
}

/** Write imported briefs, one statement per chunk (MMR-380's batching rule). */
export async function insertExportedBriefs(
  ex: Executor,
  dialect: StoreDialect,
  briefs: readonly BriefView[],
): Promise<void> {
  await insertBatched(
    briefs.map((brief) => toRow(brief, dialect)),
    dialect.maxParameters,
    (chunk) => ex.insertInto('brief').values(chunk).execute(),
  );
}
