/* oxlint-disable promise/prefer-await-to-then -- Kysely CASE uses then(). */
import type { Expression, Kysely } from 'kysely';
import { sql } from 'kysely';

import { SESSION_SUMMARY_TAG } from '../intent/sessions';
import { PACKED_PAGE_EXCERPTS as excerpts, PACKED_PAGE_ROW_LIMIT } from '../packed-page/store';
import type { PackedPageList, PackedPageQueries, PackedPageStore } from '../packed-page/store';
import { inLists } from './batch';
import type { StoreDialect } from './dialect';
import { loadProjectActivity } from './project-activity';
import type { DB, Executor } from './schema';
import { latestTransitions } from './transitions';
import { loadWorkingSet } from './working-set';

const SESSION_FALLBACK = 6;
const DECISION_OPTIONS = 8;

/** The characters `trim` strips from a session's summary on both databases. */
const BLANK_CHARACTERS = ' \t\n\r\u000B\u000C';

/** The text's first `limit` code points and one more, so the renderer can tell a cut text from a whole one. */
const excerpt = <T extends string | null>(text: Expression<T>, limit: number) =>
  sql<T>`substr(${text}, 1, ${limit + 1})`;

const totalRows = sql<number | string>`count(*) over ()`.as('total');

/** The window count travels alongside each selected row on both backends. */
function counted<T extends { total: number | string }>(
  rows: readonly T[],
): PackedPageList<Omit<T, 'total'>> {
  return {
    rows: rows.map(({ total: _total, ...row }) => row),
    total: Number(rows[0]?.total ?? 0),
  };
}

function sessions(
  db: Executor,
  dialect: StoreDialect,
  project: string,
): PackedPageQueries['sessions'] {
  return async ({ from, until }) => {
    // History imports can carry zone offsets and fractional precision.
    const fromKey = dialect.instant(sql<string>`cast(${from} as text)`);
    const untilKey = dialect.instant(sql<string>`cast(${until} as text)`);
    const ranked = db
      .selectFrom('artifact')
      .select(['id', 'created_at', 'seq'])
      .select((eb) =>
        eb.fn
          .agg<number>('row_number')
          .over((ob) => ob.orderBy('created_at', 'desc').orderBy('seq', 'desc'))
          .as('position'),
      )
      .where('project_key', '=', project)
      .where((eb) => dialect.instant(eb.ref('created_at')), '<', untilKey)
      .where((eb) =>
        eb.exists(
          eb
            .selectFrom('tag')
            .select('entity_id')
            .whereRef('entity_id', '=', 'artifact.id')
            .where('entity_type', '=', 'artifact')
            .where('tag', '=', SESSION_SUMMARY_TAG),
        ),
      );

    const rows = await db
      .selectFrom(ranked.as('ranked'))
      .innerJoin('artifact', 'artifact.id', 'ranked.id')
      .where((eb) =>
        eb.or([
          eb(dialect.instant(eb.ref('ranked.created_at')), '>=', fromKey),
          eb('position', '<=', SESSION_FALLBACK),
        ]),
      )
      .select(['artifact.id', 'artifact.created_at', totalRows])
      .select((eb) => {
        // Spaces, tabs, and line breaks: a summary of only these is no summary.
        const summary = sql<
          string | null
        >`nullif(trim(${eb.ref('summary')}, ${BLANK_CHARACTERS}), '')`;
        const content = eb.ref('content');
        return [
          // The summary when there is one, otherwise the start of the body.
          eb
            .case()
            .when(summary, 'is', null)
            .then(excerpt(content, excerpts.sessionBody))
            .end()
            .as('body'),
          excerpt(summary, excerpts.sessionSummary).as('summary'),
          excerpt(eb.ref('title'), excerpts.label).as('title'),
        ];
      })
      .orderBy('ranked.created_at', 'desc')
      .orderBy('ranked.seq', 'desc')
      .limit(PACKED_PAGE_ROW_LIMIT)
      .execute();
    return counted(rows);
  };
}

function seeds(db: Executor, project: string): PackedPageQueries['seeds'] {
  return async (lane) => {
    const rows = await db
      .selectFrom('seed')
      .leftJoin('project as source', (join) =>
        join.onRef('source.key', '=', 'seed.requester').on('source.archived_at', 'is', null),
      )
      .where('seed.project_key', '=', project)
      .where('seed.lifecycle', '=', lane)
      .select(['seed.id', 'seed.kind', 'seed.created_at', 'source.key as requester', totalRows])
      .select((eb) => {
        const text =
          lane === 'new'
            ? excerpt(eb.ref('seed.description'), excerpts.seed)
            : eb
                .selectFrom('seed_history')
                .select((history) => excerpt(history.ref('reason'), excerpts.reason).as('reason'))
                .whereRef('seed_id', '=', 'seed.id')
                .where('kind', '=', 'lifecycle')
                .where('to_value', '=', 'parked')
                .orderBy('id', 'desc')
                .limit(1);
        return [text.as('text'), excerpt(eb.ref('seed.title'), excerpts.label).as('title')];
      })
      .orderBy('seed.created_at')
      .orderBy('seed.seq')
      .limit(PACKED_PAGE_ROW_LIMIT)
      .execute();
    return counted(rows);
  };
}

function decisions(db: Executor, project: string): PackedPageQueries['decisions'] {
  return async () => {
    const indexes = Array.from({ length: DECISION_OPTIONS + 1 }, (_, index) => index);
    const rows = await db
      .selectFrom('decision')
      .where('project_key', '=', project)
      .where('lifecycle', '=', 'provisional')
      .select(['id', 'class', 'created_at', 'delivery', 'recommended', totalRows])
      .select((eb) => [
        excerpt(eb.ref('question'), excerpts.decisionQuestion).as('question'),
        excerpt(eb.ref('why'), excerpts.reason).as('why'),
        eb
          .case()
          .when('recommended', '>', DECISION_OPTIONS)
          .then(
            excerpt(
              sql<string | null>`${eb.ref('options')} ->> (${eb.ref('recommended')} - 1)`,
              excerpts.decisionOption,
            ),
          )
          .end()
          .as('recommendedExcerpt'),
        // Both engines accept a zero-based integer operand to ->> on this JSON column.
        ...indexes.map((index) =>
          excerpt(
            sql<string | null>`${eb.ref('options')} ->> cast(${index} as integer)`,
            excerpts.decisionOption,
          ).as(`option_${index}`),
        ),
      ])
      .orderBy('seq')
      .limit(PACKED_PAGE_ROW_LIMIT)
      .execute();
    return counted(
      rows.map((row) => ({
        class: row.class,
        created_at: row.created_at,
        delivery: row.delivery,
        id: row.id,
        moreOptions: row[`option_${DECISION_OPTIONS}`] != null,
        options: indexes.slice(0, DECISION_OPTIONS).flatMap((index) => {
          const option = row[`option_${index}`];
          return option == null ? [] : [option];
        }),
        question: row.question,
        recommended: row.recommended,
        recommendedExcerpt: row.recommendedExcerpt,
        total: row.total,
        why: row.why,
      })),
    );
  };
}

function deliveries(db: Executor, project: string): PackedPageQueries['deliveries'] {
  return async () =>
    counted(
      await db
        .selectFrom('delivery')
        .where('project_key', '=', project)
        .where('lifecycle', 'not in', ['landed', 'abandoned'])
        .select(['id', 'lifecycle', 'hold', 'phase', 'updated_at', totalRows])
        .select((eb) => [
          excerpt(eb.ref('branch'), excerpts.label).as('branch'),
          excerpt(eb.ref('title'), excerpts.label).as('title'),
        ])
        .orderBy('seq')
        .limit(PACKED_PAGE_ROW_LIMIT)
        .execute(),
    );
}

/** Excerpts for precisely the node ids the derivation has selected. */
function nodeText(
  db: Executor,
  project: string,
  dialect: StoreDialect,
): Pick<PackedPageQueries, 'containers' | 'readyDescriptions'> {
  return {
    containers: async (ids) => {
      const prose = new Map<string, { description: string | null; direction: string | null }>();
      for (const chunk of inLists(ids, dialect.maxParameters)) {
        const rows = await db
          .selectFrom('node')
          .where('project_key', '=', project)
          .where('id', 'in', chunk)
          .select((eb) => {
            const next = sql<string | null>`nullif(trim(${eb.ref('next_text')}), '')`;
            return [
              'id',
              eb
                .case()
                .when(next, 'is', null)
                .then(excerpt(eb.ref('description'), excerpts.description))
                .end()
                .as('description'),
              excerpt(next, excerpts.containerDirection).as('direction'),
            ];
          })
          .orderBy('seq')
          .limit(chunk.length)
          .execute();
        for (const { id, ...text } of rows) {
          prose.set(id, text);
        }
      }
      return prose;
    },
    readyDescriptions: async (ids) => {
      const descriptions = new Map<string, string | null>();
      for (const chunk of inLists(ids, dialect.maxParameters)) {
        const rows = await db
          .selectFrom('node')
          .where('project_key', '=', project)
          .where('id', 'in', chunk)
          .select([
            'id',
            (eb) => excerpt(eb.ref('description'), excerpts.description).as('description'),
          ])
          .orderBy('seq')
          .limit(chunk.length)
          .execute();
        for (const row of rows) {
          descriptions.set(row.id, row.description);
        }
      }
      return descriptions;
    },
  };
}

function queriesFor(db: Executor, dialect: StoreDialect, project: string): PackedPageQueries {
  return {
    ...nodeText(db, project, dialect),
    activity: async () => (await loadProjectActivity(db, [project])).get(project),
    decisions: decisions(db, project),
    deliveries: deliveries(db, project),
    latestTransitions: (kind, ids) => latestTransitions(db, dialect, kind, ids),
    projectDirection: async () =>
      (
        await db
          .selectFrom('project')
          .where('key', '=', project)
          .select((eb) =>
            excerpt(
              sql<string | null>`nullif(trim(${eb.ref('next_text')}), '')`,
              excerpts.projectDirection,
            ).as('direction'),
          )
          .limit(1)
          .executeTakeFirst()
      )?.direction ?? null,
    seeds: seeds(db, project),
    sessions: sessions(db, dialect, project),
  };
}

export function createSqlPackedPageStore(db: Kysely<DB>, dialect: StoreDialect): PackedPageStore {
  return {
    read: (project, use) =>
      dialect.snapshot(db, async (tx) =>
        use(await loadWorkingSet(tx, dialect), queriesFor(tx, dialect, project)),
      ),
  };
}
