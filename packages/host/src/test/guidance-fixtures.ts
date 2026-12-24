import type {
  EngineChange,
  EngineCheck,
  EngineDraft,
  EngineFinding,
  EngineRule,
  EngineRuleRow,
} from '../api/guidance-queries';
import type { RuleChange, TaskGuidance } from '../lib/task-standing';

/*
 * Guidance as the Engine answers it, one record at a time. Each builder is a
 * complete, valid answer, and a test names only what it is about.
 */

const AT = new Date('2026-12-23T14:05:00.000Z');

export const finding = (over: Partial<EngineFinding> = {}): EngineFinding => ({
  answer: null,
  answer_caller: null,
  answer_reason: null,
  answer_session: null,
  answered_at: null,
  number: 1,
  text: 'It names PostgreSQL alone.',
  ...over,
});

/** A finished check that read revision 1 as intended in its one case; `finished_at: null` is one still running. */
export const check = (over: Partial<EngineCheck> = {}): EngineCheck => ({
  caller: null,
  cases:
    over.finished_at === null
      ? null
      : [{ as_intended: true, case: 'The CLI has no host', reading: 'It refuses' }],
  current: true,
  findings: [],
  finished_at: new Date('2026-12-23T14:20:00.000Z'),
  guidance_number: 1,
  harness: 't3',
  host: 'env-1',
  number: 1,
  revision: 1,
  session: 'thread-9',
  started_at: AT,
  ...over,
});

export const draft = (over: Partial<EngineDraft> = {}): EngineDraft => ({
  action: 'reword',
  applies_to: 'Every client and store',
  base_version: 1,
  created_at: AT,
  edit: 1,
  replaces: null,
  rule: 'MMR-g7',
  state: 'held',
  title: 'One board across clients',
  updated_at: AT,
  why: 'The same action has to give the same result everywhere.',
  wording: 'Each store has one owner, the host that runs it.',
  ...over,
});

/** An open change of one reworded rule that no check has read. */
export const change = (over: Partial<EngineChange> = {}): EngineChange => ({
  approved_since: [],
  checks: [],
  created_at: AT,
  drafts: [draft()],
  follow_ups: [],
  guidance_number: null,
  id: 'MMR-c1',
  lifecycle: 'open',
  outcome_reason: null,
  project_key: 'MMR',
  reason: 'The CLI becomes a client, and the host is the one owner.',
  revision: 1,
  sent_back: null,
  seq: 1,
  sessions: ['s-1'],
  settled_checks: 0,
  state: 'needs_check',
  title: 'Only a host owns a board’s store',
  updated_at: AT,
  ...over,
});

export const rule = (over: Partial<EngineRule> = {}): EngineRule => ({
  created_at: AT,
  current_version: 1,
  draft: null,
  guidance_number: 1,
  held_by: null,
  id: 'MMR-g7',
  kind: 'architecture',
  project_key: 'MMR',
  related: [],
  retired_at: null,
  seq: 7,
  sources: [],
  state: 'in_force',
  tags: [],
  updated_at: AT,
  version: {
    applies_to: 'Every client and store',
    change_id: 'MMR-c1',
    replaces: null,
    settled_at: AT,
    title: 'One board across clients',
    version: 1,
    why: 'The same action has to give the same result everywhere.',
    wording: 'Each store has one owner, either a local installation or a host.',
  },
  ...over,
});

export const ruleRow = (over: Partial<EngineRuleRow> = {}): EngineRuleRow => ({
  applies_to: 'Every client and store',
  current_version: 1,
  held_by: null,
  id: 'MMR-g7',
  kind: 'architecture',
  settled_at: AT,
  state: 'in_force',
  tags: [],
  title: 'One board across clients',
  ...over,
});

const ruleVersion = (version: number, wording: string): NonNullable<RuleChange['now']> => ({
  applies_to: 'Every importer',
  title: 'Import a file as one change',
  version,
  why: 'Half an import reads like a finished one.',
  wording,
});

/** A rule the task relied on, reworded since its check. */
export const ruleChange = (over: Partial<RuleChange> = {}): RuleChange => ({
  before: ruleVersion(1, 'Write a whole file in one transaction.'),
  change: 'reworded',
  fields: ['wording'],
  kind: 'architecture',
  now: ruleVersion(2, 'Write a whole file in one batch.'),
  relation: 'relies_on',
  replaced_by: null,
  replaces: null,
  rule: 'MMR-g1',
  ...over,
});

/** A task's latest check, by an agent. */
export const taskCheck = (): NonNullable<TaskGuidance['check']> => ({
  at: AT,
  caller: 'device:laptop',
  guidance_number: 2,
  number: 1,
  outcome: 'fits',
  reason: null,
  rules: [{ granted_in: null, relation: 'relies_on', rule: 'MMR-g1', version: 1 }],
  session: 'grooming',
});

/** An exception from a rule that stands, granted by the task's second check. */
export const taskException = (
  over: Partial<TaskGuidance['exceptions'][number]> = {},
): TaskGuidance['exceptions'][number] => ({
  at: AT,
  caller: 'console',
  check: 2,
  reason: 'The old path stays until MMR-40.',
  rule: 'MMR-g7',
  version: 1,
  ...over,
});

/** How a task stands: out of date by one reworded rule. */
export const taskGuidanceRead = (over: Partial<TaskGuidance> = {}): TaskGuidance => ({
  changes: [ruleChange()],
  check: taskCheck(),
  checks: 1,
  description: null,
  edited: false,
  exceptions: [],
  guidance_number: 3,
  rules_in_force: 5,
  state: 'outdated',
  task: 'MMR-417',
  text: '5f0c2a9be1d47730',
  title: 'Add the SQLite dialect',
  ...over,
});
