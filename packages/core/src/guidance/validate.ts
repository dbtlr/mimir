import { guidanceCaseSchema, guidanceSnapshotSchema, tagRefusal } from '@mimir/contract';
import { isMember } from '@mimir/helpers';
import { z } from 'zod';

import type {
  ExportedGuidanceChange,
  ExportedGuidanceCheck,
  ExportedGuidanceRule,
  ExportedGuidanceSource,
  StoreExport,
} from '../export';
import { parseChangeRef, parseIdentity, parseRuleRef } from '../ids';
import { isCanonicalInstant } from '../time';

/** One broken rule, worded to follow the id of the record it is about. */
export type GuidanceFault = {
  /** The rule, the change, or the project, or `guidance` for a log row that names none. */
  id: string;
  message: string;
  table:
    | 'guidance_change'
    | 'guidance_check'
    | 'guidance_follow_up'
    | 'guidance_history'
    | 'guidance_relation'
    | 'guidance_rule'
    | 'project';
};

/** The guidance collections, with the fields of the records they reference. */
export type GuidanceRecords = Pick<
  StoreExport,
  'guidance_changes' | 'guidance_history' | 'guidance_relations' | 'guidance_rules'
> & {
  projects: readonly { guidance_number: number; key: string }[];
  nodes: readonly { id: string; type: string; project_id: string }[];
  artifacts: readonly { id: string; project_key: string }[];
  seeds: readonly { id: string }[];
};

type Draft = ExportedGuidanceChange['drafts'][number];
type Fail = (message: string) => void;

const TEXT_FIELDS = ['title', 'wording', 'applies_to', 'why'] as const;

/** Every record a guidance row can name, by id, and who holds or retires each rule. */
type Board = {
  artifacts: ReadonlyMap<string, { project_key: string }>;
  changes: ReadonlyMap<string, ExportedGuidanceChange>;
  drafted: ReadonlySet<string>;
  nodes: ReadonlyMap<string, { type: string; project_key: string }>;
  /** Each project's guidance number, by its key. */
  projects: ReadonlyMap<string, number>;
  rules: ReadonlyMap<string, ExportedGuidanceRule>;
  seeds: ReadonlySet<string>;
};

function boardOf(records: GuidanceRecords): Board {
  return {
    artifacts: new Map(records.artifacts.map((row) => [row.id, row])),
    changes: new Map(records.guidance_changes.map((row) => [row.id, row])),
    drafted: new Set(records.guidance_changes.flatMap((row) => row.drafts.map(({ rule }) => rule))),
    nodes: new Map(
      records.nodes.map((row) => [row.id, { project_key: row.project_id, type: row.type }]),
    ),
    projects: new Map(records.projects.map((row) => [row.key, row.guidance_number])),
    rules: new Map(records.guidance_rules.map((row) => [row.id, row])),
    seeds: new Set(records.seeds.map(({ id }) => id)),
  };
}

/** Why `record` cannot be named from `project`, or null when it can. */
function outOfReach(record: { project_key: string } | undefined, project: string): string | null {
  if (record === undefined) {
    return 'is missing';
  }
  return record.project_key === project ? null : 'is in another project';
}

function checkIdentity(
  row: { id: string; project_key: string; seq: number },
  parse: typeof parseRuleRef,
  { projects }: Board,
  fail: Fail,
): void {
  const ref = parse(row.id);
  if (ref?.key !== row.project_key || ref.seq !== row.seq) {
    fail('identity disagrees with project or seq');
  }
  if (!projects.has(row.project_key)) {
    fail(`names project ${row.project_key}, which is missing`);
  }
}

function checkInstants<Field extends string>(
  row: Record<Field, string | null>,
  fields: readonly Field[],
  fail: Fail,
): void {
  for (const field of fields) {
    if (row[field] !== null && !isCanonicalInstant(row[field])) {
      fail(`${field} is not a canonical UTC instant`);
    }
  }
}

/** A null is not blank text: whether one is allowed is a rule of its own. */
function checkText<Field extends string>(
  row: Record<Field, string | null>,
  fields: readonly Field[],
  fail: Fail,
): void {
  for (const field of fields) {
    if (row[field]?.trim() === '') {
      fail(`${field} is blank`);
    }
  }
}

/** The rule `replaces` names when it is another rule of the project, having said why when it is not. */
function replacedRule(
  row: { replaces: string | null },
  own: { project: string; rule: string },
  { rules }: Board,
  fail: Fail,
): ExportedGuidanceRule | undefined {
  if (row.replaces === null) {
    return undefined;
  }
  if (row.replaces === own.rule) {
    fail('replaces its own rule');
    return undefined;
  }
  const rule = rules.get(row.replaces);
  const fault = outOfReach(rule, own.project);
  if (fault !== null) {
    fail(`replaces ${row.replaces}, which ${fault}`);
    return undefined;
  }
  return rule;
}

/** Whether numbers given in any order count up from 1 without a gap. */
const countsUp = (numbers: readonly number[]): boolean =>
  numbers.toSorted((a, b) => a - b).every((number, index) => number === index + 1);

function checkVersions(rule: ExportedGuidanceRule, board: Board, fail: Fail): void {
  if (!countsUp(rule.versions.map(({ version }) => version))) {
    fail('versions do not count up from 1 without a gap');
  }
  for (const version of rule.versions) {
    const failVersion: Fail = (message) => {
      fail(`v${String(version.version)} ${message}`);
    };
    checkText(version, TEXT_FIELDS, failVersion);
    checkInstants(version, ['settled_at'], failVersion);
    const change = board.changes.get(version.change_id);
    const fault = outOfReach(change, rule.project_key);
    if (fault !== null) {
      failVersion(`names change ${version.change_id}, which ${fault}`);
    } else if (change !== undefined && change.lifecycle !== 'approved') {
      failVersion(`was settled by ${change.id}, which is ${change.lifecycle}`);
    }
    const own = { project: rule.project_key, rule: rule.id };
    const replaced = replacedRule(version, own, board, failVersion);
    if (replaced?.retired_at === null) {
      failVersion(`replaces ${replaced.id}, which is not retired`);
    }
  }
}

/** Why `id` cannot be named as a task of `project`, or null when it can. */
function taskFault(id: string, project: string, { nodes }: Board): string | null {
  const node = nodes.get(id);
  const fault = outOfReach(node, project);
  if (fault !== null) {
    return fault;
  }
  return node?.type === 'task' ? null : `is a ${String(node?.type)}, not a task`;
}

function sourceFault(
  { artifact, task }: ExportedGuidanceSource,
  project: string,
  board: Board,
): string | null {
  if ((task === null) === (artifact === null)) {
    return 'a source must name exactly one of a task and an artifact';
  }
  if (artifact !== null) {
    const fault = outOfReach(board.artifacts.get(artifact), project);
    return fault === null ? null : `source ${artifact} ${fault}`;
  }
  const fault = taskFault(task ?? '', project, board);
  return fault === null ? null : `source ${String(task)} ${fault}`;
}

function checkRule(rule: ExportedGuidanceRule, board: Board, fail: Fail): void {
  checkIdentity(rule, parseRuleRef, board, fail);
  checkInstants(rule, ['created_at', 'updated_at', 'retired_at'], fail);
  if (rule.versions.length === 0) {
    if (rule.retired_at !== null) {
      fail('is retired but has no version');
    } else if (!board.drafted.has(rule.id)) {
      fail('has no version and no draft');
    }
  }
  checkVersions(rule, board, fail);
  for (const tag of rule.tags) {
    const refusal = tagRefusal(tag);
    if (refusal !== undefined) {
      fail(refusal);
    }
  }
  const named = new Set<string>();
  for (const source of rule.sources) {
    const fault = sourceFault(source, rule.project_key, board);
    const id = source.task ?? source.artifact ?? '';
    if (fault !== null) {
      fail(fault);
    } else if (named.has(id)) {
      fail(`source ${id} is named twice`);
    }
    named.add(id);
  }
}

/** Whether a draft carries what its action takes: a base for all but an add, text for all but a retirement. */
function checkAction(draft: Draft, fail: Fail): void {
  const { action } = draft;
  if ((action === 'add') !== (draft.base_version === null)) {
    fail(`has a base_version that disagrees with ${action}`);
  }
  const wrong =
    action === 'retire'
      ? [...TEXT_FIELDS, 'replaces' as const].some((field) => draft[field] !== null)
      : TEXT_FIELDS.some((field) => draft[field] === null);
  if (wrong) {
    fail(`has text that disagrees with ${action}`);
  }
}

/** Whether a draft fits the rule it is of. Only a held one must fit the rule as it stands now. */
function checkBase(draft: Draft, rule: ExportedGuidanceRule, held: boolean, fail: Fail): void {
  const { action, base_version: base } = draft;
  const current = Math.max(0, ...rule.versions.map(({ version }) => version));
  if (held && rule.retired_at !== null) {
    fail('is held, but the rule is retired');
  } else if (held && action === 'add' && current > 0) {
    fail('adds a rule that has a version');
  }
  if (base === null || action === 'add') {
    return;
  }
  if (held && current > 0 && base !== current) {
    fail(`is based on v${String(base)}, but v${String(current)} is current`);
  } else if (!rule.versions.some(({ version }) => version === base)) {
    fail(`is based on v${String(base)}, which is missing`);
  }
}

function checkDraft(
  draft: Draft,
  change: ExportedGuidanceChange,
  board: Board,
  heldRules: Set<string>,
  fail: Fail,
): void {
  const open = change.lifecycle === 'open';
  checkAction(draft, fail);
  checkText(draft, TEXT_FIELDS, fail);
  checkInstants(draft, ['created_at', 'updated_at'], fail);
  if (draft.state === 'held') {
    if (!open) {
      fail(`is held, but the change is ${change.lifecycle}`);
    }
    if (heldRules.has(draft.rule)) {
      fail('is a second held draft of the rule');
    }
    heldRules.add(draft.rule);
  } else if (draft.state === 'closed' && open) {
    fail('is closed, but the change is open');
  }
  const held = open && draft.state === 'held';
  const rule = board.rules.get(draft.rule);
  const fault = outOfReach(rule, change.project_key);
  if (fault !== null) {
    fail(`names rule ${draft.rule}, which ${fault}`);
  } else if (rule !== undefined) {
    checkBase(draft, rule, held, fail);
  }
  if (draft.action === 'retire') {
    return;
  }
  const own = { project: change.project_key, rule: draft.rule };
  const replaced = replacedRule(draft, own, board, fail);
  // A draft that was let go keeps what it said, even of a rule that stayed in force.
  if (held && replaced?.retired_at === null) {
    const retiring = change.drafts.some(
      (beside) =>
        beside.rule === replaced.id && beside.action === 'retire' && beside.state === 'held',
    );
    if (!retiring) {
      fail(`replaces ${replaced.id}, which is neither retired nor retired by this change`);
    }
  }
}

function checkChange(
  change: ExportedGuidanceChange,
  board: Board,
  heldRules: Set<string>,
  fail: Fail,
): void {
  const { drafts, lifecycle, outcome_reason } = change;
  checkIdentity(change, parseChangeRef, board, fail);
  checkText(change, ['title', 'reason'], fail);
  checkInstants(change, ['created_at', 'updated_at'], fail);
  // An approval may give a reason; the other three lifecycles leave no choice.
  if (lifecycle !== 'approved') {
    if ((lifecycle === 'open') !== (outcome_reason === null)) {
      fail(`has an outcome_reason that disagrees with ${lifecycle}`);
    } else {
      checkText(change, ['outcome_reason'], fail);
    }
  }
  if ((lifecycle === 'approved') !== (change.guidance_number !== null)) {
    fail(
      change.guidance_number === null
        ? 'is approved but has no guidance number'
        : `has guidance number ${String(change.guidance_number)}, but is ${lifecycle}`,
    );
  }
  if (lifecycle === 'open' && !drafts.some(({ state }) => state === 'held')) {
    fail('is open but holds no draft');
  }
  for (const draft of drafts) {
    checkDraft(draft, change, board, heldRules, (message) => {
      fail(`draft of ${draft.rule} ${message}`);
    });
  }
}

const casesSchema = z.array(guidanceCaseSchema).nullable();

type Finding = ExportedGuidanceCheck['findings'][number];

function checkFinding(finding: Finding, fixable: boolean, fail: Fail): void {
  const { answer, answer_reason } = finding;
  checkText(finding, ['text', 'answer_reason'], fail);
  checkInstants(finding, ['answered_at'], fail);
  if ((answer === null) !== (finding.answered_at === null)) {
    fail('has an answer that disagrees with answered_at');
  }
  if (answer === 'left_open' && answer_reason === null) {
    fail('is left open with no reason');
  }
  if (answer === 'fixed' && !fixable) {
    fail("is fixed, but the check read the change's present revision");
  }
  if (
    answer === null &&
    [answer_reason, finding.answer_session, finding.answer_caller].some((field) => field !== null)
  ) {
    fail('says who answered it or why, but has no answer');
  }
}

/** Whether a check carries what a finished or an unfinished one can. */
function checkCheck(
  check: ExportedGuidanceCheck,
  change: ExportedGuidanceChange,
  { projects }: Board,
  fail: Fail,
): void {
  // A stored value no schema reads is a fault of its own, and nothing else can be read off it.
  if (
    !casesSchema.safeParse(check.cases).success ||
    !guidanceSnapshotSchema.safeParse(check.snapshot).success
  ) {
    fail('has cases or a snapshot that cannot be read');
    return;
  }
  const { cases, findings, finished_at } = check;
  checkText(check, ['session', 'harness', 'host'], fail);
  checkInstants(check, ['started_at', 'finished_at'], fail);
  if (check.revision > change.revision) {
    fail(`read revision ${String(check.revision)}, which the change has not reached`);
  }
  const latest = projects.get(change.project_key);
  if (latest !== undefined && check.guidance_number > latest) {
    fail(
      `names guidance number ${String(check.guidance_number)}, which the project has not reached`,
    );
  }
  if (finished_at === null) {
    if (cases !== null || findings.length > 0) {
      fail('is not finished, but has cases or findings');
    }
    return;
  }
  if (cases === null || cases.length === 0) {
    fail('is finished with no cases');
  }
  for (const tried of cases ?? []) {
    checkText(tried, ['case', 'reading'], fail);
  }
  if (findings.length === 0 && (cases ?? []).some(({ as_intended }) => !as_intended)) {
    fail('has a case not read as intended, but no finding');
  }
  if (!countsUp(findings.map(({ number }) => number))) {
    fail('findings do not count up from 1 without a gap');
  }
  for (const finding of findings) {
    checkFinding(finding, check.revision < change.revision, (message) => {
      fail(`finding ${String(finding.number)} ${message}`);
    });
  }
}

function checkChecks(change: ExportedGuidanceChange, board: Board, fail: Fail): void {
  if (!countsUp(change.checks.map(({ number }) => number))) {
    fail('checks do not count up from 1 without a gap');
  }
  for (const check of change.checks) {
    checkCheck(check, change, board, (message) => {
      fail(`check ${String(check.number)} ${message}`);
    });
  }
}

/** Why a change cannot link `id`, or null when it can. */
function followUpFault(id: string, project: string, board: Board): string | null {
  const kind = parseIdentity(id)?.kind;
  if (kind === 'node') {
    return taskFault(id, project, board);
  }
  if (kind === 'seed') {
    return board.seeds.has(id) ? null : 'is missing';
  }
  return 'is neither a task nor a seed';
}

function checkFollowUps(change: ExportedGuidanceChange, board: Board, fail: Fail): void {
  for (const [index, id] of change.follow_ups.entries()) {
    const fault = followUpFault(id, change.project_key, board);
    if (fault !== null) {
      fail(`follow-up ${id} ${fault}`);
    } else if (change.follow_ups.indexOf(id) !== index) {
      fail(`follow-up ${id} is named twice`);
    }
  }
}

/** Each project's approved changes are numbered from 1 to its own guidance number. */
function checkApprovals(
  changes: readonly ExportedGuidanceChange[],
  { projects }: Board,
  failOn: (id: string) => Fail,
): void {
  const numbers = Map.groupBy(
    changes.filter(({ guidance_number }) => guidance_number !== null),
    ({ project_key }) => project_key,
  );
  for (const [key, latest] of projects) {
    const approved = (numbers.get(key) ?? []).flatMap(
      ({ guidance_number }) => guidance_number ?? [],
    );
    if (approved.length !== latest || !countsUp(approved)) {
      failOn(key)(
        `has guidance number ${String(latest)}, but its approved changes are not numbered from 1 to it`,
      );
    }
  }
}

const sequenceOf = (id: string): number => parseRuleRef(id)?.seq ?? 0;

function checkRelations(
  pairs: StoreExport['guidance_relations'],
  { rules }: Board,
  failOn: (id: string) => Fail,
): void {
  const seen = new Set<string>();
  for (const { related_id, rule_id } of pairs) {
    const fail = failOn(rule_id);
    const rule = rules.get(rule_id);
    if (rule === undefined) {
      fail(`is missing, but is related to ${related_id}`);
      continue;
    }
    const fault = outOfReach(rules.get(related_id), rule.project_key);
    if (fault !== null) {
      fail(`is related to ${related_id}, which ${fault}`);
    } else if (sequenceOf(rule_id) >= sequenceOf(related_id)) {
      fail(`is related to ${related_id}, but the lower sequence comes first`);
    }
    const pair = JSON.stringify([rule_id, related_id]);
    if (seen.has(pair)) {
      fail(`is related to ${related_id} twice`);
    }
    seen.add(pair);
  }
}

function checkHistory(
  history: StoreExport['guidance_history'],
  { changes, rules }: Board,
  failOn: (id: string) => Fail,
): void {
  for (const [index, row] of history.entries()) {
    const { change_id, rule_id } = row;
    const fail: Fail = (message) => {
      failOn(change_id ?? rule_id ?? 'guidance')(`history row ${String(index + 1)} ${message}`);
    };
    checkInstants(row, ['at'], fail);
    if (change_id === null && rule_id === null) {
      fail('names no change and no rule');
    }
    const change = change_id === null ? undefined : changes.get(change_id);
    if (change_id !== null && change === undefined) {
      fail(`names change ${change_id}, which is missing`);
    }
    if (row.kind === 'sent_back') {
      const checks = (change?.checks ?? []).map(({ number }) => String(number));
      if (!isMember(row.to_value ?? '', checks)) {
        fail(`sent back check ${String(row.to_value)}, which the change does not have`);
      }
    }
    if (rule_id !== null) {
      const rule = rules.get(rule_id);
      const fault = outOfReach(rule, change?.project_key ?? rule?.project_key ?? '');
      if (fault !== null) {
        fail(`names rule ${rule_id}, which ${fault}`);
      }
    }
  }
}

/**
 * Every way stored or imported guidance breaks its contract
 * (docs/schema/transfer.md, versions 21 to 23): import refuses what this finds, and
 * doctor reports it. An approved change with no check is not a fault.
 */
export function guidanceFaults(records: GuidanceRecords): GuidanceFault[] {
  const faults: GuidanceFault[] = [];
  const failIn =
    (table: GuidanceFault['table']) =>
    (id: string): Fail =>
    (message) => {
      faults.push({ id, message, table });
    };
  const board = boardOf(records);
  for (const rule of records.guidance_rules) {
    checkRule(rule, board, failIn('guidance_rule')(rule.id));
  }
  const heldRules = new Set<string>();
  for (const change of records.guidance_changes) {
    checkChange(change, board, heldRules, failIn('guidance_change')(change.id));
    checkChecks(change, board, failIn('guidance_check')(change.id));
    checkFollowUps(change, board, failIn('guidance_follow_up')(change.id));
  }
  checkApprovals(records.guidance_changes, board, failIn('project'));
  checkRelations(records.guidance_relations, board, failIn('guidance_relation'));
  checkHistory(records.guidance_history, board, failIn('guidance_history'));
  return faults;
}
