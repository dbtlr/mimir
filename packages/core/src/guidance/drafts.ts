import type { GuidanceDraftAction, GuidanceDraftInput, GuidanceRuleKind } from '@mimir/contract';

import { requireText } from '../engine-input';
import { invariant, validation } from '../errors';
import { refuseExcessMarkdown } from '../mutations/data';
import {
  closedToAdd,
  notHeld,
  proposedRule,
  retiredRule,
  staleBase,
  staleEdit,
  unnamedBase,
  unnamedEdit,
  unusedBase,
} from './refusals';
import type { DraftText, StoredDraft, StoredRule } from './store';

/** The text a draft proposes, and what it does with it. */
export type DraftContent = DraftText & { action: GuidanceDraftAction };

/** What one draft input asks of a change, once checked against the stored rule. */
export type DraftPlan =
  /** Nothing differs from the draft held. */
  | { kind: 'nothing' }
  /** The rule joins the change. */
  | { kind: 'join'; content: DraftContent; base_version: number | null }
  /** The held draft takes a new edit. */
  | { kind: 'save'; content: DraftContent; prior: StoredDraft };

const TEXT_FIELDS = ['title', 'wording', 'applies_to', 'why'] as const;
/** What belongs to the rule, not to a draft of it. */
const RULE_FIELDS = ['kind', 'tags', 'related', 'sources'] as const;

type Text = {
  applies_to: string;
  replaces: string | null;
  title: string;
  why: string;
  wording: string;
};

/** A title is nonblank and one line. */
export function requireTitle(title: string): void {
  requireText(title, 'title');
  if (/[\r\n]/.test(title)) {
    throw validation('title must be one line', 'put the rest in the wording or the reason');
  }
}

/** Refuse a draft's text unless every field is nonblank and the title is one line. */
function checkedText(action: 'add' | 'reword', text: Text): DraftContent {
  requireTitle(text.title);
  requireText(text.wording, 'wording');
  refuseExcessMarkdown(text.wording, 'wording');
  requireText(text.applies_to, 'applies_to');
  requireText(text.why, 'why');
  return { action, ...text };
}

/** A new rule's first draft: every field is the caller's to give. */
export function newRule(input: GuidanceDraftInput): {
  content: DraftContent;
  kind: GuidanceRuleKind;
} {
  const { applies_to, kind, replaces = null, title, why, wording } = input;
  if (input.action !== 'add') {
    throw validation(
      'the draft names no rule',
      'name the rule to reword or retire, or pass action add for a new one',
    );
  }
  if (input.edit !== undefined) {
    throw validation('a new rule has no draft to save over', 'leave out edit, or name the rule');
  }
  if (input.base_version !== undefined) {
    throw unusedBase('a new rule');
  }
  if (
    kind === undefined ||
    title === undefined ||
    wording === undefined ||
    applies_to === undefined ||
    why === undefined
  ) {
    const missing = (['kind', ...TEXT_FIELDS] as const).filter(
      (field) => input[field] === undefined,
    );
    throw validation(`a new rule needs ${missing.join(', ')}`, 'give each one some text');
  }
  return { content: checkedText('add', { applies_to, replaces, title, why, wording }), kind };
}

/** The text of a version or an earlier draft with the fields the input gives over it. */
function reworded(
  action: 'add' | 'reword',
  from: DraftText,
  input: GuidanceDraftInput,
): DraftContent {
  return checkedText(action, {
    applies_to: input.applies_to ?? from.applies_to ?? '',
    replaces: input.replaces === undefined ? from.replaces : input.replaces,
    title: input.title ?? from.title ?? '',
    why: input.why ?? from.why ?? '',
    wording: input.wording ?? from.wording ?? '',
  });
}

const RETIREMENT: DraftContent = {
  action: 'retire',
  applies_to: null,
  replaces: null,
  title: null,
  why: null,
  wording: null,
};

const same = (a: DraftContent, b: DraftContent): boolean =>
  (['action', 'replaces', ...TEXT_FIELDS] as const).every((field) => a[field] === b[field]);

/** A retirement takes no text: it proposes that the rule stop, not what it says. */
function refuseTextOnRetire(input: GuidanceDraftInput): void {
  const given = (['replaces', ...TEXT_FIELDS] as const).filter(
    (field) => input[field] !== undefined,
  );
  if (given.length > 0) {
    throw validation(
      `a draft that retires its rule takes no ${given.join(', ')}`,
      'leave them out, or pass action reword',
    );
  }
}

/** The action an input may take on a rule in this state; undefined when it names none. */
function refuseWrongState(rule: StoredRule, action: GuidanceDraftAction | undefined): void {
  if (rule.retired_at !== null) {
    throw retiredRule(rule.id);
  }
  if (rule.current === null && (action === 'reword' || action === 'retire')) {
    throw proposedRule(rule.id, action);
  }
  if (rule.current !== null && action === 'add') {
    throw closedToAdd(rule.id);
  }
}

/** What a draft of a stored rule comes to, or the refusal it gets. The rule is free or `change`'s. */
export function planDraft(change: string, rule: StoredRule, input: GuidanceDraftInput): DraftPlan {
  refuseWrongState(rule, input.action);
  const owned = RULE_FIELDS.filter((field) => input[field] !== undefined);
  if (owned.length > 0) {
    throw validation(
      `a draft of ${rule.id} cannot change its ${owned.join(', ')}`,
      'edit the rule itself; its kind, tags, and links are not part of a draft',
    );
  }
  return rule.holder === null || rule.draft === null
    ? planJoin(change, rule, input)
    : planSave(rule.draft, rule, input);
}

/** The version a joining draft is made over: the one in force, which its author must have read. */
function baseOf({ current, id }: StoredRule, named: number | undefined): number | null {
  if (current === null) {
    if (named !== undefined) {
      throw unusedBase(`${id} is proposed, so a draft of it`);
    }
    return null;
  }
  if (named === undefined) {
    throw unnamedBase(id, current);
  }
  if (named !== current.version) {
    throw staleBase(id, current, named);
  }
  return named;
}

function planJoin(change: string, rule: StoredRule, input: GuidanceDraftInput): DraftPlan {
  const { action } = input;
  if (input.edit !== undefined) {
    throw notHeld(rule.id, change, 'leave out edit to draft it here');
  }
  if (action === undefined) {
    throw notHeld(rule.id, change, 'pass an action to draft it here');
  }
  const base_version = baseOf(rule, input.base_version);
  if (action === 'retire') {
    refuseTextOnRetire(input);
    return { base_version, content: RETIREMENT, kind: 'join' };
  }
  const from = rule.current ?? rule.draft;
  if (from === null) {
    throw invariant(`${rule.id} has no version and no draft`, 'restore the rule from a backup');
  }
  return { base_version, content: reworded(action, from, input), kind: 'join' };
}

function planSave(prior: StoredDraft, rule: StoredRule, input: GuidanceDraftInput): DraftPlan {
  if (input.edit === undefined) {
    throw unnamedEdit(prior);
  }
  if (input.edit !== prior.edit) {
    throw staleEdit(prior, input.edit);
  }
  if (input.base_version !== undefined) {
    throw unusedBase(`a save over the draft of ${rule.id}`);
  }
  const action = input.action ?? prior.action;
  if (action === 'retire') {
    refuseTextOnRetire(input);
    return prior.action === 'retire'
      ? { kind: 'nothing' }
      : { content: RETIREMENT, kind: 'save', prior };
  }
  // A retirement has no text to keep, so a reword of it starts from the version in force.
  const from = prior.action === 'retire' ? rule.current : prior;
  const content = reworded(action, from ?? prior, input);
  return same(content, prior) ? { kind: 'nothing' } : { content, kind: 'save', prior };
}
