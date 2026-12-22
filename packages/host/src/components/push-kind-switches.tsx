import type { InboxKind } from '@mimir/contract';
import { onlineManager } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import type { PushDevice } from '../api/fns/push';
import { cn } from '../lib/cn';
import { SWITCH_OFFLINE_TEXT } from '../lib/connectivity';
import { saveKind } from '../lib/push-actions';
import { HEAL_RUNNING_TEXT, KIND_NAMES, KIND_SAVE_FAILED_TEXT } from '../lib/push-text';
import { usePushBrowser } from '../lib/use-push-browser';
import { useLeaveFocus } from './patterns/leave-focus';
import { SETTINGS_ANSWER, SETTINGS_NOTE } from './settings-page';
import { Switch, SWITCH_HELD_OFFLINE } from './ui/switch';

/*
 * The switches that choose which kinds notify one browser, one per kind with
 * Notify on for every device: this browser's group on the Notifications page,
 * and another row's sheet or dialog. A kind left out keeps its mute, unseen,
 * for when it returns, until Turn off forgets this browser's row and every mute
 * with it. A switch saves its one kind when it flips; it shows the
 * new position and holds until the host answers, and returns with a sentence
 * when the save fails. Offline it does not flip, and the same line says why.
 */

export type KindSwitchesProps = {
  device: PushDevice;
  /** The kinds with Notify on, the only ones a switch here can narrow. */
  kinds: readonly InboxKind[];
  /** This browser's own row: a save waits for a running heal and keeps the record. */
  own: boolean;
  /** The page is running Turn on, Turn off, or a reset. */
  disabled?: boolean;
  /** The page's host read is failing: the switches hold, and keep focus. */
  offline: boolean;
  /** A save landed: the page applies that one kind's change to the row it shows. */
  onSaved: (endpoint: string, kind: InboxKind, muted: boolean) => void;
  /** The host no longer holds the row; given the endpoint the save was for. */
  onGone: (endpoint: string) => void;
  /** Whether any save is running, for the page to hold Turn off and Reset. */
  onSavingChange?: (saving: boolean) => void;
  /** The list's own classes: a card on the page, a bordered block in a sheet or dialog. */
  className?: string;
  /** A line under the switches before the page's answers. */
  footnote?: string;
  /** The line when every kind listed is off, naming this browser or the row's. */
  everyOffText: string;
};

/** One kind's row. Should its kind lose Notify while the switch holds focus, focus moves on. */
function KindRow({ kind, children }: { kind: InboxKind; children: ReactNode }) {
  const row = useRef<HTMLLIElement>(null);
  useLeaveFocus(row);
  return (
    <li ref={row} data-row-id={kind} data-row-actions="">
      {children}
    </li>
  );
}

export function KindSwitches({
  device,
  kinds,
  own,
  disabled = false,
  offline,
  onSaved,
  onGone,
  onSavingChange,
  className,
  footnote,
  everyOffText,
}: KindSwitchesProps) {
  const browser = usePushBrowser();
  const nameId = useId();
  /** Each running save's kind and the position it shows. */
  const [pending, setPending] = useState<Partial<Record<InboxKind, boolean>>>({});
  const [failure, setFailure] = useState<string | undefined>();
  const saving = useRef(0);

  const mutedNow = (kind: InboxKind) => pending[kind] ?? device.mutedKinds.includes(kind);
  const everyOff = kinds.every(mutedNow);

  const track = (step: 1 | -1) => {
    saving.current += step;
    onSavingChange?.(saving.current > 0);
  };

  const flip = async (kind: InboxKind, notify: boolean) => {
    if (!onlineManager.isOnline()) {
      setFailure(SWITCH_OFFLINE_TEXT);
      return;
    }
    const muted = !notify;
    setFailure(undefined);
    setPending((running) => ({ ...running, [kind]: muted }));
    track(1);
    try {
      const answer = await saveKind(browser, {
        endpoint: device.endpoint,
        inboxKind: kind,
        muted,
        own,
        rowMuted: device.mutedKinds,
      });
      if (answer.state === 'saved') {
        onSaved(device.endpoint, kind, muted);
      } else if (answer.state === 'not_found') {
        onGone(device.endpoint);
      } else {
        setFailure(answer.state === 'busy' ? HEAL_RUNNING_TEXT : KIND_SAVE_FAILED_TEXT);
      }
    } catch {
      setFailure(KIND_SAVE_FAILED_TEXT);
    } finally {
      setPending((running) => {
        const { [kind]: _settled, ...rest } = running;
        return rest;
      });
      track(-1);
    }
  };

  return (
    <>
      <ul className={cn('divide-y divide-line', className)}>
        {kinds.map((kind) => (
          <KindRow key={kind} kind={kind}>
            {/* The row is the switch's label, so tapping its text flips it. */}
            <label className="flex min-h-11 cursor-pointer items-center gap-3 px-4 py-2">
              <span
                id={`${nameId}-${kind}`}
                className="flex-1 text-label font-medium text-ink-bright"
              >
                {KIND_NAMES[kind]}
              </span>
              <Switch
                aria-labelledby={`${nameId}-${kind}`}
                checked={!mutedNow(kind)}
                className={cn(offline && SWITCH_HELD_OFFLINE)}
                disabled={disabled}
                // Held, not disabled, while it saves or offline: a disabled switch drops keyboard focus.
                readOnly={offline || pending[kind] !== undefined}
                onCheckedChange={(notify) => void flip(kind, notify)}
              />
            </label>
          </KindRow>
        ))}
      </ul>
      {footnote !== undefined && <p className={SETTINGS_NOTE}>{footnote}</p>}
      <div aria-live="polite" className={SETTINGS_ANSWER}>
        {failure !== undefined && <p className="font-medium text-ink-bright">{failure}</p>}
        {everyOff && <p>{everyOffText}</p>}
      </div>
    </>
  );
}
