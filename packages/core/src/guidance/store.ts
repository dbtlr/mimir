import type {
  AwaitingGuidanceChange,
  Caller,
  EngineInput,
  GuidanceChangeRow,
  GuidanceChangeView,
  GuidanceDraftAction,
  GuidanceCase,
  GuidanceDraftState,
  GuidanceFindingAnswer,
  GuidanceHistory,
  GuidanceRuleKind,
  GuidanceRulesView,
  GuidanceRuleView,
  GuidanceSearchHit,
  GuidanceSearchView,
  GuidanceSnapshot,
  GuidanceVersionView,
  Lifecycle,
  TaskCheckView,
  TaskRuleChange,
  TaskGuidanceView,
} from '@mimir/contract';

import type { ChangeLogRow } from './changed-since';
import type { CheckFacts, Standing } from './state';
import type { SettledRule } from './task-standing';

/** What a draft proposes. A `retire` draft carries no text and no `replaces`. */
export type DraftText = {
  applies_to: string | null;
  replaces: string | null;
  title: string | null;
  why: string | null;
  wording: string | null;
};

export type StoredDraft = DraftText & {
  id: number;
  action: GuidanceDraftAction;
  /** The version in force when it was drafted; null for a rule that has none. */
  base_version: number | null;
  change_id: string;
  edit: number;
  rule_id: string;
  state: GuidanceDraftState;
};

/** A rule with what a write decides by: its version in force, its latest draft, and its holder. */
export type StoredRule = {
  id: string;
  kind: GuidanceRuleKind;
  retired_at: string | null;
  /** The highest settled version, or null while the rule is proposed. */
  current: GuidanceVersionView | null;
  /** The newest draft in any state, which is the held one while a change holds the rule. */
  draft: StoredDraft | null;
  /** The open change that holds the rule. */
  holder: { created_at: string; id: string } | null;
};

export type StoredChange = Pick<
  GuidanceChangeView,
  'id' | 'lifecycle' | 'reason' | 'revision' | 'title'
>;

/** A check as a write decides by it, without what it read or tried. */
export type StoredCheck = Omit<CheckFacts, 'findings'> & {
  /** Who started it, as the host verified them. */
  caller: string | null;
  session: string;
  findings: { answered_at: string | null; number: number }[];
};
/** Where a change stands, with the checks that say so in number order. */
export type StoredStanding = Omit<Standing, 'checks'> & { checks: StoredCheck[] };

/** A rule's links as sets, each in the order an answer lists it. */
export type RuleLinks = Pick<GuidanceRuleView, 'related' | 'sources' | 'tags'>;

/** A history row as a write states it; the store adds the caller. */
export type NewGuidanceHistory = Pick<GuidanceHistory, 'at' | 'kind'> &
  Partial<Omit<GuidanceHistory, 'at' | 'caller' | 'kind'>>;

/** A search of one project's rules: the version in force of each, or only the text that is not. */
export type RuleSearch = {
  project: string;
  history: boolean;
  terms: string[];
  words: string[];
  limit: number;
};
/** Hits as the store finds them: `body` is the text a snippet is cut from. */
export type FoundRules = Omit<GuidanceSearchView, 'hits'> & {
  hits: (Omit<GuidanceSearchHit, 'snippet'> & { body: string })[];
};

export type RuleReadOptions = Omit<EngineInput<'getGuidanceRule'>, 'id'>;
export type ChangeReadOptions = Omit<EngineInput<'getGuidanceChange'>, 'id'>;
/** A settled version of a rule, with its words. */
export type RuleText = NonNullable<TaskRuleChange['now']>;

export type TaskReadOptions = Omit<EngineInput<'taskGuidance'>, 'id'>;

/** Everything one task's standing is derived from, and every check of it. */
export type TaskFacts = {
  /** The title and description are as a read returns them. */
  task: { id: string; title: string; description: string | null; lifecycle: Lifecycle | null };
  guidance_number: number;
  /** The rules of the project that have a version, in the order a list has. */
  rules: readonly SettledRule[];
  /** The words of the rules in force. */
  inForce: readonly (RuleText & { rule: string })[];
  /** Newest first, each with the text it read. */
  checks: readonly TaskCheckView[];
};

/** What a source id names: a task or an artifact is one, another node type is not. */
export type SourceRecord = 'artifact' | 'initiative' | 'phase' | 'task';

/**
 * The write scope of the guidance verbs: reads and row writes inside one
 * transaction on one active board. The rules are the verbs' own.
 */
export type GuidanceWriter = {
  loadRule: (id: string) => Promise<StoredRule | undefined>;
  loadChange: (id: string) => Promise<StoredChange | undefined>;
  /** The drafts the change holds, in the order their rules joined. */
  heldDrafts: (change: string) => Promise<StoredDraft[]>;
  /** The change's checks, and the last one the operator's latest send-back ended. */
  loadStanding: (change: StoredChange) => Promise<StoredStanding>;
  /** The change's own log, in the order it was written. */
  loadLog: (change: string) => Promise<ChangeLogRow[]>;
  /** The distinct sessions that edited the change. */
  editingSessions: (change: string) => Promise<string[]>;
  loadLinks: (rule: string) => Promise<RuleLinks>;
  /**
   * Link and unlink the work a change calls for, refusing an id it cannot, and
   * return every linked id before and after.
   */
  editFollowUps: (
    change: string,
    links: { follow: readonly string[]; unfollow: readonly string[] },
  ) => Promise<{ after: string[]; before: string[] }>;
  /** The record a source id names in this project, or undefined when there is none. */
  sourceRecord: (id: string) => Promise<SourceRecord | undefined>;
  /** Refuses a container; undefined when there is no such node. */
  loadTask: (id: string) => Promise<TaskFacts | undefined>;
  /** Record a check with the rules it names, and stamp its task. */
  insertTaskCheck: (task: string, check: Omit<TaskCheckView, 'caller'>) => Promise<void>;

  /** Allocate the next change id and insert the change, open at revision 1. */
  insertChange: (row: { at: string; reason: string; title: string }) => Promise<string>;
  /** Allocate the next rule id and insert the rule. */
  insertRule: (row: { at: string; kind: GuidanceRuleKind }) => Promise<string>;
  /**
   * Hold a rule in a change, at edit 1, or at one past the last edit of a draft of
   * it the change let go, so no save made over that draft matches this one.
   */
  insertDraft: (
    row: DraftText &
      Pick<StoredDraft, 'action' | 'base_version' | 'change_id' | 'rule_id'> & { at: string },
  ) => Promise<void>;
  /** Start a check under the project's present guidance number. */
  insertCheck: (row: {
    at: string;
    change_id: string;
    harness: string | null;
    host: string | null;
    number: number;
    revision: number;
    session: string;
    snapshot: GuidanceSnapshot;
  }) => Promise<void>;
  /** Record what a check tried and found; its findings count up from 1. */
  finishCheck: (row: {
    at: string;
    cases: GuidanceCase[];
    change_id: string;
    findings: string[];
    number: number;
  }) => Promise<void>;
  answerFinding: (row: {
    answer: GuidanceFindingAnswer;
    at: string;
    change_id: string;
    check: number;
    finding: number;
    reason: string | null;
    session: string | null;
  }) => Promise<void>;
  /** Put a draft's text in force as its rule's next version. */
  insertVersion: (row: GuidanceVersionView & { rule_id: string }) => Promise<void>;
  /** Move the project's guidance number on by one, and return it. */
  nextGuidanceNumber: () => Promise<number>;
  saveDraft: (
    id: number,
    row: DraftText & Pick<StoredDraft, 'action' | 'edit'> & { at: string },
  ) => Promise<void>;
  /** Free one rule, keeping its draft. */
  removeDraft: (id: number) => Promise<void>;
  /** Free every rule the change holds, keeping its drafts, and stamp each rule. */
  closeDrafts: (change: string, at: string) => Promise<void>;
  updateChange: (
    id: string,
    patch: Partial<
      Pick<
        GuidanceChangeView,
        'guidance_number' | 'lifecycle' | 'outcome_reason' | 'reason' | 'revision' | 'title'
      >
    > & { updated_at: string },
  ) => Promise<void>;
  updateRule: (
    id: string,
    patch: { kind?: GuidanceRuleKind; retired_at?: string; updated_at: string },
  ) => Promise<void>;
  /** Make the rule's links what `next` says, given what they are. */
  replaceLinks: (rule: string, prior: RuleLinks, next: RuleLinks) => Promise<void>;
  appendHistory: (row: NewGuidanceHistory) => Promise<void>;

  /** The change or the rule as this transaction leaves it: what the write answers. */
  readChange: (id: string) => Promise<GuidanceChangeView | undefined>;
  readRule: (id: string) => Promise<GuidanceRuleView | undefined>;
  readTask: (id: string) => Promise<TaskGuidanceView | undefined>;
};

export type GuidanceStore = {
  /** Whose writes this store stamps, which decides whether a write must name a session. */
  readonly caller: Caller | null;
  /** Run `fn` in one transaction that opens a change on an active board. */
  open: <T>(project: string, fn: (writer: GuidanceWriter) => Promise<T>) => Promise<T>;
  /**
   * Run `fn` in one transaction on the board of the rule or change `id` names. An
   * id in an archived or unknown project is `not_found`, as it is to a read.
   */
  write: <T>(
    ref: { id: string; project: string },
    fn: (writer: GuidanceWriter) => Promise<T>,
  ) => Promise<T>;
  /** Undefined when the rule does not exist or its project is archived. */
  readRule: (id: string, options?: RuleReadOptions) => Promise<GuidanceRuleView | undefined>;
  /** Undefined when the change does not exist or its project is archived. */
  readChange: (id: string, options?: ChangeReadOptions) => Promise<GuidanceChangeView | undefined>;
  /** How a task stands. Undefined when there is none or its project is archived. */
  readTask: (id: string, options?: TaskReadOptions) => Promise<TaskGuidanceView | undefined>;
  listRules: (input: EngineInput<'guidanceRules'>) => Promise<GuidanceRulesView>;
  searchRules: (search: RuleSearch) => Promise<FoundRules>;
  listChanges: (input: EngineInput<'guidanceChanges'>) => Promise<GuidanceChangeRow[]>;
  /** The changes on every active board that await the operator's ruling. */
  listAwaiting: () => Promise<AwaitingGuidanceChange[]>;
};
