import { GUIDANCE_RULE_KIND_VALUES } from '@mimir/contract';
import type {
  Caller,
  EngineInput,
  GuidanceChangeRow,
  GuidanceChangeView,
  GuidanceDraftView,
  GuidanceHistory,
  GuidanceRuleRow,
  GuidanceRuleState,
  GuidanceRuleView,
  GuidanceVersionView,
} from '@mimir/contract';
import { sql } from 'kysely';
import type { Kysely, Selectable, Transaction } from 'kysely';

import { invariant, MimirError } from '../errors';
import { orderedLinks } from '../guidance/links';
import { missing } from '../guidance/refusals';
import type {
  ChangeReadOptions,
  GuidanceStore,
  GuidanceWriter,
  RuleLinks,
  RuleReadOptions,
  StoredDraft,
} from '../guidance/store';
import { parseIdentity, renderChangeRef, renderRuleRef } from '../ids';
import { lockActiveBoard } from './archive-lock';
import { inLists } from './batch';
import type { StoreDialect } from './dialect';
import { nextSeq } from './next-seq';
import type { DB, Executor, GuidanceDraftTable } from './schema';
import { toRowId } from './schema';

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
async function replayingLostClaims<T>(dialect: StoreDialect, run: () => Promise<T>): Promise<T> {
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

async function historyOf(
  ex: Executor,
  by: 'change_id' | 'rule_id',
  id: string,
): Promise<GuidanceHistory[]> {
  return ex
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
    .where(by, '=', id)
    .orderBy('id')
    .execute();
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

async function readRule(
  ex: Executor,
  id: string,
  options: RuleReadOptions = {},
): Promise<GuidanceRuleView | undefined> {
  const row = await ex
    .selectFrom('guidance_rule')
    .innerJoin('project', 'project.key', 'guidance_rule.project_key')
    .selectAll('guidance_rule')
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
    ...(options.history === true
      ? {
          history: await historyOf(ex, 'rule_id', id),
          versions: await versionsOf(ex, id).orderBy('version', 'desc').execute(),
        }
      : {}),
  };
}

const isRemoved = (draft: DraftRow): boolean => draft.state === 'removed';

async function readChange(
  ex: Executor,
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
  const sessions = await ex
    .selectFrom('guidance_history')
    .select('session')
    .where('change_id', '=', id)
    .where('kind', 'in', ['member', 'draft'])
    .where('session', 'is not', null)
    .groupBy('session')
    .orderBy((eb) => eb.fn.min('id'))
    .execute();
  return {
    ...row,
    drafts: drafts.filter((draft) => !isRemoved(draft)).map(draftView),
    sessions: sessions.flatMap(({ session }) => session ?? []),
    ...(history === true
      ? {
          history: await historyOf(ex, 'change_id', id),
          removed_drafts: drafts.filter(isRemoved).map(draftView),
        }
      : {}),
  };
}

/** A kind's place in a list of rules: its place in the vocabulary. */
const kindOrder = sql<number>`case ${sql.ref('rule.kind')} ${sql.join(
  GUIDANCE_RULE_KIND_VALUES.map((kind, place) => sql`when ${sql.lit(kind)} then ${sql.lit(place)}`),
  sql` `,
)} end`;

async function listRules(
  ex: Executor,
  dialect: StoreDialect,
  { kind, project, state = 'in_force', tag }: EngineInput<'guidanceRules'>,
): Promise<GuidanceRuleRow[]> {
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
  const rows = await query.orderBy(kindOrder).orderBy('rule.seq').execute();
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
  return rows.map((row) => {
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
  const rules = new Map<string, string[]>();
  for (const chunk of inLists(
    rows.map((row) => row.id),
    dialect.maxParameters,
  )) {
    for (const row of await ex
      .selectFrom('guidance_draft')
      .select(['change_id', 'rule_id'])
      .where('change_id', 'in', chunk)
      .where('state', '!=', 'removed')
      .orderBy('id')
      .execute()) {
      rules.set(row.change_id, [...(rules.get(row.change_id) ?? []), row.rule_id]);
    }
  }
  return rows.map((row) => Object.assign(row, { rules: rules.get(row.id) ?? [] }));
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
      await tx
        .insertInto('guidance_draft')
        .values({ ...row, created_at: at, edit: 1, state: 'held', updated_at: at })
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
    loadChange: (id) =>
      tx
        .selectFrom('guidance_change')
        .select(['id', 'lifecycle', 'reason', 'revision', 'title'])
        .where('id', '=', id)
        .executeTakeFirst(),
    loadLinks: (rule) => linksOf(tx, rule),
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
    readChange: (id) => readChange(tx, id),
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
    listChanges: (input) => dialect.snapshot(db, (tx) => listChanges(tx, dialect, input)),
    listRules: (input) => dialect.snapshot(db, (tx) => listRules(tx, dialect, input)),
    open: (project, fn) =>
      replayingLostClaims(dialect, () =>
        dialect.write(db, async (tx) => {
          await lockActiveBoard(tx, project);
          return fn(createGuidanceWriter(tx, caller, project));
        }),
      ),
    readChange: (id, options) => dialect.snapshot(db, (tx) => readChange(tx, id, options)),
    readRule: (id, options) => dialect.snapshot(db, (tx) => readRule(tx, id, options)),
    write: ({ id, project }, fn) =>
      replayingLostClaims(dialect, () =>
        dialect.write(db, async (tx) => {
          try {
            await lockActiveBoard(tx, project);
          } catch (error) {
            throw error instanceof MimirError ? missing(id) : error;
          }
          return fn(createGuidanceWriter(tx, caller, project));
        }),
      ),
  };
}
