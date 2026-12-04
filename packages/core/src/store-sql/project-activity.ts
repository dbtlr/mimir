import type { SelectQueryBuilder } from 'kysely';

import type { StoreDialect } from './dialect';
import type { DB, Executor } from './schema';

/** One activity source: each project's newest stamp in one table. */
type ActivitySource = SelectQueryBuilder<DB, never, { project_key: string; at: string }>;

/**
 * The newest stamp per project in each table of the work tree a reader sees:
 * nodes, the transition log (node-owned and project-owned), annotations,
 * seeds, artifacts, and scratchpads. Seed history is not a source of its own:
 * every history row is written with the same instant as the `seed.updated_at`
 * stamp beside it. Annotations and node-owned transitions reach their project
 * through `node`.
 *
 * `keys` narrows each branch in its own `WHERE`, so the `project_key` indexes
 * apply and a single-project read does not scan the whole store.
 */
function workTreeSources(ex: Executor, keys: readonly string[] | undefined): ActivitySource[] {
  const scoped = keys !== undefined;
  const scope = keys ?? [];
  return [
    ex
      .selectFrom('node')
      .select(['project_key', (eb) => eb.fn.max<string>('updated_at').as('at')])
      .$if(scoped, (qb) => qb.where('project_key', 'in', scope))
      .groupBy('project_key'),
    ex
      .selectFrom('transition_log')
      .innerJoin('node', 'node.id', 'transition_log.node_id')
      .select([
        'node.project_key as project_key',
        (eb) => eb.fn.max<string>('transition_log.at').as('at'),
      ])
      .$if(scoped, (qb) => qb.where('node.project_key', 'in', scope))
      .groupBy('node.project_key'),
    ex
      .selectFrom('transition_log')
      .select(['project_key', (eb) => eb.fn.max<string>('at').as('at')])
      .where('project_key', 'is not', null)
      .$if(scoped, (qb) => qb.where('project_key', 'in', scope))
      .groupBy('project_key')
      .$narrowType<{ project_key: string }>(),
    ex
      .selectFrom('annotation')
      .innerJoin('node', 'node.id', 'annotation.node_id')
      .select([
        'node.project_key as project_key',
        (eb) => eb.fn.max<string>('annotation.created_at').as('at'),
      ])
      .$if(scoped, (qb) => qb.where('node.project_key', 'in', scope))
      .groupBy('node.project_key'),
    ex
      .selectFrom('seed')
      .select(['project_key', (eb) => eb.fn.max<string>('updated_at').as('at')])
      .$if(scoped, (qb) => qb.where('project_key', 'in', scope))
      .groupBy('project_key'),
    ex
      .selectFrom('artifact')
      .select(['project_key', (eb) => eb.fn.max<string>('updated_at').as('at')])
      .$if(scoped, (qb) => qb.where('project_key', 'in', scope))
      .groupBy('project_key'),
    ex
      .selectFrom('scratchpad')
      .select(['project_key', (eb) => eb.fn.max<string>('updated_at').as('at')])
      .$if(scoped, (qb) => qb.where('project_key', 'in', scope))
      .groupBy('project_key'),
  ] as ActivitySource[];
}

/**
 * The newest stamp per project in the decision and delivery tables. A decision
 * write restamps `decision.updated_at`. A delivery write restamps
 * `delivery.updated_at`, except for its history rows and follow-up links,
 * which carry their own instants and reach their project through `delivery`.
 */
function decisionAndDeliverySources(ex: Executor): ActivitySource[] {
  return [
    ex
      .selectFrom('decision')
      .select(['project_key', (eb) => eb.fn.max<string>('updated_at').as('at')])
      .groupBy('project_key'),
    ex
      .selectFrom('delivery')
      .select(['project_key', (eb) => eb.fn.max<string>('updated_at').as('at')])
      .groupBy('project_key'),
    ex
      .selectFrom('delivery_history')
      .innerJoin('delivery', 'delivery.id', 'delivery_history.delivery_id')
      .select([
        'delivery.project_key as project_key',
        (eb) => eb.fn.max<string>('delivery_history.at').as('at'),
      ])
      .groupBy('delivery.project_key'),
    ex
      .selectFrom('delivery_follow_up')
      .innerJoin('delivery', 'delivery.id', 'delivery_follow_up.delivery_id')
      .select([
        'delivery.project_key as project_key',
        (eb) => eb.fn.max<string>('delivery_follow_up.linked_at').as('at'),
      ])
      .groupBy('delivery.project_key'),
    ex
      .selectFrom('delivery_follow_up')
      .innerJoin('delivery', 'delivery.id', 'delivery_follow_up.delivery_id')
      .select([
        'delivery.project_key as project_key',
        (eb) => eb.fn.max<string>('delivery_follow_up.unlinked_at').as('at'),
      ])
      .where('delivery_follow_up.unlinked_at', 'is not', null)
      .groupBy('delivery.project_key'),
  ] as ActivitySource[];
}

/** The sources folded into one `UNION ALL`. */
function unionOf([first, ...rest]: readonly [ActivitySource, ...ActivitySource[]]) {
  return rest.reduce<ActivitySource>((union, source) => union.unionAll(source), first);
}

/**
 * Each project's most recent activity (MMR-494): the newest stamp across the
 * project row and its work tree (see {@link workTreeSources}).
 *
 * One `UNION ALL` of per-source `MAX ... GROUP BY project` subselects, folded
 * by an outer `MAX ... GROUP BY`, so the cost is a fixed handful of scans however
 * many projects exist — never a query per project. Stamps are canonical
 * ISO-8601 UTC strings (ADR 0029), so `MAX` over the text is the chronological
 * newest on both backends. The project row is one of the sources, so every
 * project appears and none reads null.
 *
 * `projectKeys` narrows the read to those projects. An empty list reads as no
 * projects without a query.
 */
export async function loadProjectActivity(
  ex: Executor,
  projectKeys?: readonly string[],
): Promise<Map<string, string>> {
  const keys = projectKeys === undefined ? undefined : [...new Set(projectKeys)];
  if (keys !== undefined && keys.length === 0) {
    return new Map();
  }
  const projectRow = ex
    .selectFrom('project')
    .select(['key as project_key', 'updated_at as at'])
    .$if(keys !== undefined, (qb) => qb.where('key', 'in', keys ?? [])) as ActivitySource;
  const rows = await ex
    .selectFrom(unionOf([projectRow, ...workTreeSources(ex, keys)]).as('source'))
    .select(['project_key', (eb) => eb.fn.max<string>('at').as('last_activity_at')])
    .groupBy('project_key')
    .execute();
  return new Map(rows.map((row) => [row.project_key, row.last_activity_at]));
}

/**
 * The projects a scheduled brief is due for (ADR 0048, MMR-871), in key order:
 * the switch on, not archived, and either no brief yet or board activity at
 * or after the latest brief's page time (a write in the same millisecond may
 * have missed the page, so it counts: at worst one redundant run). Board activity is what the brief reads:
 * the work tree, decisions, and deliveries. The project row is not a source,
 * so a settings write, the brief switch, and the brief's own save (which moves
 * only the project's brief counter) never make a project due.
 *
 * One query: the latest brief is the highest sequence, and the activity is
 * the same folded `UNION ALL` as {@link loadProjectActivity}'s, joined per
 * project and compared as canonical instant text.
 */
export async function loadBriefDueProjects(ex: Executor, dialect: StoreDialect): Promise<string[]> {
  const [first, ...rest] = [...workTreeSources(ex, undefined), ...decisionAndDeliverySources(ex)];
  if (first === undefined) {
    return [];
  }
  const activity = ex
    .selectFrom(unionOf([first, ...rest]).as('source'))
    .select(['project_key', (eb) => eb.fn.max<string>('at').as('last_at')])
    .groupBy('project_key');
  const rows = await ex
    .selectFrom('project')
    .leftJoin('brief', (join) =>
      join.onRef('brief.project_key', '=', 'project.key').on((eb) =>
        eb(
          'brief.seq',
          '=',
          eb
            .selectFrom('brief as newest')
            .select((inner) => inner.fn.max<number>('newest.seq').as('seq'))
            .whereRef('newest.project_key', '=', 'project.key'),
        ),
      ),
    )
    .leftJoin(activity.as('activity'), 'activity.project_key', 'project.key')
    .select('project.key')
    .where('project.archived_at', 'is', null)
    .where('project.briefed', '=', dialect.codecs.bool.encode(true))
    .where((eb) =>
      eb.or([
        eb('brief.id', 'is', null),
        eb('activity.last_at', '>=', eb.ref('brief.page_read_at')),
      ]),
    )
    .execute();
  return rows.map((row) => row.key).toSorted();
}
