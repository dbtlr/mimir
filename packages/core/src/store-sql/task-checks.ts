// Kysely's CASE builder names its branch `.then`; nothing here is a promise chain.
/* oxlint-disable promise/prefer-await-to-then */
import { GUIDANCE_RULE_KIND_VALUES, RULE_TEXT_VALUES } from '@mimir/contract';
import type { Caller, TaskCheckView, TaskGuidanceView, TaskRuleChange } from '@mimir/contract';
import type { Transaction } from 'kysely';

import type { ExportedTaskCheck } from '../export';
import { orderedByRule } from '../guidance/links';
import { notATask } from '../guidance/refusals';
import type { GuidanceWriter, RuleText, TaskFacts, TaskReadOptions } from '../guidance/store';
import { latestOf, standingExceptions, textFingerprint } from '../guidance/task-check-rules';
import { countInForce, replacedBy, standingOf, versionInForce } from '../guidance/task-standing';
import type { LatestCheck, NetChange, SettledRule, Standing } from '../guidance/task-standing';
import { parseRuleRef } from '../ids';
import { inLists, insertBatched } from './batch';
import type { StoreDialect } from './dialect';
import { storedProse } from './prose';
import type { DB, Executor } from './schema';

/*
 * Task checks in SQL: the facts a standing is derived from, for a whole board in a fixed
 * number of queries, and one task's checks with the text of what changed since.
 */

const kindOrder = (kind: SettledRule['kind']): number => GUIDANCE_RULE_KIND_VALUES.indexOf(kind);

/** The guidance number that retired each rule an approved change retired. */
async function retirements(ex: Executor): Promise<Map<string, number | null>> {
  const rows = await ex
    .selectFrom('guidance_draft as draft')
    .innerJoin('guidance_change as change', 'change.id', 'draft.change_id')
    .select(['draft.rule_id', 'change.guidance_number'])
    .where('draft.action', '=', 'retire')
    .where('draft.state', '=', 'closed')
    .where('change.lifecycle', '=', 'approved')
    .execute();
  return new Map(rows.map((row) => [row.rule_id, row.guidance_number]));
}

/**
 * Every rule that has a version, by its project, in the order a list of rules has. Two
 * queries whatever the board holds, and no wording: whether a version still reads as the
 * current one is compared in the database.
 */
export async function loadSettledRules(
  ex: Executor,
  project?: string,
): Promise<Map<string, SettledRule[]>> {
  let query = ex
    .selectFrom('guidance_version as version')
    .innerJoin('guidance_rule as rule', 'rule.id', 'version.rule_id')
    .innerJoin('guidance_version as latest', (on) =>
      on.onRef('latest.rule_id', '=', 'version.rule_id').on('latest.version', '=', (eb) =>
        eb
          .selectFrom('guidance_version as each')
          .select((max) => max.fn.max('each.version').as('version'))
          .whereRef('each.rule_id', '=', 'version.rule_id'),
      ),
    )
    .leftJoin('guidance_change as change', 'change.id', 'version.change_id')
    .select([
      'rule.id',
      'rule.kind',
      'rule.project_key',
      'rule.retired_at',
      'version.version',
      'version.replaces',
      'change.guidance_number',
    ])
    .select((eb) =>
      eb
        .case()
        .when(
          eb.and(
            RULE_TEXT_VALUES.map((text) => eb(`version.${text}`, '=', eb.ref(`latest.${text}`))),
          ),
        )
        .then(eb.lit(1))
        .else(eb.lit(0))
        .end()
        .as('reads_as_current'),
    )
    .orderBy('version.version');
  if (project !== undefined) {
    query = query.where('rule.project_key', '=', project);
  }
  const rows = await query.execute();
  const retiredIn = await retirements(ex);
  const projects = new Map<string, SettledRule[]>();
  for (const of of Map.groupBy(rows, ({ id }) => id).values()) {
    const [first] = of;
    if (first === undefined) {
      continue;
    }
    const { id, kind, project_key, retired_at } = first;
    const rules = projects.get(project_key) ?? [];
    projects.set(project_key, rules);
    rules.push({
      id,
      kind,
      retired: retired_at === null ? null : { in: retiredIn.get(id) ?? null },
      versions: of.map(({ guidance_number, reads_as_current, replaces, version }) => ({
        reads_as_current: reads_as_current === 1,
        replaces,
        // A version whose change is damaged was settled before anything a check can name.
        settled_in: guidance_number ?? 0,
        version,
      })),
    });
  }
  for (const rules of projects.values()) {
    rules.sort(
      (a, b) =>
        kindOrder(a.kind) - kindOrder(b.kind) ||
        (parseRuleRef(a.id)?.seq ?? 0) - (parseRuleRef(b.id)?.seq ?? 0),
    );
  }
  return projects;
}

const latestNumbers = (ex: Executor) =>
  ex
    .selectFrom('task_check')
    .groupBy('node_id')
    .select((eb) => ['node_id', eb.fn.max('number').as('number')])
    .as('latest');

/** The rules the latest checks named, by the task: of some rules, or of some tasks. */
async function namedInLatest(
  ex: Executor,
  dialect: StoreDialect,
  of: 'node_id' | 'rule_id',
  ids: readonly string[],
): Promise<Map<string, Set<string>>> {
  const named = new Map<string, Set<string>>();
  for (const chunk of inLists(ids, dialect.maxParameters)) {
    for (const { node_id, rule_id } of await ex
      .selectFrom('task_check_rule as named')
      .innerJoin(latestNumbers(ex), (on) =>
        on
          .onRef('latest.node_id', '=', 'named.node_id')
          .onRef('latest.number', '=', 'named.number'),
      )
      .select(['named.node_id', 'named.rule_id'])
      .where(`named.${of}`, 'in', chunk)
      .execute()) {
      named.set(node_id, (named.get(node_id) ?? new Set()).add(rule_id));
    }
  }
  return named;
}

/**
 * The latest check of each of `tasks`, or of every task, that has one, with whether the task's text was edited
 * since. The texts come back only when they are not the same bytes, so a board that holds
 * its checks costs no second copy of its descriptions.
 */
export async function loadLatestChecks(
  ex: Executor,
  dialect: StoreDialect,
  settled: ReadonlyMap<string, readonly SettledRule[]>,
  tasks?: readonly string[],
): Promise<Map<string, LatestCheck>> {
  const query = ex
    .selectFrom('task_check as read')
    .innerJoin(latestNumbers(ex), (on) =>
      on.onRef('latest.node_id', '=', 'read.node_id').onRef('latest.number', '=', 'read.number'),
    )
    .innerJoin('node', 'node.id', 'read.node_id')
    .select(['read.node_id', 'read.guidance_number'])
    .select((eb) => {
      const text = (table: 'node' | 'read') => eb.fn.coalesce(`${table}.description`, eb.val(''));
      const differs = eb.or([
        eb('read.title', '!=', eb.ref('node.title')),
        eb(text('read'), '!=', text('node')),
      ]);
      return [
        eb.case().when(differs).then(eb.ref('read.title')).end().as('read_title'),
        eb.case().when(differs).then(text('read')).end().as('read_description'),
        eb.case().when(differs).then(eb.ref('node.title')).end().as('title'),
        eb.case().when(differs).then(text('node')).end().as('description'),
      ];
    });
  const rows = [];
  for (const chunk of tasks === undefined ? [undefined] : inLists(tasks, dialect.maxParameters)) {
    const some = chunk === undefined ? query : query.where('read.node_id', 'in', chunk);
    rows.push(...(await some.execute()));
  }
  // The rules a check named come first among the changes of the tasks asked for. For a whole
  // board, whose changes are only counted, a name matters only for a retirement that has no
  // guidance number, which an import can carry.
  const unnumbered = [...settled.values()]
    .flat()
    .flatMap(({ id, retired }) => (retired?.in === null ? [id] : []));
  const named = await (tasks === undefined
    ? namedInLatest(ex, dialect, 'rule_id', unnumbered)
    : namedInLatest(ex, dialect, 'node_id', tasks));
  return new Map(
    rows.map((row) => [
      row.node_id,
      {
        // A description can be stored with whitespace around it that no read returns.
        edited:
          row.title !== row.read_title ||
          storedProse(row.description) !== storedProse(row.read_description),
        guidance_number: row.guidance_number,
        named: named.get(row.node_id) ?? new Set<string>(),
      },
    ]),
  );
}

/** A check by its task and its number. */
const keyOf = (check: { node_id: string; number: number }): string =>
  `${check.node_id} ${String(check.number)}`;

/** The rules that some checks named, by the task and the number of each check. */
async function rulesOfChecks(
  ex: Executor,
  task?: string,
): Promise<(check: { node_id: string; number: number }) => TaskCheckView['rules']> {
  let query = ex.selectFrom('task_check_rule').selectAll();
  if (task !== undefined) {
    query = query.where('node_id', '=', task);
  }
  const named = Map.groupBy(await query.execute(), keyOf);
  return (check) =>
    orderedByRule(
      (named.get(keyOf(check)) ?? []).map(({ granted_in, relation, rule_id, version }) => ({
        granted_in,
        relation,
        rule: rule_id,
        version,
      })),
    );
}

/** The words of every rule in force in a project. Only a read or a check of one task needs them. */
const loadRulesInForce = (ex: Executor, project: string): Promise<TaskFacts['inForce']> =>
  ex
    .selectFrom('guidance_version as version')
    .innerJoin('guidance_rule', 'guidance_rule.id', 'version.rule_id')
    .select(['version.rule_id as rule', 'version.version'])
    .select(RULE_TEXT_VALUES.map((text) => `version.${text}` as const))
    .where('guidance_rule.project_key', '=', project)
    .where('guidance_rule.retired_at', 'is', null)
    .where('version.version', '=', (eb) =>
      eb
        .selectFrom('guidance_version as each')
        .select((max) => max.fn.max('each.version').as('version'))
        .whereRef('each.rule_id', '=', 'version.rule_id'),
    )
    .execute();

/**
 * Everything a standing of one task is derived from, or undefined when no active project
 * has such a node.
 */
async function loadTaskFacts(ex: Executor, id: string): Promise<TaskFacts | undefined> {
  const node = await ex
    .selectFrom('node')
    .innerJoin('project', 'project.key', 'node.project_key')
    .select([
      'node.id',
      'node.title',
      'node.description',
      'node.lifecycle',
      'node.type',
      'node.project_key',
      'project.guidance_number',
    ])
    .where('node.id', '=', id)
    .where('project.archived_at', 'is', null)
    .executeTakeFirst();
  if (node === undefined) {
    return undefined;
  }
  const { description, guidance_number, project_key, type, ...task } = node;
  if (type !== 'task') {
    throw notATask(id, type);
  }
  const rulesOf = await rulesOfChecks(ex, id);
  const checks = await ex
    .selectFrom('task_check')
    .selectAll()
    .where('node_id', '=', id)
    .orderBy('number', 'desc')
    .execute();
  return {
    checks: checks.map(({ node_id, ...check }) =>
      Object.assign(check, { rules: rulesOf({ node_id, number: check.number }) }),
    ),
    guidance_number,
    inForce: await loadRulesInForce(ex, project_key),
    rules: (await loadSettledRules(ex, project_key)).get(project_key) ?? [],
    task: { ...task, description: storedProse(description) },
  };
}

/**
 * How each of some tasks of a project stands, as `ex` sees them, in the order given and in
 * as many queries for many as for one.
 */
export async function loadTaskStandings(
  ex: Executor,
  dialect: StoreDialect,
  project: string,
  tasks: readonly string[],
): Promise<Map<string, Standing>> {
  const settled = await loadSettledRules(ex, project);
  const checks = await loadLatestChecks(ex, dialect, settled, tasks);
  const rules = settled.get(project) ?? [];
  return new Map(tasks.map((id) => [id, standingOf(rules, checks.get(id))]));
}

/** The texts in force before and after each change, by rule and version. */
async function textsOf(
  ex: Executor,
  dialect: StoreDialect,
  changes: readonly NetChange[],
): Promise<Map<string, RuleText>> {
  const texts = new Map<string, RuleText>();
  for (const chunk of inLists(
    changes.map(({ rule }) => rule.id),
    dialect.maxParameters,
  )) {
    for (const { rule_id, ...text } of await ex
      .selectFrom('guidance_version')
      .select(['rule_id', 'version', ...RULE_TEXT_VALUES])
      .where('rule_id', 'in', chunk)
      .execute()) {
      texts.set(`${rule_id} ${String(text.version)}`, text);
    }
  }
  return texts;
}

/** How one task stands in full, as the facts hold it. */
export async function readTaskGuidance(
  ex: Executor,
  dialect: StoreDialect,
  id: string,
  { history }: TaskReadOptions = {},
): Promise<TaskGuidanceView | undefined> {
  const facts = await loadTaskFacts(ex, id);
  if (facts === undefined) {
    return undefined;
  }
  const { checks, guidance_number, rules, task } = facts;
  const [latest] = checks;
  const { changes, edited, state } = standingOf(rules, latestOf(facts));
  const texts = await textsOf(ex, dialect, changes);
  const relations = new Map(latest?.rules.map(({ relation, rule }) => [rule, relation]));
  return {
    changes: changes.map(({ before, change, now, rule }): TaskRuleChange => {
      const was = texts.get(`${rule.id} ${String(before)}`) ?? null;
      const is = texts.get(`${rule.id} ${String(now)}`) ?? null;
      return {
        before: was,
        change,
        fields:
          was === null || is === null
            ? []
            : RULE_TEXT_VALUES.filter((field) => was[field] !== is[field]),
        kind: rule.kind,
        now: is,
        relation: relations.get(rule.id) ?? null,
        replaced_by: change === 'retired' ? replacedBy(rules, rule.id) : null,
        replaces: versionInForce(rule)?.replaces ?? null,
        rule: rule.id,
      };
    }),
    check: latest === undefined || edited ? (latest ?? null) : withoutText(latest),
    checks: checks.length,
    description: task.description,
    edited,
    exceptions: standingExceptions(facts),
    guidance_number,
    rules_in_force: countInForce(rules),
    state,
    task: task.id,
    text: textFingerprint(facts),
    title: task.title,
    ...(history === true ? { history: [...checks] } : {}),
  };
}

const withoutText = ({
  description: _description,
  title: _title,
  ...check
}: TaskCheckView): NonNullable<TaskGuidanceView['check']> => check;

/** The part of a guidance write that touches a task and its checks. */
export function createTaskCheckWriter(
  tx: Transaction<DB>,
  dialect: StoreDialect,
  caller: Caller | null,
): Pick<GuidanceWriter, 'insertTaskCheck' | 'loadTask' | 'readTask'> {
  return {
    insertTaskCheck: async (task, { rules, ...check }) => {
      await tx
        .insertInto('task_check')
        .values({ ...check, caller, node_id: task })
        .execute();
      await insertBatched(
        rules.map(({ rule, ...named }) => ({
          ...named,
          node_id: task,
          number: check.number,
          rule_id: rule,
        })),
        dialect.maxParameters,
        (chunk) => tx.insertInto('task_check_rule').values(chunk).execute(),
      );
      await tx.updateTable('node').set({ updated_at: check.at }).where('id', '=', task).execute();
    },
    loadTask: (id) => loadTaskFacts(tx, id),
    readTask: (id) => readTaskGuidance(tx, dialect, id),
  };
}

/* Export and import. */

/** Every task check, by project key, task sequence, then number. */
export async function exportTaskChecks(ex: Executor): Promise<ExportedTaskCheck[]> {
  const rulesOf = await rulesOfChecks(ex);
  const rows = await ex
    .selectFrom('task_check as read')
    .leftJoin('node', 'node.id', 'read.node_id')
    .selectAll('read')
    .orderBy('node.project_key')
    .orderBy('node.seq')
    .orderBy('read.number')
    .execute();
  return rows.map(({ node_id, ...check }) =>
    Object.assign(check, {
      rules: rulesOf({ node_id, number: check.number }),
      task: node_id,
    }),
  );
}

/** The tasks of rule rows an export has no place for, because the check they belong to is gone. */
export async function orphanTaskCheckRules(ex: Executor): Promise<string[]> {
  const rows = await ex
    .selectFrom('task_check_rule as named')
    .leftJoin('task_check as read', (on) =>
      on.onRef('read.node_id', '=', 'named.node_id').onRef('read.number', '=', 'named.number'),
    )
    .select('named.node_id')
    .distinct()
    .where('read.node_id', 'is', null)
    .orderBy('named.node_id')
    .execute();
  return rows.map(({ node_id }) => node_id);
}

/** Write imported checks, once the tasks and the rules they name are written. */
export async function insertExportedTaskChecks(
  ex: Executor,
  dialect: StoreDialect,
  checks: readonly ExportedTaskCheck[],
): Promise<void> {
  await insertBatched(
    checks.map(({ description, rules: _rules, task, ...check }) => ({
      ...check,
      description: storedProse(description),
      node_id: task,
    })),
    dialect.maxParameters,
    (chunk) => ex.insertInto('task_check').values(chunk).execute(),
  );
  await insertBatched(
    checks.flatMap(({ number, rules, task }) =>
      rules.map(({ rule, ...named }) => ({ ...named, node_id: task, number, rule_id: rule })),
    ),
    dialect.maxParameters,
    (chunk) => ex.insertInto('task_check_rule').values(chunk).execute(),
  );
}
