import { useId } from 'react';
import type { ReactNode } from 'react';

import type { EngineChange } from '../../api/guidance-queries';
import { browserTimeZone } from '../../api/queries';
import { momentPhrase } from '../../lib/day-folds';
import { approveLabel, approveQuestion, latestFinishedCheck } from '../../lib/guidance-change';
import { fieldChanges, ruleEffect } from '../../lib/guidance-review';
import { STATE_MARKS } from '../../lib/state-marks';
import type { ChangeRule } from '../../lib/use-change-rules';
import { wordingChange } from '../../lib/wording-marks';
import {
  CaseRows,
  FollowUpLines,
  GapQuotes,
  HELD_REASON,
  MarkRow,
  MarkRows,
  Quote,
  casesHeading,
  gapsTitle,
} from '../guidance-change-parts';
import { MarkKey, MarkedWording } from '../marked-wording';
import {
  WalkthroughBack,
  WalkthroughBar,
  WalkthroughBarLine,
  WalkthroughBody,
  WalkthroughCommit,
  WalkthroughHeading,
  WalkthroughNext,
  WalkthroughNote,
  WalkthroughRow,
  useWalkthroughBusy,
} from '../patterns/walkthrough';
import { ActionButton } from '../ui/action-button';
import { Skeleton } from '../ui/skeleton';
import { Part, RuleLine } from './parts';

/*
 * The walkthrough's steps: one for each rule, what the check found, and the
 * operator's call.
 */

const NOTHING_YET = 'Nothing is approved until the last step.';

/** What a reworded rule would say, then what it says now. */
function Reworded({ rule: { base, draft } }: { rule: ChangeRule }) {
  if (base === null || base === undefined) {
    return <Skeleton className="mt-6 h-40 w-full" />;
  }
  const after = draft.wording ?? '';
  const { added, removed } = wordingChange(base.wording, after);
  const fields = fieldChanges(draft, base);
  const marked = added + removed > 0 || fields.length > 0;
  return (
    <>
      {marked && <MarkKey />}
      {/* With no key, the title's own 12 is half of the label's 24. */}
      <Part label="It would say" className={marked ? undefined : 'mt-3'}>
        <MarkedWording against={base.wording} show="added" size="reading">
          {after}
        </MarkedWording>
      </Part>
      {fields.map(({ after: next, before, field, label }) => (
        <Part key={field} label={`${label}, also changing`}>
          <MarkedWording against={before} show="both">
            {next}
          </MarkedWording>
        </Part>
      ))}
      <Part label="It says now">
        {after === base.wording ? (
          <p className="text-body text-ink">The same. Its wording doesn’t change.</p>
        ) : (
          <>
            {added === 0 && removed === 0 && (
              <p className="mb-2 text-body text-ink">
                Only its layout changes. The words are the same.
              </p>
            )}
            <Quote>
              <MarkedWording against={after} show="removed" cut>
                {base.wording}
              </MarkedWording>
            </Quote>
          </>
        )}
      </Part>
    </>
  );
}

function Added({ rule: { draft } }: { rule: ChangeRule }) {
  const wording = draft.wording ?? '';
  return (
    <>
      <p className="text-body text-ink">A new rule. Approving puts it in force.</p>
      <Part label="It would say">
        <MarkedWording against={wording} show="added" size="reading">
          {wording}
        </MarkedWording>
      </Part>
      <Part label="Why it exists">
        <p className="text-body text-pretty text-ink wrap-anywhere">{draft.why}</p>
      </Part>
      {draft.replaces !== null && (
        <Part label="Takes over from">
          <p className="font-mono text-meta text-ink">{draft.replaces}</p>
        </Part>
      )}
    </>
  );
}

function Retired({ rule: { base } }: { rule: ChangeRule }) {
  if (base === null || base === undefined) {
    return <Skeleton className="mt-6 h-40 w-full" />;
  }
  return (
    <>
      <p className="text-body text-pretty text-ink">
        Approving retires it. Agents would stop reading it, and it stays in history.
      </p>
      <MarkKey marks={['removed']} className="mt-3" />
      <Part label="It says now">
        <MarkedWording against="" show="removed" size="reading">
          {base.wording}
        </MarkedWording>
      </Part>
    </>
  );
}

const RULE_BODY = { add: Added, retire: Retired, reword: Reworded } as const;

/** One rule, in the wording the operator would be approving, over the wording in force. */
export function RuleStep({
  change,
  rule,
  first,
  last,
  onBack,
  onNext,
}: {
  change: EngineChange;
  rule: ChangeRule;
  first: boolean;
  /** No other rule follows. */
  last: boolean;
  onBack: () => void;
  onNext: () => void;
}) {
  const Body = RULE_BODY[rule.draft.action];
  const unread = rule.base === undefined;
  return (
    <section aria-label={rule.title} className="flex min-h-0 flex-1 flex-col">
      <WalkthroughBody>
        <RuleLine rule={rule} />
        <WalkthroughHeading className="mb-3">{rule.title}</WalkthroughHeading>
        <Body rule={rule} />
        <Part label="Why it’s changing">
          <p className="text-body text-pretty whitespace-pre-line text-ink wrap-anywhere">
            {change.reason}
          </p>
        </Part>
      </WalkthroughBody>
      <WalkthroughBar>
        <WalkthroughBarLine>
          {unread
            ? 'The wording in force hasn’t loaded yet, so there is nothing to compare.'
            : NOTHING_YET}
        </WalkthroughBarLine>
        <WalkthroughRow back={<WalkthroughBack disabled={first} onClick={onBack} />}>
          <WalkthroughNext disabled={unread} onClick={onNext}>
            {last ? 'Go to the check' : 'Next rule'}
          </WalkthroughNext>
        </WalkthroughRow>
      </WalkthroughBar>
    </section>
  );
}

/** The latest check's cases, every check's gaps with their answers, and the work that follows. */
export function CheckStep({
  change,
  follows,
  onBack,
  onNext,
}: {
  change: EngineChange;
  /** The linked work as it stands now: a link gates nothing. */
  follows: EngineChange['follow_ups'];
  onBack: () => void;
  onNext: () => void;
}) {
  const check = latestFinishedCheck(change);
  const findings = change.checks.flatMap((each) => each.findings);
  const gaps = gapsTitle(findings);
  return (
    <section aria-label="What the check found" className="flex min-h-0 flex-1 flex-col">
      <WalkthroughBody>
        <WalkthroughHeading className="mb-3">What the check found</WalkthroughHeading>
        {check?.finished_at != null && (
          <>
            <p className="text-body text-pretty text-ink">
              A fresh agent read the new wording{' '}
              {momentPhrase(check.finished_at, browserTimeZone())}.
            </p>
            <Part label={casesHeading({ ...check, current: true })}>
              <CaseRows inset check={{ ...check, current: true }} />
            </Part>
          </>
        )}
        <Part label={gaps ?? 'No gaps'} ruled>
          {gaps === undefined ? (
            <p className="text-body text-ink">It found nothing to answer.</p>
          ) : (
            <GapQuotes findings={findings} />
          )}
        </Part>
        {follows.length > 0 && (
          <Part label="Work that follows" ruled>
            <FollowUpLines rows={follows} />
          </Part>
        )}
      </WalkthroughBody>
      <WalkthroughBar>
        <WalkthroughBarLine>{NOTHING_YET}</WalkthroughBarLine>
        <WalkthroughRow back={<WalkthroughBack onClick={onBack} />}>
          <WalkthroughNext onClick={onNext}>Go to your call</WalkthroughNext>
        </WalkthroughRow>
      </WalkthroughBar>
    </section>
  );
}

/** What approving does the moment it is pressed. */
function effectLine({ drafts }: EngineChange): string {
  if (drafts.every((draft) => draft.action === 'add')) {
    return drafts.length === 1 ? 'The new rule applies at once.' : 'The new rules apply at once.';
  }
  return drafts.every((draft) => draft.action === 'retire')
    ? 'Agents stop reading it at once. The old wording moves to history.'
    : 'The new wording applies at once. The old wording moves to history.';
}

/** The operator's call: what each rule gains or loses, the two ways out, and Approve. */
export function CallStep({
  change,
  rules,
  note,
  held,
  onNote,
  onBack,
  onApprove,
  onSendBack,
  onDecline,
}: {
  change: EngineChange;
  rules: readonly ChangeRule[];
  note: string;
  held: boolean;
  onNote: (note: string) => void;
  onBack: () => void;
  onApprove: () => Promise<void>;
  onSendBack: () => void;
  onDecline: () => void;
}) {
  const count = rules.length;
  const why = useId();
  return (
    <section aria-label="Your call" className="flex min-h-0 flex-1 flex-col">
      <WalkthroughBody>
        <WalkthroughHeading className="mb-3">{approveQuestion(count)}</WalkthroughHeading>
        {count > 1 && (
          <p className="mb-4 text-body text-ink">They change together, or not at all.</p>
        )}
        <MarkRows label="What approving does">
          {rules.map(({ base, draft, title }) => (
            <MarkRow key={draft.rule} mark={STATE_MARKS.check.checked} title={title} word="Checked">
              {ruleEffect(draft, base)}
            </MarkRow>
          ))}
        </MarkRows>
        <Part label="Not ready to approve?">
          <div className="flex flex-wrap gap-3">
            <WayOut held={held} why={why} onClick={onSendBack}>
              Send back…
            </WayOut>
            <WayOut held={held} why={why} onClick={onDecline}>
              Decline this change…
            </WayOut>
          </div>
          <p className="mt-2 text-meta leading-5 text-pretty text-ink-dim">
            Send back keeps the draft for more work. Decline closes it, and the old wording stays.
          </p>
        </Part>
      </WalkthroughBody>
      <WalkthroughBar>
        <WalkthroughBarLine>
          <span id={why}>{held ? HELD_REASON : effectLine(change)}</span>
        </WalkthroughBarLine>
        <WalkthroughRow
          back={<WalkthroughBack onClick={onBack} />}
          note={
            <WalkthroughNote
              label="Note on approving (optional)"
              placeholder="Note on approving (optional)"
              value={note}
              onChange={onNote}
            />
          }
        >
          <WalkthroughCommit
            aria-disabled={held ? true : undefined}
            aria-describedby={why}
            onCommit={() => (held ? undefined : onApprove())}
            pendingLabel="Approving…"
          >
            {approveLabel(count)}
          </WalkthroughCommit>
        </WalkthroughRow>
      </WalkthroughBar>
    </section>
  );
}

/** Send back or Decline: each opens the dialog that asks why. */
function WayOut({
  held,
  why,
  onClick,
  children,
}: {
  held: boolean;
  why: string;
  onClick: () => void;
  children: ReactNode;
}) {
  const busy = useWalkthroughBusy();
  return (
    <ActionButton
      size="header"
      variant="pageOutline"
      disabled={busy}
      aria-disabled={held ? true : undefined}
      aria-describedby={held ? why : undefined}
      onClick={() => {
        if (!held) {
          onClick();
        }
      }}
    >
      {children}
    </ActionButton>
  );
}
