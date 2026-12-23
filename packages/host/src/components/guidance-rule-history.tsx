import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useId } from 'react';
import type { ReactNode } from 'react';

import { guidanceChangesQuery } from '../api/guidance-queries';
import type { EngineChangeRow, EngineRule } from '../api/guidance-queries';
import { browserTimeZone } from '../api/queries';
import { cn } from '../lib/cn';
import { countWord } from '../lib/guidance-change';
import { changeLink, ruleLink } from '../lib/record-url';
import { STATE_MARKS } from '../lib/state-marks';
import type { StateMark as Mark } from '../lib/state-marks';
import { INLINE_LINK } from './guidance-rule-banner';
import { heldFrom, settledOn } from './guidance-rule-words';
import { MarkdownBody } from './markdown-body';
import { Mono } from './mono';
import { cardVariants } from './ui/card';
import { StateMark } from './ui/state-mark';

/** An inline link with a phone's target: padding widens it on every line and moves no text. */
const TAP_LINK = cn(INLINE_LINK, 'max-md:-mx-2 max-md:px-2 max-md:py-3.5');

type Version = NonNullable<EngineRule['versions']>[number];

/** How many versions a rule's history shows: its own, and those of the rules it took over from. */
export const historyCount = ({ lineage = [], versions = [] }: EngineRule): number =>
  versions.length + lineage.reduce((count, each) => count + each.versions.length, 0);

/** Markdown in `ink-dim`: past wording, set back from what applies. */
const PAST_INK =
  '[--tw-prose-body:var(--color-ink-dim)] [--tw-prose-bold:var(--color-ink-dim)] [--tw-prose-headings:var(--color-ink-dim)] [--tw-prose-invert-body:var(--color-ink-dim)] [--tw-prose-invert-bold:var(--color-ink-dim)] [--tw-prose-invert-headings:var(--color-ink-dim)]';

/** One version: its state and number, the days it held, then what the tab says of it. */
function VersionCard({
  mark,
  word,
  version,
  when,
  past = false,
  children,
}: {
  mark: Mark;
  word: string;
  /** "v2", or "MMR-g10 v1" for a rule this one took over from. */
  version: ReactNode;
  when: string;
  past?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className={cn(cardVariants({ variant: past ? 'recessed' : 'default' }), 'px-4 pt-3 pb-4')}
    >
      <div className="flex flex-wrap items-center gap-x-2">
        <StateMark mark={mark} />
        <h2
          id={id}
          className="m-0 flex items-baseline gap-2 text-section font-semibold text-ink-bright"
        >
          {word} <span className="text-meta font-normal text-ink-dim">{version}</span>
        </h2>
        <span className="ml-auto text-meta text-ink-dim">{when}</span>
      </div>
      {children}
    </section>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mt-3">
      <h3 className="mt-0 mb-0.5 text-meta leading-5 font-semibold text-ink-dim">{title}</h3>
      {children}
    </div>
  );
}

/** The change that settled a version, with the other rules it settled: "Settled with `MMR-g6` in …". */
function SettledIn({
  change,
  changes,
  rule,
}: {
  change: string;
  changes: readonly EngineChangeRow[] | undefined;
  rule: string;
}) {
  const row = changes?.find((each) => each.id === change);
  const others = row?.rules.filter((id) => id !== rule) ?? [];
  const [other] = others;
  return (
    <p className="mt-2 mb-0 text-meta text-ink-dim">
      Settled{' '}
      {other !== undefined && (
        <>
          with{' '}
          {others.length === 1 ? (
            <Mono>{other}</Mono>
          ) : (
            `${countWord(others.length)} more rules`
          )}{' '}
        </>
      )}
      in{' '}
      <Link {...changeLink(change)} className={TAP_LINK}>
        {row?.title ?? change}
      </Link>
      .
    </p>
  );
}

function PastWording({ title, wording }: { title?: string | undefined; wording: string }) {
  return (
    <Part title="What it said">
      {title !== undefined && (
        <p className="m-0 mb-1 text-body font-medium text-ink-dim">{title}</p>
      )}
      <MarkdownBody size="body" className={PAST_INK}>
        {wording}
      </MarkdownBody>
    </Part>
  );
}

/** When a rule this one took over from was replaced: the day a later rule's version named it. */
function replacedAt({ lineage = [], versions = [] }: EngineRule, id: string): Date | undefined {
  return [...versions, ...lineage.flatMap((each) => each.versions)].findLast(
    (each) => each.replaces === id,
  )?.settled_at;
}

function introOf({ lineage = [], state, versions = [] }: EngineRule): string {
  const latest = `v${String(versions[0]?.version ?? 1)}`;
  if (state === 'retired') {
    return 'This explains how the work got here. None of it applies now.';
  }
  return versions.length === 1 && lineage.length === 0
    ? `${latest} is its first wording, so nothing came before it.`
    : `Past wording explains how this rule got here. Only ${latest} applies.`;
}

/**
 * A rule's History: the version in force first, with why it changed, then each
 * past version set back, with what it said, and last the rules it took over
 * from. Past wording shows nowhere else on a rule.
 */
export function RuleHistory({ rule }: { rule: EngineRule }) {
  const { data: changes } = useQuery(guidanceChangesQuery(rule.project_key, 'approved'));
  const clock = { zone: browserTimeZone() };
  const { lineage = [], retired_at, versions = [] } = rule;
  const inForce = rule.state === 'in_force';
  const title = versions[0]?.title;

  const past = (each: Version, index: number) => {
    const last = index === 0;
    const until = last ? (retired_at ?? undefined) : versions[index - 1]?.settled_at;
    return (
      <VersionCard
        key={each.version}
        past
        mark={last ? STATE_MARKS.rule.retired : STATE_MARKS.ruleVersion.replaced}
        word={last ? 'Retired' : 'Replaced'}
        version={<Mono>v{each.version}</Mono>}
        when={heldFrom(each.settled_at, until, clock)}
      >
        {/* A title only stands beside past wording when the rule was called something else. */}
        <PastWording title={each.title === title ? undefined : each.title} wording={each.wording} />
      </VersionCard>
    );
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="mt-0 mb-1 text-meta text-pretty text-ink-dim">{introOf(rule)}</p>
      {versions.map((each, index) =>
        inForce && index === 0 ? (
          <VersionCard
            key={each.version}
            mark={STATE_MARKS.ruleVersion.in_force}
            word="In force"
            version={<Mono>v{each.version}</Mono>}
            when={settledOn(each.settled_at, clock)}
          >
            <Part title={each.version === 1 ? 'Why it was added' : 'Why it changed'}>
              <MarkdownBody size="body">{each.reason}</MarkdownBody>
            </Part>
            <SettledIn change={each.change_id} changes={changes} rule={rule.id} />
          </VersionCard>
        ) : (
          past(each, index)
        ),
      )}
      {lineage.flatMap((from) =>
        from.versions.map((each, index) => (
          <VersionCard
            key={`${from.id} v${String(each.version)}`}
            past
            mark={STATE_MARKS.ruleVersion.replaced}
            word="Replaced"
            version={
              <>
                <Link {...ruleLink(from.id)} className={TAP_LINK}>
                  <Mono>{from.id}</Mono>
                </Link>{' '}
                <Mono>v{each.version}</Mono>
              </>
            }
            when={heldFrom(
              each.settled_at,
              from.versions[index - 1]?.settled_at ?? replacedAt(rule, from.id),
              clock,
            )}
          >
            {index === 0 && from.retired_by !== null && (
              <Part title="Why it was replaced">
                <MarkdownBody size="body" className={PAST_INK}>
                  {from.retired_by.reason}
                </MarkdownBody>
              </Part>
            )}
            <PastWording title={each.title} wording={each.wording} />
          </VersionCard>
        )),
      )}
    </div>
  );
}
