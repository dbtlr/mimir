import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';

import {
  guidanceChangeQuery,
  guidanceChangesQuery,
  guidanceReplacementsQuery,
} from '../api/guidance-queries';
import type { EngineRule } from '../api/guidance-queries';
import { browserTimeZone } from '../api/queries';
import { changeStanding, changeWord } from '../lib/guidance-change';
import { changeLink, ruleLink } from '../lib/record-url';
import { STATE_MARKS } from '../lib/state-marks';
import type { ChangeStanding } from '../lib/state-marks';
import { changeMoment, effectOnRule, settledOn } from './guidance-rule-words';
import { BannerActions, BannerText, StateBanner } from './patterns/state-banner';
import type { StateBannerTone } from './patterns/state-banner';
import { actionButtonVariants } from './ui/action-button';
import { Skeleton } from './ui/skeleton';
import { StateMark } from './ui/state-mark';

/**
 * A link in a banner's or a version's own words, in the console's inline link
 * look. On a phone its padding widens the target on every line and moves no text,
 * and it lies over the lines beside it, so a press near its edge still lands.
 */
export const TAP_LINK =
  'text-accent-foreground underline decoration-accent-foreground/40 underline-offset-2 hover:decoration-accent-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent max-md:relative max-md:-mx-2 max-md:px-2 max-md:py-3.5';

function OpenChange({ id }: { id: string }) {
  return (
    <BannerActions>
      <Link
        {...changeLink(id)}
        className={actionButtonVariants({ size: 'header', variant: 'formOutline' })}
      >
        Open the change
      </Link>
    </BannerActions>
  );
}

const TONE: Partial<Record<ChangeStanding, StateBannerTone['tone']>> = {
  awaiting_operator: 'attention',
  changed_since_check: 'warning',
  gaps_to_answer: 'warning',
};

const Named = ({ children }: { children: ReactNode }) => (
  <b className="font-semibold text-ink-bright">{children}</b>
);

/** The open change that holds a rule: where it stands, and what it would do to this rule. */
export function HoldingChangeBanner({ change: id, rule }: { change: string; rule: string }) {
  const { data: change, isError } = useQuery(guidanceChangeQuery(id));
  if (change === undefined) {
    return isError ? (
      <p className="m-0 text-meta text-state-red">Couldn’t load the change that holds this rule.</p>
    ) : (
      <Skeleton className="h-32" />
    );
  }
  const standing = changeStanding(change);
  return (
    <StateBanner
      title={changeWord(change)}
      tone={TONE[standing] ?? 'neutral'}
      dot={<StateMark mark={STATE_MARKS.change[standing]} />}
      age={changeMoment(change, { zone: browserTimeZone() })}
    >
      <BannerText>
        <Named>{change.title}</Named> {effectOnRule(change, rule)}
      </BannerText>
      <OpenChange id={id} />
    </StateBanner>
  );
}

/** A retired rule: which change retired it and why, and the rule that took over, if one did. */
export function RetiredBanner({ rule }: { rule: EngineRule }) {
  const { id, project_key: project, retired_at, retired_by } = rule;
  const { data: change } = useQuery({
    ...guidanceChangeQuery(retired_by?.change ?? ''),
    enabled: retired_by != null,
  });
  const { data: replacements } = useQuery(guidanceReplacementsQuery(project, id));
  const next = replacements?.rules[0];
  return (
    <StateBanner
      title="No longer in force"
      dot={<StateMark mark={STATE_MARKS.rule.retired} />}
      age={retired_at === null ? undefined : settledOn(retired_at, { zone: browserTimeZone() })}
    >
      <BannerText>
        {retired_by != null && (
          <p className="mt-0 mb-2">
            <Named>{change?.title ?? retired_by.change}</Named> retired it: {retired_by.reason}
          </p>
        )}
        <p className="m-0">
          {next !== undefined && (
            <>
              <Link {...ruleLink(next.id)} className={TAP_LINK}>
                {next.title}
              </Link>{' '}
              took over from it.{' '}
            </>
          )}
          What it said is in its history.
        </p>
      </BannerText>
      {retired_by != null && <OpenChange id={retired_by.change} />}
    </StateBanner>
  );
}

/** A rule proposed by a change that closed without it: it was never in force, and its text is with the change. */
export function NeverInForceBanner({ rule }: { rule: EngineRule }) {
  const { data: changes, isPending } = useQuery(guidanceChangesQuery(rule.project_key, 'all'));
  const change = changes?.findLast((each) => each.rules.includes(rule.id));
  if (isPending) {
    return <Skeleton className="h-32" />;
  }
  return (
    <StateBanner title="Never in force" dot={<StateMark mark={STATE_MARKS.rule.proposed} />}>
      <BannerText>
        {change === undefined ? (
          'No change holds this rule, so there is nothing to follow.'
        ) : (
          <>
            <Named>{change.title}</Named> proposed this rule and closed without it. The change keeps
            what it would have said.
          </>
        )}
      </BannerText>
      {change !== undefined && <OpenChange id={change.id} />}
    </StateBanner>
  );
}
