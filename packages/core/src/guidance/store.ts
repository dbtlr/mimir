import type {
  Caller,
  EngineInput,
  GuidanceChangeRow,
  GuidanceChangeView,
  GuidanceDraftAction,
  GuidanceDraftState,
  GuidanceHistory,
  GuidanceRuleKind,
  GuidanceRuleRow,
  GuidanceRuleView,
  GuidanceVersionView,
} from '@mimir/contract';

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

/** A rule's links as sets, each in the order an answer lists it. */
export type RuleLinks = Pick<GuidanceRuleView, 'related' | 'sources' | 'tags'>;

/** A history row as a write states it; the store adds the caller. */
export type NewGuidanceHistory = Pick<GuidanceHistory, 'at' | 'kind'> &
  Partial<Omit<GuidanceHistory, 'at' | 'caller' | 'kind'>>;

export type RuleReadOptions = Omit<EngineInput<'getGuidanceRule'>, 'id'>;
export type ChangeReadOptions = Omit<EngineInput<'getGuidanceChange'>, 'id'>;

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
  loadLinks: (rule: string) => Promise<RuleLinks>;
  /** The record a source id names in this project, or undefined when there is none. */
  sourceRecord: (id: string) => Promise<SourceRecord | undefined>;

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
      Pick<StoredDraft, 'action' | 'change_id' | 'rule_id'> & {
        at: string;
        base_version: number | null;
      },
  ) => Promise<void>;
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
      Pick<GuidanceChangeView, 'lifecycle' | 'outcome_reason' | 'reason' | 'revision' | 'title'>
    > & { updated_at: string },
  ) => Promise<void>;
  updateRule: (id: string, patch: { kind?: GuidanceRuleKind; updated_at: string }) => Promise<void>;
  /** Make the rule's links what `next` says, given what they are. */
  replaceLinks: (rule: string, prior: RuleLinks, next: RuleLinks) => Promise<void>;
  appendHistory: (row: NewGuidanceHistory) => Promise<void>;

  /** The change or the rule as this transaction leaves it: what the write answers. */
  readChange: (id: string) => Promise<GuidanceChangeView | undefined>;
  readRule: (id: string) => Promise<GuidanceRuleView | undefined>;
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
  listRules: (input: EngineInput<'guidanceRules'>) => Promise<GuidanceRuleRow[]>;
  listChanges: (input: EngineInput<'guidanceChanges'>) => Promise<GuidanceChangeRow[]>;
};
