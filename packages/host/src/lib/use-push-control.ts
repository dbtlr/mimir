import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { pushDevicesQuery, pushStatusQuery, PUSH_QUERY_ROOT } from '../api/push-queries';
import { turnOff, turnOn } from './push-actions';
import type { TurnOnOutcome } from './push-actions';
import { TURN_ON_BLOCKED_TEXT, TURN_ON_FAILED_TEXT } from './push-text';
import { useThisDevice } from './use-this-device';

/** The one-line answer to an action, with a link when it names an address. */
export type PushNotice = { text: string; link?: string };

/** What a Turn on answers, or nothing when the state the page shows next says it. */
export function turnOnNotice(outcome: TurnOnOutcome): PushNotice | undefined {
  switch (outcome.kind) {
    case 'subscribed': {
      return undefined;
    }
    case 'refused': {
      return { link: outcome.link, text: outcome.message };
    }
    case 'failed':
    case 'busy': {
      return { text: outcome.message };
    }
    case 'not_granted': {
      // A denial shows the blocked state, which says how to undo it.
      return outcome.permission === 'denied'
        ? undefined
        : { text: 'Notifications were not turned on. Turn on again to be asked.' };
    }
    default: {
      const _exhaustive: never = outcome;
      return _exhaustive;
    }
  }
}

/**
 * What Home's card says after a Turn on (MMR-734, MMR-834): nothing only when
 * this browser ended subscribed, the one outcome after which the card leaves.
 * The card has no blocked state to show, so a denial says so and the card's
 * link leads to the page that says how to undo it; a Turn on that never ran
 * reads as one that failed.
 */
export function suggestionNotice(outcome: TurnOnOutcome | undefined): PushNotice | undefined {
  if (outcome === undefined) {
    return { text: TURN_ON_FAILED_TEXT };
  }
  if (outcome.kind === 'not_granted' && outcome.permission === 'denied') {
    return { text: TURN_ON_BLOCKED_TEXT };
  }
  return turnOnNotice(outcome);
}

/**
 * This browser's notification control (ADR 0045, MMR-711) for any surface
 * that offers it: its state, Turn on and Turn off with their answers, and a
 * busy flag. Every action ends idle and rereads the host and the browser, even
 * when it throws.
 */
export function usePushControl() {
  const client = useQueryClient();
  const thisDevice = useThisDevice();
  const { browser, refresh, state, status } = thisDevice;
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<PushNotice | undefined>();

  const reload = async () => {
    await client.invalidateQueries({ queryKey: PUSH_QUERY_ROOT });
    refresh();
  };

  /** Run `action` with the control busy and the last answer cleared. */
  const whileBusy = async (action: () => Promise<void>) => {
    setBusy(true);
    setNotice(undefined);
    try {
      await action();
    } finally {
      setBusy(false);
      await reload();
    }
  };

  /** Answers what Turn on did, or undefined when the host's channel was not ready and nothing ran. */
  const turnOnHere = async (): Promise<TurnOnOutcome | undefined> => {
    if (status?.state !== 'ready') {
      return undefined;
    }
    const ready = status;
    // Asking from any surface answers Home's suggestion (MMR-734).
    browser.answerSuggestion();
    // Started from the click itself: the permission prompt needs the user's activation.
    setBusy(true);
    setNotice(undefined);
    try {
      const outcome = await turnOn(
        browser,
        ready,
        async () => client.fetchQuery({ ...pushStatusQuery, staleTime: 0 }),
        async () => client.fetchQuery({ ...pushDevicesQuery, staleTime: 0 }),
      );
      setNotice(turnOnNotice(outcome));
      return outcome;
    } finally {
      setBusy(false);
      // The answer stands without the reread, so a stalled refetch never holds Home's card on "Turning on…".
      void reload();
    }
  };

  const turnOffHere = async () => {
    if (state.kind !== 'on') {
      return;
    }
    const { endpoint } = state.device;
    await whileBusy(async () => {
      try {
        const outcome = await turnOff(browser, endpoint);
        if (outcome.kind === 'busy') {
          setNotice({ text: outcome.message });
        }
      } catch {
        setNotice({ text: "This browser couldn't be turned off. Try again." });
      }
    });
  };

  return {
    ...thisDevice,
    busy,
    notice,
    reload,
    setNotice,
    turnOff: turnOffHere,
    turnOn: turnOnHere,
    whileBusy,
  };
}
