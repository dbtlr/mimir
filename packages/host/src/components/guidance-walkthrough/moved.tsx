import { Fragment } from 'react';

import type { EngineChange } from '../../api/guidance-queries';
import { browserTimeZone } from '../../api/queries';
import { momentName } from '../../lib/day-folds';
import { latestFinishedCheck } from '../../lib/guidance-change';
import { editedAt, fieldChanges, movedNotice } from '../../lib/guidance-review';
import type { Moved, MovedNext, MovedRule } from '../../lib/guidance-review';
import { STATE_MARKS } from '../../lib/state-marks';
import { useChangeRules } from '../../lib/use-change-rules';
import type { ChangeRule } from '../../lib/use-change-rules';
import { CaseRows, GapQuotes, Quote, casesHeading, gapsTitle } from '../guidance-change-parts';
import { MarkKey, MarkedWording } from '../marked-wording';
import { BannerText, StateBanner } from '../patterns/state-banner';
import {
  WalkthroughBar,
  WalkthroughBarLine,
  WalkthroughBody,
  WalkthroughHeading,
  WalkthroughNext,
  WalkthroughRow,
} from '../patterns/walkthrough';
import { StateMark } from '../ui/state-mark';
import { Part, RuleLine, UnsentWords } from './parts';

/*
 * The refused screen: the change moved while it was being read, so nothing
 * was approved. It shows what moved, in place, and the one thing to do next.
 */

/** A rule both readings hold: its text now, with the words that moved marked over what the change adds. */
function EditedText({ moved, rule }: { moved: MovedRule; rule: ChangeRule }) {
  const { after, before } = moved;
  if (after === undefined || before === undefined) {
    return null;
  }
  if (after.wording === null) {
    return <p className="text-body text-ink">It would now be retired instead of reworded.</p>;
  }
  const read = before.wording ?? '';
  return (
    <>
      <MarkKey
        marks={after.action === 'add' ? ['removed', 'late'] : ['added', 'removed', 'late']}
      />
      <Part label="It would now say">
        <MarkedWording
          against={rule.base?.wording ?? read}
          checked={read}
          show="added"
          size="reading"
        >
          {after.wording}
        </MarkedWording>
      </Part>
      {read !== after.wording && read !== '' && (
        <Part label="You read, and the check read">
          <Quote>
            <MarkedWording against={after.wording} show="removed" cut>
              {read}
            </MarkedWording>
          </Quote>
        </Part>
      )}
      {before.wording !== null &&
        fieldChanges(after, {
          applies_to: before.applies_to ?? '',
          replaces: before.replaces,
          title: before.title ?? '',
          why: before.why ?? '',
          wording: read,
        }).map(({ after: next, before: was, field, label }) => (
          <Part key={field} label={`${label}, edited after the check`}>
            <MarkedWording against={was} show="both">
              {next}
            </MarkedWording>
          </Part>
        ))}
    </>
  );
}

/** A rule only one reading holds. */
function JoinedOrLeft({ moved, rule }: { moved: MovedRule; rule: ChangeRule }) {
  if (moved.after === undefined) {
    return (
      <p className="text-body text-pretty text-ink">
        This rule left the change after you opened it. Its wording in force stays.
      </p>
    );
  }
  const text = moved.after.wording ?? rule.base?.wording ?? '';
  const retires = moved.after.action === 'retire';
  return (
    <>
      <p className="text-body text-pretty text-ink">
        This rule joined the change after you opened it.
        {retires && ' The change would retire it.'}
      </p>
      {(retires || rule.base != null) && (
        <MarkKey marks={[retires ? 'removed' : 'added']} className="mt-3" />
      )}
      <Part label={retires ? 'It says now' : 'It would say'}>
        <MarkedWording
          against={retires ? '' : (rule.base?.wording ?? text)}
          show={retires ? 'removed' : 'added'}
          size="reading"
        >
          {text}
        </MarkedWording>
      </Part>
    </>
  );
}

function EditedRules({
  moved,
  opened,
  now,
}: {
  moved: Extract<Moved, { kind: 'edited' }>;
  opened: EngineChange;
  now: EngineChange;
}) {
  const present = useChangeRules(now).rules;
  const past = useChangeRules(opened).rules;
  const { reason, title } = moved.own;
  const own = (
    <>
      {title !== undefined && (
        <Part label="The change’s title">
          <MarkedWording against={title.before} show="both">
            {title.after}
          </MarkedWording>
        </Part>
      )}
      {reason !== undefined && (
        <Part label="Why it’s changing">
          <MarkedWording against={reason.before} show="both">
            {reason.after}
          </MarkedWording>
        </Part>
      )}
    </>
  );
  if (moved.rules.length === 0) {
    return (
      <>
        <WalkthroughHeading>{now.title}</WalkthroughHeading>
        {(title !== undefined || reason !== undefined) && <MarkKey className="mt-3" />}
        {own}
      </>
    );
  }
  return (
    <>
      {moved.rules.map((each, index) => {
        const rule = [...present, ...past].find(({ draft }) => draft.rule === each.rule);
        if (rule === undefined) {
          return null;
        }
        const Text =
          each.before === undefined || each.after === undefined ? JoinedOrLeft : EditedText;
        return (
          <Fragment key={each.rule}>
            {index > 0 && <hr className="my-8 border-line" />}
            <RuleLine rule={rule} />
            {index === 0 ? (
              <WalkthroughHeading className="mb-3">{rule.title}</WalkthroughHeading>
            ) : (
              <h2 className="mb-3 text-header leading-7 font-bold tracking-[-0.01em] text-ink-bright wrap-anywhere">
                {rule.title}
              </h2>
            )}
            <Text moved={each} rule={rule} />
          </Fragment>
        );
      })}
      {own}
    </>
  );
}

const NEXT_LINE: Record<MovedNext['kind'], string> = {
  again: 'You start again from the first rule.',
  gaps: 'The change comes back to you once every gap is answered.',
  page: 'The change’s page says where it stands.',
  send: 'You can review it again once it’s checked.',
};

export function MovedScreen({
  moved,
  opened,
  now,
  refusal,
  words,
  onNext,
}: {
  /** What moved, or null when the host refused and the change could not be read again. */
  moved: Exclude<Moved, { kind: 'closed' }> | null;
  opened: EngineChange;
  now: EngineChange;
  /** The host's own words, for a refusal the reads cannot explain. */
  refusal: string | null;
  /** What the operator typed that was not sent. */
  words: string;
  onNext: (next: MovedNext['kind']) => void;
}) {
  const notice =
    moved === null
      ? {
          next: { kind: 'page', label: 'Back to the change' } as const,
          text: `Nothing was approved. ${refusal ?? ''}`.trim(),
          title: 'The change moved while you were reading',
        }
      : movedNotice(moved, now);
  const edited = moved?.kind === 'edited' ? editedAt(now) : undefined;
  const check = latestFinishedCheck(now);
  const gaps = check === undefined ? undefined : gapsTitle(check.findings);
  return (
    <section aria-label={notice.title} className="flex min-h-0 flex-1 flex-col">
      <WalkthroughBody>
        <div role="alert" className="mb-6">
          <StateBanner
            title={notice.title}
            tone="warning"
            dot={<StateMark mark={STATE_MARKS.change.changed_since_check} />}
            age={
              edited === undefined ? undefined : `Edited ${momentName(edited, browserTimeZone())}`
            }
          >
            <BannerText>
              <p>{notice.text}</p>
            </BannerText>
          </StateBanner>
        </div>
        {moved?.kind === 'edited' ? (
          <EditedRules moved={moved} opened={opened} now={now} />
        ) : (
          <WalkthroughHeading>{now.title}</WalkthroughHeading>
        )}
        {moved?.kind === 'sent_back' && now.sent_back !== null && (
          <Part label="Why it went back">
            <Quote className="text-body text-pretty whitespace-pre-line text-ink">
              {now.sent_back.reason}
            </Quote>
          </Part>
        )}
        {moved?.kind === 'checked' && check !== undefined && (
          <>
            <Part label={casesHeading(check)}>
              <CaseRows inset check={check} />
            </Part>
            {gaps !== undefined && (
              <Part label={gaps} ruled>
                <GapQuotes findings={check.findings} />
              </Part>
            )}
          </>
        )}
        {words !== '' && <UnsentWords words={words} />}
      </WalkthroughBody>
      <WalkthroughBar>
        <WalkthroughBarLine>{NEXT_LINE[notice.next.kind]}</WalkthroughBarLine>
        <WalkthroughRow>
          <WalkthroughNext onClick={() => onNext(notice.next.kind)}>
            {notice.next.label}
          </WalkthroughNext>
        </WalkthroughRow>
      </WalkthroughBar>
    </section>
  );
}
