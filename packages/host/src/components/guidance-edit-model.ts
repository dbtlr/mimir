import type { GuidanceDraftInput } from '@mimir/contract';
import { isBlankText } from '@mimir/helpers';

import type { EngineRule, EngineRuleVersion } from '../api/guidance-queries';

/*
 * What a guidance sheet holds while the operator writes, and what its Save
 * sends. The sheet keeps the text it opened on beside the text typed, so a
 * save names the draft it was made over and never replaces newer text the
 * operator has not seen.
 */

/** The picker's choice that opens a change; every other choice is an open change's id. */
export const NEW_CHANGE = 'new';

/** A rule's own words. */
export type RuleText = { applies_to: string; title: string; why: string; wording: string };

/** What the sheet was opened over. */
export type EditBase = {
  /** The open change that holds the rule and the number of its draft there; null while the rule is free. */
  held: { change: string; edit: number } | null;
  /** Whether that draft retires the rule. Saving wording over it keeps the rule instead. */
  retires: boolean;
  text: RuleText;
  /** The wording in force; null for a rule that has never been. */
  version: EngineRuleVersion | null;
};

type ReadRule = Pick<EngineRule, 'draft' | 'held_by' | 'state' | 'version'>;

/** What an edit of the rule starts from; undefined when it has no text to edit. */
export function editBase(rule: ReadRule): EditBase | undefined {
  const { draft, held_by, version } = rule;
  const held = draft == null || held_by === null ? null : { change: held_by, edit: draft.edit };
  const retires = held !== null && draft?.action === 'retire';
  const from = held === null || retires ? version : draft;
  if (rule.state === 'retired' || from == null) {
    return undefined;
  }
  return {
    held,
    retires,
    text: {
      applies_to: from.applies_to ?? '',
      title: from.title ?? '',
      why: from.why ?? '',
      wording: from.wording ?? '',
    },
    version,
  };
}

const TEXT_FIELDS = ['title', 'wording', 'applies_to', 'why'] as const;
type TextField = (typeof TEXT_FIELDS)[number];

/** The words two texts do not share, whatever blank space surrounds them. */
export const differingFields = (a: RuleText, b: RuleText): TextField[] =>
  TEXT_FIELDS.filter((field) => a[field].trim() !== b[field].trim());

export const sameText = (a: RuleText, b: RuleText): boolean => differingFields(a, b).length === 0;

/** Whether every field of a rule holds words. */
export const textReady = (text: RuleText): boolean =>
  TEXT_FIELDS.every((field) => !isBlankText(text[field]));

/** A change's reason as typed, and as it read when the typing began. */
export type TypedReason = { from: string; text: string };

/** The reasons typed so far, by the change each is for, so trying another change loses none. */
export type TypedReasons = Readonly<Record<string, TypedReason>>;

/** Whether a reason was edited, and so has to be saved. */
export const reasonEdited = (reason: TypedReason | undefined): reason is TypedReason =>
  reason !== undefined && reason.text.trim() !== reason.from.trim();

/** The words of a rule that a save sends: the ones that differ from the text it opened on. */
function wordsOver(base: EditBase, text: RuleText): Partial<RuleText> {
  return Object.fromEntries(
    differingFields(base.text, text).map((field) => [field, text[field].trim()]),
  );
}

/**
 * The draft a save sends, or undefined when the draft held already reads so.
 * Over a free rule it is the whole text: the rule joins a change with it.
 */
export function draftInput(
  rule: string,
  base: EditBase,
  text: RuleText,
): GuidanceDraftInput | undefined {
  const words = wordsOver(base, text);
  if (base.held !== null) {
    if (!base.retires && Object.keys(words).length === 0) {
      return undefined;
    }
    return {
      ...words,
      ...(base.retires ? { action: 'reword' as const } : {}),
      edit: base.held.edit,
      rule,
    };
  }
  return base.version === null
    ? {
        action: 'add',
        applies_to: text.applies_to.trim(),
        rule,
        title: text.title.trim(),
        why: text.why.trim(),
        wording: text.wording.trim(),
      }
    : { action: 'reword', base_version: base.version.version, rule, ...words };
}

/** What moved while the operator wrote, and what a save over it would replace. */
export type Moved = {
  title: string;
  says: string;
  /** The text that is newer than the one the sheet opened on, with the text it replaced. */
  newer?: (Partial<RuleText> & { against: string; reason?: string }) | undefined;
  /** Whether saving now replaces words somebody else saved. */
  replaces: boolean;
  /** Set when nothing is left to save over, so the text can only be copied. */
  blocked?: true;
};

/** The rule was retired by a change approved while the operator wrote. */
export const RETIRED_MEANWHILE: Moved = {
  blocked: true,
  replaces: false,
  says: 'Your text is still here to copy. A retired rule can’t be changed.',
  title: 'This rule was retired while you were writing',
};

/** The change that held or was to hold the draft, as it stands once a save was refused. */
export type OtherChange = {
  title: string;
  lifecycle: 'open' | 'approved' | 'declined' | 'withdrawn';
};

const quoted = (title: string) => `“${title}”`;

/** The part of a rule's text that moved, for the sheet to show beside what was typed. */
function newerText(before: EditBase, now: EditBase): Moved['newer'] {
  const moved = differingFields(before.text, now.text);
  if (moved.length === 0) {
    return undefined;
  }
  return {
    ...Object.fromEntries(moved.map((field) => [field, now.text[field]])),
    against: before.text.wording,
  };
}

/** What the sheet says when the change it was saving into has closed. */
export const closedMeanwhile = ({ lifecycle, title }: OtherChange): Moved => ({
  replaces: false,
  says: 'Your text is still here. Save it in a new change, or choose one that’s open.',
  title: `${quoted(title)} ${lifecycle === 'open' ? 'moved on' : `was ${lifecycle}`} while you were writing`,
});

/**
 * Says what moved between the text the sheet opened on and the rule as it is
 * now, or undefined when nothing did. `change` is the change the save named.
 */
export function movedSince(
  before: EditBase,
  now: EditBase,
  change: OtherChange | undefined,
): Moved | undefined {
  const newer = newerText(before, now);
  if (now.held !== null && now.held.change === before.held?.change) {
    if (now.held.edit === before.held.edit) {
      return undefined;
    }
    return {
      newer,
      replaces: true,
      says: now.retires
        ? 'The draft now retires this rule. Saving keeps the rule, with your wording.'
        : 'Your text is still here. Saving puts it in place of the newer draft.',
      title: 'This draft changed while you were writing',
    };
  }
  if (now.held !== null) {
    return {
      newer,
      replaces: true,
      says: 'Your text is still here. Saving puts it in that change, in place of the draft it holds.',
      title: 'Another change took up this rule while you were writing',
    };
  }
  if (change !== undefined && change.lifecycle !== 'open') {
    return { ...closedMeanwhile(change), newer };
  }
  if (before.held !== null) {
    return {
      newer,
      replaces: false,
      says: 'Your text is still here. Save it in a new change, or choose one that’s open.',
      title: 'This rule left its change while you were writing',
    };
  }
  return before.version?.version === now.version?.version
    ? undefined
    : {
        newer,
        replaces: false,
        says: `Your text is still here, and v${String(now.version?.version ?? 1)} is now in force.`,
        title: 'This rule changed while you were writing',
      };
}

/**
 * The change the next save goes to once the rule moved: the one that holds the
 * rule now, else the one the operator picked for a free rule while it is open.
 */
export function destinationAfter(
  before: EditBase,
  now: EditBase,
  picked: string,
  change: OtherChange | undefined,
): string {
  if (now.held !== null) {
    return now.held.change;
  }
  return before.held === null && change?.lifecycle === 'open' ? picked : NEW_CHANGE;
}

/**
 * The reason a new change starts from once the change the reason was for has
 * closed. One the operator typed for each is kept, the new change's own first.
 */
export function reasonForNew(own: TypedReason | undefined, closed: TypedReason): TypedReason {
  if (own !== undefined && !reasonEdited(closed)) {
    return own;
  }
  const typed = [own?.text ?? '', closed.text].filter((text) => !isBlankText(text));
  return { from: '', text: [...new Set(typed)].join('\n\n') };
}

/** What moved, with the reason another change already gives, when the operator has typed one of their own. */
export const withReason = (moved: Moved, reason: string): Moved => ({
  ...moved,
  newer: { against: '', ...moved.newer, reason },
});

/** What the sheet says when the change's reason is newer than the one it opened on. */
export const movedReason = (reason: string): Moved => ({
  newer: { against: '', reason },
  replaces: true,
  says: 'Your text is still here. Saving puts your reason in place of the newer one.',
  title: 'The change’s reason was edited while you were writing',
});

/**
 * The text typed, over the rule as it is now: a field the operator edited keeps
 * their words, and one they left alone takes the newer ones.
 */
export function rebased(text: RuleText, before: EditBase, now: EditBase): RuleText {
  const edited = differingFields(before.text, text);
  return {
    ...now.text,
    ...Object.fromEntries(edited.map((field) => [field, text[field]])),
  };
}

/** Whether a draft already holds what was typed: an earlier save landed though its answer never came. */
export const alreadySaved = (text: RuleText, now: EditBase): boolean =>
  now.held !== null && !now.retires && sameText(text, now.text);
