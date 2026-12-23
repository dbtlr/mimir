import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Fragment, useId } from 'react';

import { guidanceChangeQuery } from '../api/guidance-queries';
import type { EngineChangeRow } from '../api/guidance-queries';
import { browserTimeZone } from '../api/queries';
import { cn } from '../lib/cn';
import { changeRowWord, changeStanding, changeWord, countWord } from '../lib/guidance-change';
import { changeLink } from '../lib/record-url';
import { STATE_MARKS } from '../lib/state-marks';
import { changeEffects, changeMoment } from './guidance-rule-words';
import type { ChangeEffect } from './guidance-rule-words';
import { FeedStatusLine } from './patterns/feed/status-line';
import { actionButtonVariants } from './ui/action-button';
import { cardVariants } from './ui/card';
import { StateBadge } from './ui/status-badge';

/** The rules of one kind of effect a card names before it counts the rest. */
const NAMED = 3;

/** What stands before the item at `index` of `count`, as prose joins a list: "A, B and C". */
function joiner(index: number, count: number): string {
  if (index === 0) {
    return '';
  }
  return index === count - 1 ? ' and ' : ', ';
}

/** Rule titles in `ink-bright`, joined as prose, with the ones past the third counted. */
function Names({ rules }: { rules: ChangeEffect['rules'] }) {
  const named = rules.length > NAMED ? rules.slice(0, NAMED - 1) : rules;
  const more = rules.length - named.length;
  return (
    <>
      {named.map(({ id, title }, index) => (
        <Fragment key={id}>
          {joiner(index, named.length + (more > 0 ? 1 : 0))}
          <b className="font-medium text-ink-bright">{title}</b>
        </Fragment>
      ))}
      {more > 0 && ` and ${countWord(more)} more rules`}
    </>
  );
}

const sentence = (text: string) => `${text.slice(0, 1).toUpperCase()}${text.slice(1)}`;

function Effects({ effects }: { effects: readonly ChangeEffect[] }) {
  return (
    <>
      {effects.map(({ rules, verb }, index) => (
        <Fragment key={verb}>
          {joiner(index, effects.length)}
          {index === 0 ? sentence(verb) : verb} <Names rules={rules} />
        </Fragment>
      ))}
      .
    </>
  );
}

/**
 * An open change on the Guidance list: its state, its title, and the rules it
 * touches, with the way to its page. The list's row says only roughly where a
 * change stands, so the card reads the change itself and shows the row's word
 * until it has.
 */
export function GuidanceChangeCard({
  row,
  titleOf,
}: {
  row: EngineChangeRow;
  titleOf: (rule: string) => string;
}) {
  const id = useId();
  const { data: change } = useQuery(guidanceChangeQuery(row.id));
  const waits = (change ?? row).state === 'awaiting_operator';
  return (
    <article
      aria-labelledby={`${id}-title`}
      className={cn(
        cardVariants(),
        'flex min-w-0 flex-col px-4 pt-3 pb-4',
        waits && 'border-attention/35',
      )}
    >
      <FeedStatusLine
        lead={
          change === undefined ? (
            <StateBadge
              className="whitespace-normal"
              mark={STATE_MARKS.change[row.state]}
              label={changeRowWord(row)}
            />
          ) : (
            <StateBadge
              className="whitespace-normal"
              mark={STATE_MARKS.change[changeStanding(change)]}
              label={changeWord(change)}
            />
          )
        }
        recordId={row.id}
        age={change && changeMoment(change, { zone: browserTimeZone() })}
        // At a large text size the moment takes a line of its own rather than run past the card.
        className="mb-2 flex-wrap *:first:basis-auto"
      />
      <h3
        id={`${id}-title`}
        className="m-0 text-title font-medium text-pretty wrap-anywhere text-ink-bright"
      >
        {row.title}
      </h3>
      <p className="mt-1 mb-0 text-meta text-pretty wrap-anywhere text-ink-dim">
        <Effects
          effects={
            change === undefined
              ? [
                  {
                    rules: row.rules.map((rule) => ({ id: rule, title: titleOf(rule) })),
                    verb: 'touches',
                  },
                ]
              : changeEffects(change, titleOf)
          }
        />
      </p>
      <div className="mt-auto flex pt-3">
        <Link
          {...changeLink(row.id)}
          id={`${id}-open`}
          aria-labelledby={`${id}-open ${id}-title`}
          className={cn(
            actionButtonVariants({ size: 'header', variant: 'formOutline' }),
            'text-center whitespace-normal',
          )}
        >
          Open the change
        </Link>
      </div>
    </article>
  );
}
