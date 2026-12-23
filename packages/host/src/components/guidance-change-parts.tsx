import type { ComponentProps, ReactNode } from 'react';

import type { EngineChange, EngineCheck, EngineFinding } from '../api/guidance-queries';
import { cn } from '../lib/cn';
import { followUpRow } from '../lib/follow-up';
import { countWord, gapsSummary } from '../lib/guidance-change';
import { STATE_MARKS } from '../lib/state-marks';
import type { StateMark as StateMarkValue } from '../lib/state-marks';
import { StateMark } from './ui/state-mark';
import { StatusWord } from './ui/status-badge';

/*
 * Small pieces a guidance change's page and its walkthrough share: the held
 * write's reason, the text button, a marked row, a check's cases, and a gap
 * with its answer.
 */

/** Why every write on a change is held while the console is offline. */
export const HELD_REASON = 'You’re offline, so nothing here can be sent or changed.';

/** Capitalizes a phrase that starts a line. */
export const opening = (text: string): string =>
  `${text.slice(0, 1).toUpperCase()}${text.slice(1)}`;

/** A text button on its own line, underlined, with a thumb's hit area around its 20 line. */
export function TextButton({ className, ...props }: ComponentProps<'button'>) {
  return <button type="button" className={cn(TEXT_ACTION, className)} {...props} />;
}

/** The text button's look, for a link that stands where one would. */
export const TEXT_ACTION =
  "relative w-fit rounded-sm text-left text-label font-medium text-accent-foreground underline underline-offset-3 outline-none after:absolute after:-inset-x-1 after:-inset-y-3 after:content-[''] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent md:after:-inset-y-2";

/** The point between two facts of a meta line, 8 from each, as a relation row sets it. */
export function MetaDot() {
  return (
    <>
      {' '}
      <span aria-hidden className="mx-1">
        ·
      </span>{' '}
    </>
  );
}

/** Rows between hairlines, each led by a state's mark. `inset` is the walkthrough's, which draws none at the ends. */
export function MarkRows({
  label,
  inset = false,
  children,
}: {
  label: string;
  inset?: boolean;
  children: ReactNode;
}) {
  return (
    <ul
      aria-label={label}
      className={cn(
        'm-0 list-none p-0',
        inset ? '[&>li:first-child]:border-t-0 [&>li:last-child]:pb-0' : 'border-b border-line',
      )}
    >
      {children}
    </ul>
  );
}

/** A row's title: a page's or the last step's, a case in a walkthrough's prose, and a record named there. */
const ROW_TITLE = {
  prose: 'text-body text-ink',
  record: 'text-body font-medium text-ink-bright',
  row: 'text-title font-medium text-ink-bright',
} as const;

/** One row: the mark in a 16 column, the title, and under it a state's word with what it says. */
export function MarkRow({
  mark,
  title,
  word,
  id,
  look = 'row',
  children,
}: {
  mark: StateMarkValue | undefined;
  title: ReactNode;
  word: string | undefined;
  /** A record's ID, before its word. */
  id?: string;
  look?: keyof typeof ROW_TITLE;
  children?: ReactNode;
}) {
  return (
    <li className="grid grid-cols-[16px_minmax(0,1fr)] gap-x-2 border-t border-line py-[11px] md:py-2.5">
      <span aria-hidden className="flex justify-center pt-1.5">
        {mark !== undefined && <StateMark mark={mark} />}
      </span>
      <div className="min-w-0 wrap-anywhere">
        <p className={cn('text-pretty', ROW_TITLE[look])}>{title}</p>
        <p className="mt-0.5 text-meta leading-5 text-pretty text-ink-dim">
          {id !== undefined && (
            <>
              <span className="font-mono">{id}</span>
              <MetaDot />
            </>
          )}
          {word !== undefined && <StatusWord>{word}</StatusWord>}
          {children !== undefined && (
            <>
              <MetaDot />
              {children}
            </>
          )}
        </p>
      </div>
    </li>
  );
}

/** "Two cases it tried", and that they read an earlier wording once the check no longer counts. */
export const casesHeading = ({
  cases,
  current,
}: Pick<EngineCheck, 'cases' | 'current'>): string => {
  const count = cases?.length ?? 0;
  return `${opening(countWord(count))} ${count === 1 ? 'case' : 'cases'} it tried${current ? '' : ', on an earlier wording'}`;
};

/** The cases a check tried, each with how the wording was read there and whether that is meant. */
export function CaseRows({
  check,
  inset = false,
}: {
  check: Pick<EngineCheck, 'cases' | 'current'>;
  inset?: boolean;
}) {
  return (
    <MarkRows inset={inset} label={casesHeading(check)}>
      {(check.cases ?? []).map((each, index) => (
        <MarkRow
          // oxlint-disable-next-line react/no-array-index-key -- a finished check never changes, and two cases may read alike
          key={index}
          mark={STATE_MARKS.check[each.as_intended ? 'as_intended' : 'not_as_intended']}
          look={inset ? 'prose' : 'row'}
          title={each.case}
          word={each.as_intended ? 'As intended' : 'Not as intended'}
        >
          {each.reading}
        </MarkRow>
      ))}
    </MarkRows>
  );
}

/** A quotation: the text behind a rule at its left. */
export function Quote({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      className={cn('min-w-0 border-l-2 border-line-bright pl-3 wrap-anywhere', className)}
      {...props}
    />
  );
}

/** How a gap was answered: "Fixed. The wording now names both." */
function GapAnswer({ finding }: { finding: EngineFinding }) {
  if (finding.answer === null) {
    return <p className="mt-1 text-meta leading-5 text-ink-dim">Not answered.</p>;
  }
  return (
    <p className="mt-1 text-meta leading-5 text-pretty text-ink-dim">
      <StatusWord>{finding.answer === 'fixed' ? 'Fixed.' : 'Left as it is.'}</StatusWord>
      {finding.answer_reason !== null && ` ${finding.answer_reason}`}
    </p>
  );
}

/** Gaps with their answers, each a quotation. */
export function GapQuotes({ findings }: { findings: readonly EngineFinding[] }) {
  return (
    <div className="flex flex-col gap-3">
      {findings.map((finding) => (
        <Quote key={`${String(finding.number)}:${finding.text}`}>
          <p className="text-body text-pretty text-ink">{finding.text}</p>
          <GapAnswer finding={finding} />
        </Quote>
      ))}
    </div>
  );
}

/** "One gap, now fixed": a set of gaps as a heading; undefined when there are none. */
export function gapsTitle(findings: readonly EngineFinding[]): string | undefined {
  const summary = gapsSummary({ findings: [...findings] });
  return summary?.replace(/^\d+/u, opening(countWord(findings.length)));
}

/** The work a change calls for as plain rows, where a link would lead out of what is being read. */
export function FollowUpLines({ rows }: { rows: EngineChange['follow_ups'] }) {
  return (
    <MarkRows inset label="Work that follows">
      {rows.map((row) => {
        const { mark, word } = followUpRow(row);
        return (
          <MarkRow
            key={row.id}
            id={row.id}
            look="record"
            mark={mark}
            title={row.title}
            word={word}
          />
        );
      })}
    </MarkRows>
  );
}
