import { Link } from '@tanstack/react-router';
import { useRef, useState, useSyncExternalStore } from 'react';

import { useFocusHandoff } from '../lib/focus-main';
import type { TurnOnOutcome } from '../lib/push-actions';
import { couldSuggestTurningOn, suggestsTurningOn } from '../lib/push-this-device';
import { usePushBrowser } from '../lib/use-push-browser';
import { suggestionNotice, usePushControl } from '../lib/use-push-control';
import type { PushNotice } from '../lib/use-push-control';
import { ConfirmCard } from './ui/confirm-card';

/*
 * Home's one-time card suggesting notifications (ADR 0045,
 * MMR-734). It shows only when Turn on would work right away from a tap, and
 * Turn on or Not now retires it in this browser for good. Settings ›
 * Notifications stays the place for every other state.
 */

const TITLE = 'Get notified when something needs you';

/** How far this mount got with the card: unanswered, turning on, done turning on with why it did not work, or put away. */
type Answer = 'open' | 'turning_on' | { notice: PushNotice } | 'gone';

/**
 * The card, when this browser could take it. Whether it could is read at
 * mount from the browser alone, so a browser that cannot asks the host
 * nothing, and an answer given while the page is open keeps the card up to
 * show its outcome.
 */
export function PushSuggestion({ offline }: { offline: boolean }) {
  const browser = usePushBrowser();
  const [eligible] = useState(
    () => couldSuggestTurningOn(browser.snapshot()) && !browser.suggestionAnswered(),
  );
  return eligible ? <PushSuggestionCard offline={offline} /> : null;
}

function PushSuggestionCard({ offline }: { offline: boolean }) {
  const control = usePushControl();
  const [answer, setAnswer] = useState<Answer>('open');
  const frame = useRef<HTMLElement>(null);
  const { browser } = control;
  // Read live: another tab may answer while this one is open, or before the host's status loads.
  const answeredElsewhere = useSyncExternalStore(
    browser.watchSuggestion,
    browser.suggestionAnswered,
    () => false,
  );
  // Only a Turn on that ended subscribed takes the card away; any other answer stays to say why (MMR-834).
  const gone = answer === 'gone';
  const visible =
    !gone &&
    (answer !== 'open' ||
      (!answeredElsewhere && suggestsTurningOn(control.state, browser.snapshot())));

  /** Turn on, then leave when this browser ended on, or stay to say why it did not. */
  const turnOn = async () => {
    let outcome: TurnOnOutcome | undefined;
    try {
      // Nothing is awaited before this call, so the permission prompt keeps the click's activation.
      outcome = await control.turnOn();
    } catch {
      // One that throws did not turn on, and says so as one that never ran.
      outcome = undefined;
    }
    const notice = suggestionNotice(outcome);
    setAnswer(notice === undefined ? 'gone' : { notice });
  };

  // A card that leaves holding focus takes the focused control with it: hand focus to the page.
  useFocusHandoff({ block: frame, present: visible });

  if (!visible) {
    return null;
  }

  if (answer === 'open') {
    return (
      <ConfirmCard
        ref={frame}
        title={TITLE}
        // Needs you leads the page, so the suggestion takes no solid button (ADR 0019 §1).
        confirm={{
          disabled: offline,
          label: 'Turn on',
          onClick: () => {
            setAnswer('turning_on');
            // Called from the click itself: the permission prompt needs the user's activation.
            // Turn on records the answer in this browser.
            void turnOn();
            // The buttons leave while it runs: keep focus in the card.
            frame.current?.focus();
          },
          variant: 'outline',
        }}
        cancel={{
          disabled: offline,
          label: 'Not now',
          onClick: () => {
            browser.answerSuggestion();
            setAnswer('gone');
          },
        }}
      >
        This browser shows a notification when a record waits on you. You can turn it off any time
        in Settings › Notifications.
      </ConfirmCard>
    );
  }

  // Turning on: the card stays while it runs, and afterwards only to say why it did not work.
  const running = answer === 'turning_on';
  const notice = typeof answer === 'object' ? answer.notice : undefined;
  return (
    <ConfirmCard
      ref={frame}
      title={TITLE}
      notice={
        notice !== undefined && (
          <p className="flex flex-col gap-1">
            <span>
              {notice.text}
              {notice.link !== undefined && (
                <>
                  {' '}
                  <a href={notice.link} className="text-accent underline">
                    {notice.link}
                  </a>
                </>
              )}
            </span>
            <Link to="/settings/notifications" className="text-accent underline">
              Turn on in Settings › Notifications
            </Link>
          </p>
        )
      }
      cancel={
        running
          ? undefined
          : {
              autoFocus: true,
              label: 'Close',
              onClick: () => {
                setAnswer('gone');
              },
            }
      }
    >
      {running ? 'Turning notifications on…' : undefined}
    </ConfirmCard>
  );
}
