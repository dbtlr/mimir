import type { TaskPickup } from '@mimir/contract';
import type { ReactNode } from 'react';

import { browserTimeZone } from '../api/queries';
import { agreedTerms, dayWord, mayBegin, onDay, standingOf, startTerms } from '../lib/agreement';
import type { MergeTerms, MovedPickup } from '../lib/agreement';
import { STATE_MARKS } from '../lib/state-marks';
import { Mono } from './mono';
import { Fact } from './patterns/facts';
import { StateMark } from './ui/state-mark';
import { Marked } from './workflow-parts';

/* What the task page's agreement banner and its sheet both draw: the terms, the facts, and a line that keeps its place. */

const METHOD_WORD: Record<MergeTerms['method'], string> = {
  'fast-forward': 'fast-forward',
  merge: 'merge',
  rebase: 'rebase',
  squash: 'squash',
};

/** "squash into `main`". */
export function How({ terms: { method, target } }: { terms: MergeTerms }) {
  return (
    <>
      {METHOD_WORD[method]} into <Mono>{target.trim() || '…'}</Mono>
    </>
  );
}

const who = ({ merge_by }: MergeTerms) =>
  merge_by === 'agent' ? 'An agent, once checks are green' : 'You';

/** A task shares its agreement with a delivery: the delivery's title and ID, or how many tasks where it has none yet. */
export function groupOf({ agreement: { agreement, live, members }, group_title }: TaskPickup) {
  const others = members.length - 1;
  return {
    id: live?.id ?? agreement?.delivery ?? undefined,
    others,
    rest: `${String(others)} other ${others === 1 ? 'task' : 'tasks'}`,
    title: group_title ?? undefined,
  };
}

/** Yes, with the mark a value that holds has. */
function Holds({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-baseline gap-1.5">
      <StateMark mark={STATE_MARKS.signal.success} />
      <span>{children}</span>
    </span>
  );
}

function Approval({ pickup }: { pickup: TaskPickup }) {
  const zone = browserTimeZone();
  const { legacy } = pickup;
  const { agreement } = pickup.agreement;
  if (agreement === null) {
    return legacy === null
      ? 'Not given'
      : `None recorded. A note from ${dayWord(legacy.at, zone)} says you agreed.`;
  }
  const day = dayWord(agreement.at, zone);
  switch (standingOf(pickup)) {
    case 'approved':
    case 'waiting': {
      return <Holds>Given {day}</Holds>;
    }
    case 'group': {
      return `For an earlier agreement, ${day}`;
    }
    default: {
      return `For an earlier version, ${day}`;
    }
  }
}

/** Where a task stands, as facts: approval, permission to begin, who merges, and the group it shares them with. */
export function AgreementFacts({ pickup }: { pickup: TaskPickup }) {
  const agreed = agreedTerms(pickup);
  const group = groupOf(pickup);
  const lapsed = pickup.shared ? 'You, with the group' : 'You, until you agree otherwise';
  return (
    <>
      <Fact label="Approval">
        <Approval pickup={pickup} />
      </Fact>
      <Fact label="Can begin">{mayBegin(pickup) ? <Holds>Yes</Holds> : 'No'}</Fact>
      <Fact label="Merge">
        {pickup.approved && agreed !== undefined ? (
          <>
            {who(agreed)}, <How terms={agreed} />
          </>
        ) : (
          lapsed
        )}
      </Fact>
      {pickup.shared && (
        <Fact label="Shared with">
          {group.id !== undefined && (
            <>
              <Mono>{group.id}</Mono>
              {group.title === undefined ? '' : ` ${group.title}`}, with{' '}
            </>
          )}
          {group.rest}
        </Fact>
      )}
    </>
  );
}

/** Terms that changed: the ones before struck, then the ones now. */
export function MovedTerms({ terms: [was, is] }: { terms: NonNullable<MovedPickup['terms']> }) {
  return (
    <Fact label="Merge">
      <Marked mark="removed">
        {who(was)}, <How terms={was} />
      </Marked>{' '}
      <Marked mark="added">
        {who(is)}, <How terms={is} />
      </Marked>
    </Fact>
  );
}

/** What the changed text is marked against, in words. */
export function comparedWith(pickup: TaskPickup, latest: boolean): string {
  const zone = browserTimeZone();
  const { agreement } = pickup.agreement;
  const { legacy } = pickup;
  if (latest) {
    return 'Marked: changes since the version you were reading.';
  }
  return agreement === null
    ? `Marked: changes since the version in the note from ${legacy === null ? 'before' : dayWord(legacy.at, zone)}.`
    : `Marked: changes since the version you approved ${onDay(agreement.at, zone)}.`;
}

/**
 * One line whose words follow a choice. Every wording it can take sits in the
 * same place, the others hidden, so it is as tall as the longest at any width
 * and text size, and nothing under it moves as the choice changes.
 */
export function Steady({
  children,
  all,
  role,
}: {
  children: ReactNode;
  /** Every wording, by a key that tells two apart. */
  all: readonly { key: string; words: ReactNode }[];
  role?: 'status';
}) {
  return (
    <span className="grid">
      <span role={role} className="min-w-0 [grid-area:1/1]">
        {children}
      </span>
      {all.map(({ key, words }) => (
        <span
          key={key}
          aria-hidden
          data-steady=""
          className="pointer-events-none invisible min-w-0 [grid-area:1/1] select-none"
        >
          {words}
        </span>
      ))}
    </span>
  );
}

/** What an approval would record about the merge, in the footer's voice. */
export function MergeOutcome({ pickup, terms }: { pickup: TaskPickup; terms: MergeTerms }) {
  if (pickup.shared) {
    const agreed = agreedTerms(pickup) ?? startTerms(pickup);
    return (
      <>
        <Strong>
          {agreed.merge_by === 'agent' ? 'An agent merges the group' : 'You merge the group'}
        </Strong>
        , <How terms={agreed} />.
      </>
    );
  }
  return (
    <>
      <Strong>
        {terms.merge_by === 'agent'
          ? 'An agent merges when green, without asking again'
          : 'You merge'}
      </Strong>
      , <How terms={terms} />.
    </>
  );
}

export function Strong({ children }: { children: ReactNode }) {
  return <b className="font-semibold text-ink-bright">{children}</b>;
}
