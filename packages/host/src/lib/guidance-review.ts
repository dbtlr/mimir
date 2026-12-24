import type { GuidanceSnapshot } from '@mimir/contract';

import type { EngineChange, EngineDraft, EngineRuleVersion } from '../api/guidance-queries';
import { countWord, gapsHeading, openGaps } from './guidance-change';
import { changedPassage, wordingChange } from './wording-marks';

/*
 * A guidance change as it is read and ruled on: what approving does to each
 * rule, what an edit moved after its check, and what moved while the
 * walkthrough was open. The walkthrough approves the revision it showed, so
 * everything here compares two readings of one change.
 */

type Texts = Pick<EngineDraft, 'applies_to' | 'replaces' | 'title' | 'why' | 'wording'>;
type Base = Pick<EngineRuleVersion, 'applies_to' | 'replaces' | 'title' | 'why' | 'wording'>;

/** One of a rule's fields beside its wording, before and after a change. */
export type FieldChange = {
  field: 'title' | 'applies_to' | 'why' | 'replaces';
  label: string;
  before: string;
  after: string;
};

/** How a screen labels each of a rule's texts beside its wording. */
export const FIELD_LABEL: Record<FieldChange['field'], string> = {
  applies_to: 'Applies to',
  replaces: 'Takes over from',
  title: 'Title',
  why: 'Why it exists',
};

const FIELD_PHRASE: Record<FieldChange['field'], string> = {
  applies_to: 'what it applies to',
  replaces: 'the rule it takes over from',
  title: 'its title',
  why: 'why it exists',
};

const FIELDS = ['title', 'applies_to', 'why', 'replaces'] as const;

/** The fields beside the wording that a draft changes, which an approval settles with it. */
export const fieldChanges = (draft: Texts, base: Base): FieldChange[] =>
  FIELDS.flatMap((field) => {
    const before = base[field] ?? '';
    const after = draft[field] ?? '';
    return before === after ? [] : [{ after, before, field, label: FIELD_LABEL[field] }];
  });

/** "a", "a and b", "a, b, and c". */
function listed(items: readonly string[]): string {
  return items.length <= 2
    ? items.join(' and ')
    : `${items.slice(0, -1).join(', ')}, and ${items.at(-1) ?? ''}`;
}

const words = (count: number) =>
  `${count.toLocaleString('en-US')} ${count === 1 ? 'word' : 'words'}`;

/** What approving does to one rule, in a line. `base` is the version its draft started from. */
export function ruleEffect(draft: EngineDraft, base: Base | null | undefined): string {
  if (draft.action === 'retire') {
    return 'Retired. It stays in history.';
  }
  if (draft.action === 'add') {
    const from = draft.replaces === null ? '' : ` It takes over from ${draft.replaces}.`;
    return `A new rule, in force once you approve.${from}`;
  }
  if (base === null || base === undefined) {
    return 'Reworded.';
  }
  const { added, removed } = wordingChange(base.wording, draft.wording ?? '');
  const counts = [
    ...(added > 0 ? [`adds ${words(added)}`] : []),
    ...(removed > 0 ? [`removes ${words(removed)}`] : []),
  ];
  const fields = fieldChanges(draft, base).map(({ field }) => FIELD_PHRASE[field]);
  const lines = [
    ...(counts.length > 0 ? [listed(counts)] : []),
    ...(counts.length === 0 && draft.wording !== base.wording
      ? ['changes the layout of its wording, not the words']
      : []),
    ...(fields.length > 0 ? [`changes ${listed(fields)}`] : []),
  ];
  return lines.length === 0
    ? 'Its text stays the same.'
    : lines.map((line) => `${line.slice(0, 1).toUpperCase()}${line.slice(1)}.`).join(' ');
}

/**
 * When the change was last edited, as far as its own read can say. A check that
 * read an earlier revision started before that edit, so when no draft has moved
 * since, the edit was to the title, the reason, or the set of rules, and the
 * read does not hold its time.
 */
export function editedAt({
  checks,
  drafts,
  revision,
}: Pick<EngineChange, 'checks' | 'drafts' | 'revision'>): Date | undefined {
  const last = drafts
    .map((draft) => draft.updated_at)
    .toSorted((a, b) => b.getTime() - a.getTime())[0];
  return checks.some(
    (check) => check.revision < revision && last !== undefined && check.started_at >= last,
  )
    ? undefined
    : last;
}

/** A quotation closed as a sentence: its own full stop stays inside the marks. */
const quoted = (text: string) => (/[.!?]$/u.test(text) ? `“${text}”` : `“${text}”.`);

/**
 * What an edit moved after a check, to follow "The check at 14:20": the first
 * place the wording parts from what the check read, or the plain fact when
 * there is nothing to quote.
 */
export function lateEdit(
  change: Pick<EngineChange, 'drafts'>,
  read: GuidanceSnapshot | undefined,
): string {
  for (const draft of read === undefined ? [] : change.drafts) {
    const then = read?.drafts.find((each) => each.rule === draft.rule)?.wording ?? null;
    const passage =
      then === null || draft.wording === null ? undefined : changedPassage(then, draft.wording);
    if (passage !== undefined) {
      const { after, before } = passage;
      if (before === '') {
        return `didn’t read ${quoted(after)}`;
      }
      return after === ''
        ? `read ${quoted(before)} It no longer says that.`
        : `read ${quoted(before)} It now says ${quoted(after)}`;
    }
  }
  return 'read an earlier draft.';
}

/** One rule whose text differs between two readings; undefined on the side that did not hold it. */
export type MovedRule = {
  rule: string;
  before: EngineDraft | undefined;
  after: EngineDraft | undefined;
};

/** What moved under a walkthrough since it opened. */
export type Moved =
  /** Ruled on or withdrawn elsewhere. */
  | { kind: 'closed' }
  /** Its text, or its set of rules, is not what was read. */
  | {
      kind: 'edited';
      rules: MovedRule[];
      /** How many words of the rules that stayed were changed. */
      words: number;
      /** The change's own title and reason, where they were edited. */
      own: {
        title?: { before: string; after: string };
        reason?: { before: string; after: string };
      };
    }
  /** Another check finished, so there is a result nobody has read. */
  | { kind: 'checked' }
  | { kind: 'sent_back' };

const sameText = (one: EngineDraft, other: EngineDraft): boolean =>
  one.action === other.action &&
  one.wording === other.wording &&
  FIELDS.every((field) => one[field] === other[field]);

/** What moved between the change as the walkthrough opened it and as it reads now; null while an approval of the first still holds. */
export function movedSince(opened: EngineChange, now: EngineChange): Moved | null {
  if (now.lifecycle !== 'open') {
    return { kind: 'closed' };
  }
  if (now.revision !== opened.revision) {
    const held = new Map(opened.drafts.map((draft) => [draft.rule, draft]));
    const holds = new Set(now.drafts.map((draft) => draft.rule));
    const rules: MovedRule[] = [
      ...now.drafts.flatMap((after) => {
        const before = held.get(after.rule);
        return before !== undefined && sameText(before, after)
          ? []
          : [{ after, before, rule: after.rule }];
      }),
      ...opened.drafts
        .filter((draft) => !holds.has(draft.rule))
        .map((before) => ({ after: undefined, before, rule: before.rule })),
    ];
    let count = 0;
    for (const { after, before } of rules) {
      const { added, removed } = wordingChange(before?.wording ?? '', after?.wording ?? '');
      count += before === undefined || after === undefined ? 0 : Math.max(added, removed);
    }
    return {
      kind: 'edited',
      own: {
        ...(opened.title === now.title
          ? {}
          : { title: { after: now.title, before: opened.title } }),
        ...(opened.reason === now.reason
          ? {}
          : { reason: { after: now.reason, before: opened.reason } }),
      },
      rules,
      words: count,
    };
  }
  if ((now.sent_back?.check ?? 0) !== (opened.sent_back?.check ?? 0)) {
    return { kind: 'sent_back' };
  }
  return now.state !== 'awaiting_operator' || now.settled_checks !== opened.settled_checks
    ? { kind: 'checked' }
    : null;
}

/** Where the refused screen leads: to the message for a new check, the gaps, the walkthrough again, or the page. */
export type MovedNext = { kind: 'send' | 'gaps' | 'again' | 'page'; label: string };

const nextStep = (now: EngineChange): MovedNext => {
  const gaps = openGaps(now).length;
  if (gaps > 0) {
    return { kind: 'gaps', label: gaps === 1 ? 'Answer the gap' : 'Answer the gaps' };
  }
  if (now.state === 'awaiting_operator') {
    return { kind: 'again', label: 'Review it again' };
  }
  return now.state === 'changed_since_check'
    ? { kind: 'send', label: 'Send for a new check' }
    : { kind: 'page', label: 'Back to the change' };
};

/** What an edit changed, as a sentence's start. */
function editPhrase({ own, rules, words: count }: Extract<Moved, { kind: 'edited' }>): string {
  if (rules.some(({ after }) => after === undefined)) {
    return 'A rule left the change';
  }
  if (rules.some(({ before }) => before === undefined)) {
    return 'A rule joined the change';
  }
  if (count > 0) {
    const text = `${countWord(count)} ${count === 1 ? 'word' : 'words'} changed`;
    return `${text.slice(0, 1).toUpperCase()}${text.slice(1)}`;
  }
  return rules.length > 0 || Object.keys(own).length > 0
    ? 'The draft changed'
    : 'The draft was edited and put back';
}

/** What the refused screen says of an open change that moved, and the one thing to do next. */
export function movedNotice(
  moved: Exclude<Moved, { kind: 'closed' }>,
  now: EngineChange,
): { title: string; text: string; next: MovedNext } {
  const next = nextStep(now);
  if (moved.kind === 'sent_back') {
    return {
      next,
      text: 'Nothing was approved. The change went back for more work while you were reading.',
      title: 'Sent back while you were reading',
    };
  }
  if (moved.kind === 'checked') {
    const gaps = openGaps(now).length;
    return {
      next,
      text: `Nothing was approved. Another check finished while you were reading${gaps > 0 ? `, and it has ${gapsHeading(gaps).toLowerCase()}` : ''}.`,
      title: 'Another check came back',
    };
  }
  const changed = `Nothing was approved. ${editPhrase(moved)} while you were reading`;
  if (now.state === 'awaiting_operator') {
    return {
      next,
      text: `${changed}, and a new check has read it.`,
      title: 'Changed while you were reading',
    };
  }
  if (now.state === 'being_checked') {
    return {
      next,
      text: `${changed}. An agent is checking it now.`,
      title: 'Changed while you were reading',
    };
  }
  if (next.kind === 'gaps' && now.state === 'needs_check') {
    return {
      next,
      text: `${changed}. The change has ${gapsHeading(openGaps(now).length).toLowerCase()}.`,
      title: 'Changed while you were reading',
    };
  }
  return {
    next,
    text: `${changed}, so it needs a new check.`,
    title: 'Changed after its check',
  };
}

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

/**
 * Whether a running check has been out so long that the page offers another
 * agent. The board cannot tell a slow agent from one that stopped, so this
 * only decides when to say how long it has been: a check reads a few rules and
 * tries some cases, which takes minutes.
 */
export const checkOverdue = (started: Date, now = Date.now()): boolean =>
  now - started.getTime() >= HOUR_MS;

/** How long an agent has had a check, in whole hours, then whole days. */
export function heldFor(started: Date, now = Date.now()): string {
  const held = now - started.getTime();
  const [count, unit] =
    held < 2 * DAY_MS ? [Math.floor(held / HOUR_MS), 'hour'] : [Math.floor(held / DAY_MS), 'day'];
  return `${String(count)} ${unit}${count === 1 ? '' : 's'}`;
}

/**
 * Names the control on a change's page that takes focus back from its
 * walkthrough: the button that opened it, or what stands for it once the
 * change has moved (Send for a new check, then the message it opens).
 */
export const REVIEW_ENTRY = 'guidance-review';
