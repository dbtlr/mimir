// Kysely's CASE builder names its branch `.then`; nothing here is a promise chain.
/* oxlint-disable promise/prefer-await-to-then */
import { GUIDANCE_RULE_KIND_VALUES } from '@mimir/contract';
import type {
  Caller,
  EngineInput,
  GuidanceChangeRow,
  GuidanceChangeView,
  GuidanceDraftView,
  GuidanceHistory,
  GuidanceLineageRule,
  GuidanceRulesView,
  GuidanceRuleState,
  GuidanceRuleView,
  GuidanceSettledVersion,
  GuidanceTextStatus,
  GuidanceVersionView,
} from '@mimir/contract';
import { sql } from 'kysely';
import type { Kysely, Selectable, SqlBool, Transaction } from 'kysely';

import { deriveSet } from '../derive';
import { invariant, MimirError } from '../errors';
import { canonicalSetOrder } from '../export';
import type {
  ExportedGuidanceChange,
  ExportedGuidanceRelation,
  ExportedGuidanceRule,
  StoreExport,
} from '../export';
import { describeFollowUps } from '../follow-ups';
import type { ChangeLogRow } from '../guidance/changed-since';
import { inJoinOrder } from '../guidance/join-order';
import {
  orderedFollowUps,
  orderedLinks,
  orderedRelations,
  orderedSources,
} from '../guidance/links';
import { missing } from '../guidance/refusals';
import { stateOfChange } from '../guidance/state';
import type {
  ChangeReadOptions,
  FoundRules,
  GuidanceStore,
  GuidanceWriter,
  RuleLinks,
  RuleReadOptions,
  RuleSearch,
  StoredDraft,
} from '../guidance/store';
import { parseIdentity, renderChangeRef, renderRuleRef } from '../ids';
import { lockActiveBoard } from './archive-lock';
import { inLists, insertBatched } from './batch';
import type { StoreDialect } from './dialect';
import { checkedFollowUps, followUpColumns } from './follow-up-links';
import {
  checkRecordsOf,
  createCheckWriter,
  exportGuidanceChecks,
  insertExportedChecks,
  listAwaiting,
  readChecks,
  rulesOfChanges,
  standingOf,
} from './guidance-checks';
import { nextSeq } from './next-seq';
import type { DB, Executor, GuidanceDraftTable } from './schema';
import { toRowId } from './schema';
import { titleHolds } from './search';
import { createTaskCheckWriter, readTaskGuidance } from './task-checks';
import { loadWorkingSet } from './working-set';

type DraftRow = Selectable<GuidanceDraftTable>;

/** How many times a write that lost a unique key is run again before its error stands. */
const MAX_LOST_CLAIMS = 3;

/**
 * Run one write again when it loses a unique key to a write that committed
 * beside it. Each key here is one a write checks before it claims: the one held
 * draft of a rule, a tag, a link. A sequential caller therefore never meets the
 * constraint, and a racing one meets it only because the winner was not yet
 * visible. Run again, the loser reads the winner's row and gets the refusal, or
 * the no-op, that it would have had a moment later.
 */
export async function replayingLostClaims<T>(
  dialect: StoreDialect,
  run: () => Promise<T>,
): Promise<T> {
  for (let lost = 0; ; lost += 1) {
    try {
      return await run();
    } catch (error) {
      if (lost >= MAX_LOST_CLAIMS || !dialect.isUniqueViolation(error)) {
        throw error;
      }
    }
  }
}

const stateOf = (rule: { retired_at: string | null; version: unknown }): GuidanceRuleState => {
  if (rule.retired_at !== null) {
    return 'retired';
  }
  return rule.version === null ? 'proposed' : 'in_force';
};

function draftView({ id: _id, change_id: _change, rule_id, ...row }: DraftRow): GuidanceDraftView {
  return { ...row, rule: rule_id };
}

const versionsOf = (ex: Executor, rule: string) =>
  ex
    .selectFrom('guidance_version')
    .select([
      'version',
      'title',
      'wording',
      'applies_to',
      'why',
      'replaces',
      'change_id',
      'settled_at',
    ])
    .where('rule_id', '=', rule);

const currentVersion = (ex: Executor, rule: string): Promise<GuidanceVersionView | undefined> =>
  versionsOf(ex, rule).orderBy('version', 'desc').limit(1).executeTakeFirst();

const historyRows = (ex: Executor) =>
  ex
    .selectFrom('guidance_history')
    .select([
      'kind',
      'change_id',
      'rule_id',
      'from_value',
      'to_value',
      'reason',
      'session',
      'caller',
      'at',
    ])
    .orderBy('id');

async function historyOf(
  ex: Executor,
  by: 'change_id' | 'rule_id',
  id: string,
): Promise<GuidanceHistory[]> {
  return historyRows(ex).where(by, '=', id).execute();
}

async function linksOf(ex: Executor, rule: string): Promise<RuleLinks> {
  const tags = await ex
    .selectFrom('guidance_tag')
    .select('tag')
    .where('rule_id', '=', rule)
    .execute();
  const relations = await ex
    .selectFrom('guidance_relation')
    .selectAll()
    .where((eb) => eb.or([eb('rule_id', '=', rule), eb('related_id', '=', rule)]))
    .execute();
  const sources = await ex
    .selectFrom('guidance_source')
    .select(['task', 'artifact'])
    .where('rule_id', '=', rule)
    .execute();
  return orderedLinks({
    related: relations.map((row) => (row.rule_id === rule ? row.related_id : row.rule_id)),
    sources: sources.flatMap(({ artifact, task }) => task ?? artifact ?? []),
    tags: tags.map((row) => row.tag),
  });
}

/** Every settled version of a rule, newest first, each with why it was settled. */
const settledVersions = (ex: Executor, rule: string): Promise<GuidanceSettledVersion[]> =>
  ex
    .selectFrom('guidance_version as version')
    .innerJoin('guidance_change as change', 'change.id', 'version.change_id')
    .select([
      'version.version',
      'version.title',
      'version.wording',
      'version.applies_to',
      'version.why',
      'version.replaces',
      'version.change_id',
      'version.settled_at',
      'change.reason',
    ])
    .where('version.rule_id', '=', rule)
    .orderBy('version.version', 'desc')
    .execute();

/** The approved change that retired a rule, or null when the rows hold none. */
async function retirementOf(ex: Executor, rule: string) {
  const row = await ex
    .selectFrom('guidance_draft as draft')
    .innerJoin('guidance_change as change', 'change.id', 'draft.change_id')
    .select(['change.id as change', 'change.reason'])
    .where('draft.rule_id', '=', rule)
    .where('draft.action', '=', 'retire')
    .where('draft.state', '=', 'closed')
    .where('change.lifecycle', '=', 'approved')
    .executeTakeFirst();
  return row ?? null;
}

/**
 * The rules that `rule` took over from, and the ones those took over from: each
 * Replaces link of each version, a level at a time, so the nearest come first.
 * A rule reached twice is listed once, and only rules of the project are followed.
 */
async function lineageOf(
  ex: Executor,
  rule: { id: string; project_key: string },
  versions: GuidanceSettledVersion[],
): Promise<GuidanceLineageRule[]> {
  const reached = new Set([rule.id]);
  const lineage: GuidanceLineageRule[] = [];
  let level = [{ id: rule.id, versions }];
  while (level.length > 0) {
    const next: GuidanceLineageRule[] = [];
    for (const taker of level) {
      for (const { replaces } of taker.versions) {
        if (replaces === null || reached.has(replaces)) {
          continue;
        }
        reached.add(replaces);
        const replaced = await ex
          .selectFrom('guidance_rule')
          .select('retired_at')
          .where('id', '=', replaces)
          .where('project_key', '=', rule.project_key)
          .executeTakeFirst();
        const settled = replaced === undefined ? [] : await settledVersions(ex, replaces);
        const [current] = settled;
        if (replaced === undefined || current === undefined) {
          continue;
        }
        next.push({
          id: replaces,
          replaced_by: taker.id,
          retired_by: replaced.retired_at === null ? null : await retirementOf(ex, replaces),
          state: stateOf({ retired_at: replaced.retired_at, version: current.version }),
          title: current.title,
          versions: settled,
        });
      }
    }
    lineage.push(...next);
    level = next;
  }
  return lineage;
}

/** What a read of a rule's history adds to the rule. */
async function ruleHistory(
  ex: Executor,
  rule: { id: string; project_key: string; retired_at: string | null },
) {
  const versions = await settledVersions(ex, rule.id);
  return {
    history: await historyOf(ex, 'rule_id', rule.id),
    lineage: await lineageOf(ex, rule, versions),
    retired_by: rule.retired_at === null ? null : await retirementOf(ex, rule.id),
    versions,
  };
}

async function readRule(
  ex: Executor,
  id: string,
  options: RuleReadOptions = {},
): Promise<GuidanceRuleView | undefined> {
  const row = await ex
    .selectFrom('guidance_rule')
    .innerJoin('project', 'project.key', 'guidance_rule.project_key')
    .selectAll('guidance_rule')
    .select('project.guidance_number')
    .where('guidance_rule.id', '=', id)
    .where('project.archived_at', 'is', null)
    .executeTakeFirst();
  if (row === undefined) {
    return undefined;
  }
  const current = await currentVersion(ex, id);
  const state = stateOf({ ...row, version: current?.version ?? null });
  const asked =
    options.version === undefined
      ? undefined
      : await versionsOf(ex, id).where('version', '=', options.version).executeTakeFirst();
  const inForce = state === 'in_force' ? current : undefined;
  const held = await ex
    .selectFrom('guidance_draft')
    .selectAll()
    .where('rule_id', '=', id)
    .where('state', '=', 'held')
    .executeTakeFirst();
  return {
    ...row,
    ...(await linksOf(ex, id)),
    current_version: current?.version ?? null,
    held_by: held?.change_id ?? null,
    state,
    version: (options.version === undefined ? inForce : asked) ?? null,
    ...(options.draft === true ? { draft: held === undefined ? null : draftView(held) } : {}),
    ...(options.history === true ? await ruleHistory(ex, row) : {}),
  };
}

/** The rows an edit of a change writes: its drafts, its rules, and its own words. */
const editsOf = (ex: Executor, change: string) =>
  ex
    .selectFrom('guidance_history')
    .where('change_id', '=', change)
    .where('kind', 'in', ['member', 'draft', 'field']);

/** The distinct sessions that edited a change, first edit first. */
async function sessionsOf(ex: Executor, change: string): Promise<string[]> {
  const rows = await editsOf(ex, change)
    .select('session')
    .where('session', 'is not', null)
    .groupBy('session')
    .orderBy((eb) => eb.fn.min('id'))
    .execute();
  return rows.flatMap(({ session }) => session ?? []);
}

/** The ids of a change's links, those in an archived project included. */
const linkedIds = (links: readonly { seed: string | null; task: string | null }[]): string[] =>
  orderedFollowUps(links.flatMap(({ seed, task }) => task ?? seed ?? []));

/** The work a change calls for, as a read lists it. Only a seed can be in another, archived project. */
async function followUpsOf(
  ex: Executor,
  dialect: StoreDialect,
  change: string,
): Promise<GuidanceChangeView['follow_ups']> {
  const links = await ex
    .selectFrom('guidance_follow_up as link')
    .leftJoin('seed', 'seed.id', 'link.seed')
    .leftJoin('project', 'project.key', 'seed.project_key')
    .select(['link.task', 'link.seed', 'seed.title', 'seed.lifecycle'])
    .where('link.change_id', '=', change)
    .where('project.archived_at', 'is', null)
    .execute();
  const seeds = new Map(
    links.flatMap(({ lifecycle, seed, title }) =>
      seed === null || lifecycle === null || title === null ? [] : [[seed, { lifecycle, title }]],
    ),
  );
  return describeFollowUps(
    linkedIds(links).map((id) => ({ id, seed: seeds.get(id) ?? null })),
    async () => deriveSet(await loadWorkingSet(ex, dialect)),
  );
}

const isRemoved = (draft: DraftRow): boolean => draft.state === 'removed';

async function readChange(
  ex: Executor,
  dialect: StoreDialect,
  id: string,
  { history }: ChangeReadOptions = {},
): Promise<GuidanceChangeView | undefined> {
  const row = await ex
    .selectFrom('guidance_change')
    .innerJoin('project', 'project.key', 'guidance_change.project_key')
    .selectAll('guidance_change')
    .where('guidance_change.id', '=', id)
    .where('project.archived_at', 'is', null)
    .executeTakeFirst();
  if (row === undefined) {
    return undefined;
  }
  // An open change's other drafts are held and a closed one's are closed, so
  // whatever was not removed is what the change holds or closed with.
  const drafts = await ex
    .selectFrom('guidance_draft')
    .selectAll()
    .where('change_id', '=', id)
    .orderBy('id')
    .execute();
  return {
    ...row,
    ...(await readChecks(ex, dialect, row, { snapshots: history === true })),
    drafts: drafts.filter((draft) => !isRemoved(draft)).map(draftView),
    follow_ups: await followUpsOf(ex, dialect, id),
    sessions: await sessionsOf(ex, id),
    ...(history === true
      ? {
          history: await historyOf(ex, 'change_id', id),
          removed_drafts: drafts.filter(isRemoved).map(draftView),
        }
      : {}),
  };
}

/** A kind's place in a list of rules: its place in the vocabulary. */
const kindOrder = (column: string) =>
  sql<number>`case ${sql.ref(column)} ${sql.join(
    GUIDANCE_RULE_KIND_VALUES.map(
      (kind, place) => sql`when ${sql.lit(kind)} then ${sql.lit(place)}`,
    ),
    sql` `,
  )} end`;

const guidanceNumberOf = async (ex: Executor, project: string): Promise<number> => {
  const row = await ex
    .selectFrom('project')
    .select('guidance_number')
    .where('key', '=', project)
    .executeTakeFirstOrThrow();
  return row.guidance_number;
};

async function listRules(
  ex: Executor,
  dialect: StoreDialect,
  { kind, project, related, replaces, state = 'in_force', tag }: EngineInput<'guidanceRules'>,
): Promise<GuidanceRulesView> {
  let query = ex
    .selectFrom('guidance_rule as rule')
    .leftJoin('guidance_version as version', (on) =>
      on.onRef('version.rule_id', '=', 'rule.id').on('version.version', '=', (eb) =>
        eb
          .selectFrom('guidance_version as each')
          .select((max) => max.fn.max('each.version').as('version'))
          .whereRef('each.rule_id', '=', 'rule.id'),
      ),
    )
    .leftJoin('guidance_draft as draft', (on) =>
      on.on('draft.id', '=', (eb) =>
        eb
          .selectFrom('guidance_draft as each')
          .select((max) => max.fn.max('each.id').as('id'))
          .whereRef('each.rule_id', '=', 'rule.id'),
      ),
    )
    .select([
      'rule.id',
      'rule.kind',
      'rule.retired_at',
      'version.version',
      'version.settled_at',
      'draft.change_id',
      'draft.state as draft_state',
    ])
    .select((eb) => [
      eb.fn.coalesce('version.title', 'draft.title').as('title'),
      eb.fn.coalesce('version.applies_to', 'draft.applies_to').as('applies_to'),
    ])
    .where('rule.project_key', '=', project);
  if (state === 'retired') {
    query = query.where('rule.retired_at', 'is not', null);
  } else if (state !== 'all') {
    query = query
      .where('rule.retired_at', 'is', null)
      .where('version.version', state === 'proposed' ? 'is' : 'is not', null);
  }
  if (kind !== undefined) {
    query = query.where('rule.kind', '=', kind);
  }
  if (tag !== undefined) {
    query = query.where((eb) =>
      eb.exists(
        eb
          .selectFrom('guidance_tag')
          .select('guidance_tag.tag')
          .whereRef('guidance_tag.rule_id', '=', 'rule.id')
          .where('guidance_tag.tag', '=', tag),
      ),
    );
  }
  if (replaces !== undefined) {
    query = query.where('version.replaces', '=', replaces);
  }
  if (related !== undefined) {
    query = query.where((eb) =>
      eb.exists(
        eb
          .selectFrom('guidance_relation as relation')
          .select('relation.rule_id')
          .where((pair) =>
            pair.or([
              pair.and([
                pair('relation.rule_id', '=', related),
                pair('relation.related_id', '=', pair.ref('rule.id')),
              ]),
              pair.and([
                pair('relation.related_id', '=', related),
                pair('relation.rule_id', '=', pair.ref('rule.id')),
              ]),
            ]),
          ),
      ),
    );
  }
  const rows = await query.orderBy(kindOrder('rule.kind')).orderBy('rule.seq').execute();
  const tags = new Map<string, string[]>();
  for (const chunk of inLists(
    rows.map((row) => row.id),
    dialect.maxParameters,
  )) {
    for (const row of await ex
      .selectFrom('guidance_tag')
      .selectAll()
      .where('rule_id', 'in', chunk)
      .execute()) {
      tags.set(row.rule_id, [...(tags.get(row.rule_id) ?? []), row.tag]);
    }
  }
  const listed = rows.map((row) => {
    const { applies_to, change_id, draft_state, id, settled_at, title, version } = row;
    if (title === null || applies_to === null) {
      throw invariant(
        `${id} has no version and no draft with text, so it cannot be listed`,
        'restore the rule from a backup',
      );
    }
    return {
      applies_to,
      current_version: version,
      held_by: draft_state === 'held' ? change_id : null,
      id,
      kind: row.kind,
      settled_at,
      state: stateOf(row),
      tags: orderedLinks({ related: [], sources: [], tags: tags.get(id) ?? [] }).tags,
      title,
    };
  });
  return { guidance_number: await guidanceNumberOf(ex, project), rules: listed };
}

/** Each rule of the project that has a version, with the number of its current one. */
const latestVersions = (ex: Executor, project: string) =>
  ex
    .selectFrom('guidance_version as each')
    .innerJoin('guidance_rule as owner', 'owner.id', 'each.rule_id')
    .where('owner.project_key', '=', project)
    .groupBy('each.rule_id')
    .select((eb) => ['each.rule_id', eb.fn.max('each.version').as('current_version')])
    .as('latest');

/** The settled versions of a project's rules, in the columns every searched text has. */
const versionTexts = (ex: Executor, project: string) =>
  ex
    .selectFrom('guidance_version as version')
    .innerJoin('guidance_rule as rule', 'rule.id', 'version.rule_id')
    .innerJoin(latestVersions(ex, project), 'latest.rule_id', 'rule.id')
    .where('rule.project_key', '=', project)
    .select([
      'rule.id as rule',
      'rule.kind',
      'rule.seq',
      'version.version',
      // A draft of a proposed rule has none, so both halves of the history read allow null.
      sql<number | null>`${sql.ref('latest.current_version')}`.as('current_version'),
      'version.title',
      'version.applies_to',
      'version.wording',
      'version.why',
      'version.change_id as change',
      'version.settled_at as at',
    ])
    .select((eb) => eb.lit(0).$castTo<number>().as('draft_row'));

/** The version in force of each rule that has one, and no other text. */
const textsInForce = (ex: Executor, project: string) =>
  versionTexts(ex, project)
    .select(sql.lit('in_force').$castTo<GuidanceTextStatus>().as('status'))
    .where('rule.retired_at', 'is', null)
    .whereRef('version.version', '=', 'latest.current_version');

/**
 * Every text that is not in force: a version below its rule's current one, a
 * version of a retired rule, and a draft with text that never took effect. A
 * draft that an approval settled is a version, so it is not read twice.
 */
const textsNotInForce = (ex: Executor, project: string) =>
  versionTexts(ex, project)
    .select(
      sql<GuidanceTextStatus>`case when ${sql.ref('rule.retired_at')} is null then 'replaced' else 'retired' end`.as(
        'status',
      ),
    )
    .where((eb) =>
      eb.or([
        eb('rule.retired_at', 'is not', null),
        eb('version.version', '<', eb.ref('latest.current_version')),
      ]),
    )
    .unionAll(
      ex
        .selectFrom('guidance_draft as draft')
        .innerJoin('guidance_rule as rule', 'rule.id', 'draft.rule_id')
        .innerJoin('guidance_change as change', 'change.id', 'draft.change_id')
        .leftJoin(latestVersions(ex, project), 'latest.rule_id', 'rule.id')
        .where('rule.project_key', '=', project)
        .where('draft.title', 'is not', null)
        .where((eb) =>
          eb.or([
            eb('draft.state', 'in', ['held', 'removed']),
            eb('change.lifecycle', '<>', 'approved'),
          ]),
        )
        .select((eb) => [
          'rule.id as rule',
          'rule.kind',
          'rule.seq',
          sql<number>`null`.as('version'),
          sql<number | null>`${sql.ref('latest.current_version')}`.as('current_version'),
          eb.ref('draft.title').$notNull().as('title'),
          eb.ref('draft.applies_to').$notNull().as('applies_to'),
          eb.ref('draft.wording').$notNull().as('wording'),
          eb.ref('draft.why').$notNull().as('why'),
          'draft.change_id as change',
          'draft.updated_at as at',
          eb.ref('draft.id').$castTo<number>().as('draft_row'),
          sql<GuidanceTextStatus>`'draft'`.as('status'),
        ]),
    );

/**
 * Rank the matching texts in the database: a title that holds every term, then a
 * text that holds every word whole across its four fields. Title matches come
 * first, then rules by kind and sequence, then the newest text of a rule.
 */
async function searchRules(
  ex: Executor,
  dialect: StoreDialect,
  { history, limit, project, terms, words }: RuleSearch,
): Promise<FoundRules> {
  const texts = history ? textsNotInForce(ex, project) : textsInForce(ex, project);
  const ranked = ex
    .selectFrom(texts.as('text'))
    .selectAll('text')
    .select((eb) => {
      const title = eb
        .case()
        .when(eb.and(terms.map((term) => titleHolds(eb.ref('text.title'), term))))
        .then(eb.lit(1));
      const whole = sql<string>`${eb.ref('text.title')} || ' ' || ${eb.ref('text.applies_to')} || ' ' || ${eb.ref('text.wording')} || ' ' || ${eb.ref('text.why')}`;
      return (
        words.length === 0
          ? title.end()
          : title
              .when(eb.and(words.map((word) => dialect.wholeWord(whole, word))))
              .then(eb.lit(2))
              .end()
      ).as('tier');
    })
    .as('ranked');
  const rows = await ex
    .selectFrom(ranked)
    .selectAll('ranked')
    .select((eb) => eb.fn.countAll().over().as('total'))
    .where(sql<SqlBool>`${sql.ref('ranked.tier')} is not null`)
    .orderBy('tier')
    .orderBy(kindOrder('ranked.kind'))
    .orderBy('seq')
    .orderBy((eb) => sql`coalesce(${dialect.instant(eb.ref('ranked.at'))}, '')`, 'desc')
    .orderBy('draft_row', 'desc')
    .orderBy('version', 'desc')
    .limit(limit)
    .execute();
  const inForce = await ex
    .selectFrom('guidance_rule as rule')
    .where('rule.project_key', '=', project)
    .where('rule.retired_at', 'is', null)
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom('guidance_version as version')
          .select('version.version')
          .whereRef('version.rule_id', '=', 'rule.id'),
      ),
    )
    .select((eb) => eb.fn.countAll().as('count'))
    .executeTakeFirstOrThrow();
  return {
    guidance_number: await guidanceNumberOf(ex, project),
    hits: rows.map((row) => ({
      applies_to: row.applies_to,
      body: [row.applies_to, row.wording, row.why].join('\n\n'),
      change: row.change,
      current_version: row.current_version,
      kind: row.kind,
      match: Number(row.tier) === 1 ? 'title' : 'text',
      rule: row.rule,
      status: row.status,
      title: row.title,
      version: row.version,
    })),
    rules_in_force: Number(inForce.count),
    total: Number(rows[0]?.total ?? 0),
  };
}

async function listChanges(
  ex: Executor,
  dialect: StoreDialect,
  { lifecycle = 'open', project }: EngineInput<'guidanceChanges'>,
): Promise<GuidanceChangeRow[]> {
  let query = ex
    .selectFrom('guidance_change')
    .select(['id', 'title', 'lifecycle', 'revision', 'created_at', 'updated_at'])
    .where('project_key', '=', project);
  if (lifecycle !== 'all') {
    query = query.where('lifecycle', '=', lifecycle);
  }
  const rows = await query.orderBy('seq').execute();
  const ids = rows.map((row) => row.id);
  const rules = await rulesOfChanges(ex, dialect, ids);
  const records = await checkRecordsOf(ex, dialect, ids);
  return rows.map((row) =>
    Object.assign(row, {
      rules: rules.get(row.id) ?? [],
      state: stateOfChange(standingOf(records, row)),
    }),
  );
}

const storedDraft = (row: DraftRow): StoredDraft => ({ ...row, id: toRowId(row.id) });

/** The seq a related pair orders by; both ids are in one project. */
const seqOf = (id: string): number => Number(/\d+$/.exec(id)?.[0]);

/** A related pair as its one row: the lower sequence first. */
const pairOf = (a: string, b: string) =>
  seqOf(a) < seqOf(b) ? { related_id: b, rule_id: a } : { related_id: a, rule_id: b };

const sourceRow = (rule: string, id: string, artifact: boolean) => ({
  artifact: artifact ? id : null,
  rule_id: rule,
  task: artifact ? null : id,
});

/** What `next` holds that `prior` does not. */
const added = (prior: readonly string[], next: readonly string[]): string[] =>
  next.filter((value) => !prior.includes(value));

async function replaceLinks(
  tx: Transaction<DB>,
  rule: string,
  prior: RuleLinks,
  next: RuleLinks,
): Promise<void> {
  for (const tag of added(next.tags, prior.tags)) {
    await tx
      .deleteFrom('guidance_tag')
      .where('rule_id', '=', rule)
      .where('tag', '=', tag)
      .execute();
  }
  for (const tag of added(prior.tags, next.tags)) {
    await tx.insertInto('guidance_tag').values({ rule_id: rule, tag }).execute();
  }
  for (const other of added(next.related, prior.related)) {
    const pair = pairOf(rule, other);
    await tx
      .deleteFrom('guidance_relation')
      .where('rule_id', '=', pair.rule_id)
      .where('related_id', '=', pair.related_id)
      .execute();
  }
  for (const other of added(prior.related, next.related)) {
    await tx.insertInto('guidance_relation').values(pairOf(rule, other)).execute();
  }
  for (const source of added(next.sources, prior.sources)) {
    await tx
      .deleteFrom('guidance_source')
      .where('rule_id', '=', rule)
      .where((eb) => eb.or([eb('task', '=', source), eb('artifact', '=', source)]))
      .execute();
  }
  for (const source of added(prior.sources, next.sources)) {
    const isArtifact = parseIdentity(source)?.kind === 'artifact';
    await tx
      .insertInto('guidance_source')
      .values(sourceRow(rule, source, isArtifact))
      .execute();
  }
}

function createGuidanceWriter(
  tx: Transaction<DB>,
  dialect: StoreDialect,
  caller: Caller | null,
  project: string,
): GuidanceWriter {
  /** Take the next sequence of one kind of id from the project's counter. */
  const allocate = async (
    column: 'last_guidance_change_seq' | 'last_guidance_rule_seq',
    kind: string,
  ): Promise<number> => {
    const row = await tx
      .selectFrom('project')
      .select(column)
      .where('key', '=', project)
      .executeTakeFirstOrThrow();
    const seq = nextSeq(row[column], project, kind);
    await tx
      .updateTable('project')
      .set({ [column]: seq })
      .where('key', '=', project)
      .execute();
    return seq;
  };

  return {
    ...createCheckWriter(tx, dialect, caller, project),
    ...createTaskCheckWriter(tx, dialect, caller),
    appendHistory: async (row) => {
      await tx
        .insertInto('guidance_history')
        .values({
          change_id: null,
          from_value: null,
          reason: null,
          rule_id: null,
          session: null,
          to_value: null,
          ...row,
          caller,
        })
        .execute();
    },
    closeDrafts: async (change, at) => {
      await tx
        .updateTable('guidance_rule')
        .set({ updated_at: at })
        .where('id', 'in', (eb) =>
          eb
            .selectFrom('guidance_draft')
            .select('rule_id')
            .where('change_id', '=', change)
            .where('state', '=', 'held'),
        )
        .execute();
      await tx
        .updateTable('guidance_draft')
        .set({ state: 'closed' })
        .where('change_id', '=', change)
        .where('state', '=', 'held')
        .execute();
    },
    editFollowUps: async (change, links) => {
      const standing = () =>
        tx
          .selectFrom('guidance_follow_up')
          .select(['task', 'seed'])
          .where('change_id', '=', change)
          .execute();
      const before = linkedIds(await standing());
      const { follow, unfollow } = await checkedFollowUps(
        tx,
        { id: change, project },
        links,
        before,
      );
      for (const id of unfollow) {
        await tx
          .deleteFrom('guidance_follow_up')
          .where('change_id', '=', change)
          .where((eb) => eb.or([eb('task', '=', id), eb('seed', '=', id)]))
          .execute();
      }
      for (const id of follow) {
        await tx
          .insertInto('guidance_follow_up')
          .values({ ...followUpColumns(id), change_id: change })
          .execute();
      }
      return { after: linkedIds(await standing()), before };
    },
    editingSessions: (change) => sessionsOf(tx, change),
    heldDrafts: async (change) => {
      const rows = await tx
        .selectFrom('guidance_draft')
        .selectAll()
        .where('change_id', '=', change)
        .where('state', '=', 'held')
        .orderBy('id')
        .execute();
      return rows.map(storedDraft);
    },
    insertChange: async ({ at, reason, title }) => {
      const seq = await allocate('last_guidance_change_seq', 'guidance change');
      const id = renderChangeRef({ key: project, seq });
      await tx
        .insertInto('guidance_change')
        .values({
          created_at: at,
          guidance_number: null,
          id,
          lifecycle: 'open',
          outcome_reason: null,
          project_key: project,
          reason,
          revision: 1,
          seq,
          title,
          updated_at: at,
        })
        .execute();
      return id;
    },
    insertDraft: async ({ at, ...row }) => {
      const { edit } = await tx
        .selectFrom('guidance_draft')
        .select((eb) => eb.fn.max('edit').as('edit'))
        .where('change_id', '=', row.change_id)
        .where('rule_id', '=', row.rule_id)
        .executeTakeFirstOrThrow();
      await tx
        .insertInto('guidance_draft')
        .values({ ...row, created_at: at, edit: (edit ?? 0) + 1, state: 'held', updated_at: at })
        .execute();
    },
    insertRule: async ({ at, kind }) => {
      const seq = await allocate('last_guidance_rule_seq', 'guidance rule');
      const id = renderRuleRef({ key: project, seq });
      await tx
        .insertInto('guidance_rule')
        .values({
          created_at: at,
          id,
          kind,
          project_key: project,
          retired_at: null,
          seq,
          updated_at: at,
        })
        .execute();
      return id;
    },
    insertVersion: async (row) => {
      await tx.insertInto('guidance_version').values(row).execute();
    },
    loadChange: (id) =>
      tx
        .selectFrom('guidance_change')
        .select(['id', 'lifecycle', 'reason', 'revision', 'title'])
        .where('id', '=', id)
        .executeTakeFirst(),
    loadLinks: (rule) => linksOf(tx, rule),
    loadLog: (change): Promise<ChangeLogRow[]> =>
      editsOf(tx, change)
        .select(['kind', 'rule_id', 'from_value', 'to_value'])
        .orderBy('id')
        .execute(),
    loadRule: async (id) => {
      const row = await tx
        .selectFrom('guidance_rule')
        .select(['id', 'kind', 'retired_at'])
        .where('id', '=', id)
        .executeTakeFirst();
      if (row === undefined) {
        return undefined;
      }
      const draft = await tx
        .selectFrom('guidance_draft')
        .selectAll()
        .where('rule_id', '=', id)
        .orderBy('id', 'desc')
        .limit(1)
        .executeTakeFirst();
      const holder =
        draft?.state === 'held'
          ? await tx
              .selectFrom('guidance_change')
              .select(['id', 'created_at'])
              .where('id', '=', draft.change_id)
              .executeTakeFirst()
          : undefined;
      return {
        ...row,
        current: (await currentVersion(tx, id)) ?? null,
        draft: draft === undefined ? null : storedDraft(draft),
        holder: holder ?? null,
      };
    },
    nextGuidanceNumber: async () => {
      const row = await tx
        .selectFrom('project')
        .select('guidance_number')
        .where('key', '=', project)
        .executeTakeFirstOrThrow();
      const guidance_number = nextSeq(row.guidance_number, project, 'guidance number');
      await tx.updateTable('project').set({ guidance_number }).where('key', '=', project).execute();
      return guidance_number;
    },
    readChange: (id) => readChange(tx, dialect, id),
    readRule: (id) => readRule(tx, id),
    removeDraft: async (id) => {
      await tx
        .updateTable('guidance_draft')
        .set({ state: 'removed' })
        .where('id', '=', id)
        .execute();
    },
    replaceLinks: (rule, prior, next) => replaceLinks(tx, rule, prior, next),
    saveDraft: async (id, { at, ...row }) => {
      await tx
        .updateTable('guidance_draft')
        .set({ ...row, updated_at: at })
        .where('id', '=', id)
        .execute();
    },
    sourceRecord: async (id) => {
      const node = await tx
        .selectFrom('node')
        .select('type')
        .where('id', '=', id)
        .executeTakeFirst();
      if (node !== undefined) {
        return node.type;
      }
      const artifact = await tx
        .selectFrom('artifact')
        .select('id')
        .where('id', '=', id)
        .executeTakeFirst();
      return artifact === undefined ? undefined : 'artifact';
    },
    updateChange: async (id, patch) => {
      await tx.updateTable('guidance_change').set(patch).where('id', '=', id).execute();
    },
    updateRule: async (id, patch) => {
      await tx.updateTable('guidance_rule').set(patch).where('id', '=', id).execute();
    },
  };
}

export function createSqlGuidanceStore(
  db: Kysely<DB>,
  dialect: StoreDialect,
  caller: Caller | null,
): GuidanceStore {
  return {
    caller,
    listAwaiting: () => dialect.snapshot(db, (tx) => listAwaiting(tx, dialect)),
    listChanges: (input) => dialect.snapshot(db, (tx) => listChanges(tx, dialect, input)),
    listRules: (input) => dialect.snapshot(db, (tx) => listRules(tx, dialect, input)),
    open: (project, fn) =>
      replayingLostClaims(dialect, () =>
        dialect.write(db, async (tx) => {
          await lockActiveBoard(tx, project);
          return fn(createGuidanceWriter(tx, dialect, caller, project));
        }),
      ),
    readChange: (id, options) => dialect.snapshot(db, (tx) => readChange(tx, dialect, id, options)),
    readRule: (id, options) => dialect.snapshot(db, (tx) => readRule(tx, id, options)),
    readTask: (id, options) =>
      dialect.snapshot(db, (tx) => readTaskGuidance(tx, dialect, id, options)),
    searchRules: (search) => dialect.snapshot(db, (tx) => searchRules(tx, dialect, search)),
    write: ({ id, project }, fn) =>
      replayingLostClaims(dialect, () =>
        dialect.write(db, async (tx) => {
          try {
            await lockActiveBoard(tx, project);
          } catch (error) {
            throw error instanceof MimirError ? missing(id) : error;
          }
          return fn(createGuidanceWriter(tx, dialect, caller, project));
        }),
      ),
  };
}

/* Export and import. Each read takes the rows as they stand, so a damaged one is still backed up. */

export async function exportGuidanceRules(ex: Executor): Promise<ExportedGuidanceRule[]> {
  const rules = await ex
    .selectFrom('guidance_rule')
    .selectAll()
    .orderBy('project_key')
    .orderBy('seq')
    .execute();
  const versions = Map.groupBy(
    await ex.selectFrom('guidance_version').selectAll().orderBy('version').execute(),
    (row) => row.rule_id,
  );
  const tags = Map.groupBy(
    await ex.selectFrom('guidance_tag').selectAll().execute(),
    (r) => r.rule_id,
  );
  const sources = Map.groupBy(
    await ex.selectFrom('guidance_source').selectAll().execute(),
    (row) => row.rule_id,
  );
  return rules.map((rule) =>
    Object.assign(rule, {
      sources: orderedSources(
        (sources.get(rule.id) ?? []).map(({ artifact, task }) => ({ artifact, task })),
      ),
      tags: canonicalSetOrder((tags.get(rule.id) ?? []).map(({ tag }) => tag)),
      versions: (versions.get(rule.id) ?? []).map(({ rule_id: _rule, ...version }) => version),
    }),
  );
}

export async function exportGuidanceChanges(
  ex: Executor,
  dialect: StoreDialect,
): Promise<ExportedGuidanceChange[]> {
  const changes = await ex
    .selectFrom('guidance_change')
    .selectAll()
    .orderBy('project_key')
    .orderBy('seq')
    .execute();
  const drafts = Map.groupBy(
    await ex.selectFrom('guidance_draft').selectAll().orderBy('id').execute(),
    (row) => row.change_id,
  );
  const checks = await exportGuidanceChecks(ex, dialect);
  const links = Map.groupBy(
    await ex.selectFrom('guidance_follow_up').selectAll().execute(),
    (row) => row.change_id,
  );
  return changes.map((change) =>
    Object.assign(change, {
      checks: checks.get(change.id) ?? [],
      drafts: (drafts.get(change.id) ?? []).map(draftView),
      follow_ups: linkedIds(links.get(change.id) ?? []),
    }),
  );
}

export async function exportGuidanceRelations(ex: Executor): Promise<ExportedGuidanceRelation[]> {
  return orderedRelations(await ex.selectFrom('guidance_relation').selectAll().execute());
}

export const exportGuidanceHistory = (ex: Executor): Promise<GuidanceHistory[]> =>
  historyRows(ex).execute();

/** Guidance rows an export has no place for, because the rule or the change they belong to is gone. */
export async function orphanGuidanceRows(
  ex: Executor,
): Promise<{ owner: string; record: 'change' | 'check' | 'rule'; table: string }[]> {
  const ofRule = ['guidance_version', 'guidance_tag', 'guidance_source'] as const;
  const ofChange = ['guidance_draft', 'guidance_check', 'guidance_follow_up'] as const;
  const orphans: { owner: string; record: 'change' | 'rule'; table: string }[] = [];
  for (const table of ofRule) {
    const rows = await ex
      .selectFrom(table)
      .select('rule_id')
      .where('rule_id', 'not in', (eb) => eb.selectFrom('guidance_rule').select('id'))
      .orderBy('rule_id')
      .execute();
    orphans.push(
      ...rows.map(({ rule_id }) => ({ owner: rule_id, record: 'rule' as const, table })),
    );
  }
  for (const table of ofChange) {
    const rows = await ex
      .selectFrom(table)
      .select('change_id')
      .where('change_id', 'not in', (eb) =>
        eb.selectFrom('guidance_change').select('guidance_change.id'),
      )
      .orderBy('change_id')
      .execute();
    orphans.push(
      ...rows.map(({ change_id }) => ({ owner: change_id, record: 'change' as const, table })),
    );
  }
  const findings = await ex
    .selectFrom('guidance_finding')
    .select('guidance_finding.change_id')
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('guidance_check')
            .select('guidance_check.number')
            .whereRef('guidance_check.change_id', '=', 'guidance_finding.change_id')
            .whereRef('guidance_check.number', '=', 'guidance_finding.check_number'),
        ),
      ),
    )
    .orderBy('guidance_finding.change_id')
    .execute();
  return [
    ...orphans,
    ...findings.map(({ change_id }) => ({
      owner: change_id,
      record: 'check' as const,
      table: 'guidance_finding',
    })),
  ];
}

/** The guidance collections of a document, or the part of them a resume lacks. */
export type ExportedGuidance = Pick<
  StoreExport,
  'guidance_changes' | 'guidance_history' | 'guidance_relations' | 'guidance_rules'
>;

/**
 * Write imported guidance, one statement per chunk (MMR-380's batching rule), in
 * the order its foreign keys accept: a version names a rule and a change, and a
 * draft names the version it was made over. Log rows keep their order, and
 * drafts take the order they were made in, across every change.
 */
export async function insertExportedGuidance(
  ex: Executor,
  dialect: StoreDialect,
  { guidance_changes, guidance_history, guidance_relations, guidance_rules }: ExportedGuidance,
): Promise<void> {
  const { maxParameters } = dialect;
  await insertBatched(
    guidance_rules.map(({ sources: _sources, tags: _tags, versions: _versions, ...rule }) => rule),
    maxParameters,
    (chunk) => ex.insertInto('guidance_rule').values(chunk).execute(),
  );
  await insertBatched(
    guidance_changes.map(
      ({ checks: _checks, drafts: _drafts, follow_ups: _links, ...change }) => change,
    ),
    maxParameters,
    (chunk) => ex.insertInto('guidance_change').values(chunk).execute(),
  );
  await insertBatched(
    guidance_rules.flatMap(({ id, versions }) =>
      versions.map((version) => ({ ...version, rule_id: id })),
    ),
    maxParameters,
    (chunk) => ex.insertInto('guidance_version').values(chunk).execute(),
  );
  await insertBatched(
    inJoinOrder(guidance_changes, guidance_history).map(({ change, draft: { rule, ...row } }) =>
      Object.assign(row, { change_id: change, rule_id: rule }),
    ),
    maxParameters,
    (chunk) => ex.insertInto('guidance_draft').values(chunk).execute(),
  );
  await insertExportedChecks(ex, dialect, guidance_changes);
  await insertBatched(
    guidance_rules.flatMap(({ id, tags }) => tags.map((tag) => ({ rule_id: id, tag }))),
    maxParameters,
    (chunk) => ex.insertInto('guidance_tag').values(chunk).execute(),
  );
  await insertBatched(guidance_relations, maxParameters, (chunk) =>
    ex.insertInto('guidance_relation').values(chunk).execute(),
  );
  await insertBatched(
    guidance_rules.flatMap(({ id, sources }) =>
      sources.map((source) => ({ ...source, rule_id: id })),
    ),
    maxParameters,
    (chunk) => ex.insertInto('guidance_source').values(chunk).execute(),
  );
  await insertBatched(guidance_history, maxParameters, (chunk) =>
    ex.insertInto('guidance_history').values(chunk).execute(),
  );
}

/** Link imported changes to their work, once the tasks and seeds they name are written. */
export async function insertExportedGuidanceFollowUps(
  ex: Executor,
  dialect: StoreDialect,
  changes: readonly ExportedGuidanceChange[],
): Promise<void> {
  await insertBatched(
    changes.flatMap(({ follow_ups, id }) =>
      follow_ups.map((linked) => ({ ...followUpColumns(linked), change_id: id })),
    ),
    dialect.maxParameters,
    (chunk) => ex.insertInto('guidance_follow_up').values(chunk).execute(),
  );
}
