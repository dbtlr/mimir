import type { EngineChange } from '../../api/guidance-queries';
import { inForceTitle } from '../../lib/guidance-change';
import { STATE_MARKS } from '../../lib/state-marks';
import { BackLink } from '../decisions-walkthrough/page-link';
import { FollowUpLines, Quote } from '../guidance-change-parts';
import { WalkthroughBody, WalkthroughHeading } from '../patterns/walkthrough';
import { actionButtonVariants } from '../ui/action-button';
import { StateBadge } from '../ui/status-badge';
import { Part, UnsentWords } from './parts';

/** What agents read from now on, by what the change did. */
function agentsRead(drafts: EngineChange['drafts']): string {
  const retires = drafts.some((draft) => draft.action === 'retire');
  if (drafts.every((draft) => draft.action === 'retire')) {
    return 'Agents no longer read what it retired.';
  }
  const rest = drafts.some((draft) => draft.action === 'reword')
    ? 'Agents read the new wording from now on.'
    : 'Agents read the new rules from now on.';
  return retires ? `${rest} They no longer read what it retired.` : rest;
}

/**
 * How the change ended: approved here, or ruled on elsewhere while it was
 * being read, which says so and that nothing pressed here was sent.
 */
export function DoneScreen({
  change,
  elsewhere,
  words,
}: {
  change: EngineChange;
  elsewhere: boolean;
  /** What the operator typed that was not sent. */
  words: string;
}) {
  const approved = change.lifecycle === 'approved';
  const retires = change.drafts.some((draft) => draft.action === 'retire');
  const ended = change.lifecycle === 'withdrawn' ? 'withdrawn' : 'declined';
  const reason = change.outcome_reason?.trim() ?? '';
  let badge = <StateBadge mark={STATE_MARKS.rule.in_force} label="In force" />;
  if (!approved) {
    badge = (
      <StateBadge
        mark={STATE_MARKS.change[ended]}
        label={ended === 'declined' ? 'Declined' : 'Withdrawn'}
      />
    );
  } else if (retires) {
    badge = <StateBadge mark={STATE_MARKS.change.approved} label="Approved" />;
  }
  return (
    <section aria-label="Result" className="flex min-h-0 flex-1 flex-col">
      <WalkthroughBody>
        <div className="mb-3">{badge}</div>
        <WalkthroughHeading className="mb-3">
          {approved ? inForceTitle(change.drafts) : `This change was ${ended}`}
        </WalkthroughHeading>
        <p className="text-body text-pretty text-ink">
          {elsewhere && `It was ${approved ? 'approved' : ended} while you were reading. `}
          {approved ? agentsRead(change.drafts) : 'Nothing in it took effect.'}
        </p>
        {elsewhere && reason !== '' && (
          <Part label={approved ? 'The note with it' : 'Why'}>
            <Quote className="text-body text-pretty whitespace-pre-line text-ink">{reason}</Quote>
          </Part>
        )}
        {elsewhere && words !== '' && <UnsentWords words={words} />}
        {change.follow_ups.length > 0 && (
          <Part label="Work that follows" ruled>
            <FollowUpLines rows={change.follow_ups} />
          </Part>
        )}
        <div className="mt-6">
          <BackLink
            target={{
              link: { params: { key: change.project_key }, to: '/p/$key/guidance' },
              path: `/p/${change.project_key}/guidance`,
            }}
            className={actionButtonVariants({ size: 'header', variant: 'action' })}
          >
            Back to guidance
          </BackLink>
        </div>
      </WalkthroughBody>
    </section>
  );
}
