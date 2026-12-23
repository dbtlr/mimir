import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import type { ReactNode, Ref } from 'react';

import { guidanceChangeQuery, guidanceChangesQuery } from '../api/guidance-queries';
import { cn } from '../lib/cn';
import { connectivity, useBrowserOnline } from '../lib/connectivity';
import type { ConnectivitySource } from '../lib/connectivity';
import { STATE_MARKS } from '../lib/state-marks';
import { NEW_CHANGE } from './guidance-edit-model';
import type { Moved, TypedReason, TypedReasons } from './guidance-edit-model';
import { MarkdownBody } from './markdown-body';
import { MarkKey, MarkedWording } from './marked-wording';
import { BLOCK_PROPS } from './patterns/form-block';
import { FormField, FormGrowTextArea } from './patterns/form-sheet';
import { BannerActions, BannerText, StateBanner } from './patterns/state-banner';
import { ActionButton } from './ui/action-button';
import { Select, SelectContent, SelectItem, SelectTrigger } from './ui/select';
import { StateMark } from './ui/state-mark';

/*
 * The parts every guidance sheet shares: the change a draft goes into and its
 * reason, the line that says typed text was kept, and the card that says what
 * moved while the operator wrote.
 */

/** Why a sheet's Save is held; its text stays where it is. */
export const HELD_NOTE = 'You’re offline. Your text stays here until you can save it.';

/** Whether a sheet's Save is held: the browser is offline, or the host stopped answering its reads. */
export function useSaveHeld(reads: readonly ConnectivitySource[]): boolean {
  const online = useBrowserOnline();
  return !online || connectivity(reads).offline;
}

/** The reason a sheet shows for the change picked: the one typed, else the one the change has. */
export type ShownReason = TypedReason & {
  /** False until the picked change is read, while its reason is unknown. */
  ready: boolean;
};

export function useShownReason(choice: string, typed: TypedReasons): ShownReason {
  const change = useQuery({ ...guidanceChangeQuery(choice), enabled: choice !== NEW_CHANGE });
  const kept = typed[choice];
  if (kept !== undefined) {
    return { ...kept, ready: true };
  }
  const reason = choice === NEW_CHANGE ? '' : change.data?.reason;
  return { from: reason ?? '', ready: reason !== undefined, text: reason ?? '' };
}

/**
 * The change a draft goes into, and why it is changing. A rule an open change
 * holds is already in it, so the picker shows that change and cannot move.
 */
export function ChangeFields({
  projectKey,
  choice,
  locked = false,
  onChoice,
  reason,
  onReason,
  reasonRef,
}: {
  projectKey: string;
  choice: string;
  locked?: boolean;
  onChoice: (choice: string) => void;
  reason: ShownReason;
  onReason: (reason: TypedReason) => void;
  /** The reason's box, for a sheet that opens on it. */
  reasonRef?: Ref<HTMLTextAreaElement>;
}) {
  const changes = useQuery(guidanceChangesQuery(projectKey));
  const picked = useQuery({ ...guidanceChangeQuery(choice), enabled: choice !== NEW_CHANGE });
  const open = changes.data ?? [];
  const titleOf = (id: string) =>
    id === NEW_CHANGE
      ? 'New change'
      : (open.find((change) => change.id === id)?.title ?? picked.data?.title ?? id);
  return (
    <>
      <FormField
        label="Change"
        choice
        help={
          locked
            ? 'This rule’s draft is already in this change. Rules in one change are approved together or not at all.'
            : 'Rules in one change are approved together or not at all.'
        }
      >
        <Select
          disabled={locked}
          value={choice}
          onValueChange={(next) => {
            if (next !== null) {
              onChoice(next);
            }
          }}
        >
          <SelectTrigger className="min-w-[min(11rem,100%)]">{titleOf(choice)}</SelectTrigger>
          <SelectContent label="Change">
            {[NEW_CHANGE, ...open.map((change) => change.id)].map((id) => (
              <SelectItem key={id} value={id} label={titleOf(id)}>
                {titleOf(id)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FormField>
      <FormField label="Why it’s changing">
        <FormGrowTextArea
          ref={reasonRef}
          value={reason.text}
          readOnly={!reason.ready}
          onChange={(event) => {
            onReason({ from: reason.from, text: event.target.value });
          }}
        />
      </FormField>
    </>
  );
}

/** A text button in a line of help: 44 tall on a phone and 36 from 768, around the line's 20. */
function LineButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'relative ml-1 rounded-sm font-medium text-accent-foreground underline underline-offset-3 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent',
        "after:absolute after:-inset-x-1 after:-inset-y-3 after:content-[''] md:after:-inset-y-2",
      )}
    >
      {children}
    </button>
  );
}

/**
 * Says a sheet opened on text typed before and never saved, and offers the
 * saved text; or, once that was taken, the way back to what was typed.
 */
export function KeptLine(props: { onStartOver: () => void } | { onUndo: () => void }) {
  const cleared = 'onUndo' in props;
  return (
    <p
      {...BLOCK_PROPS}
      role="status"
      className={cn(BLOCK_PROPS.className, 'm-0 text-meta leading-5 text-ink-dim')}
    >
      {cleared ? 'What you typed is cleared.' : 'You typed this earlier and didn’t save it.'}
      <LineButton onClick={cleared ? props.onUndo : props.onStartOver}>
        {cleared ? 'Undo' : 'Start over'}
      </LineButton>
    </p>
  );
}

/** Words that are in force or newer, quoted on a sheet: a 2px `line-bright` rule, 12 before them. */
export function Quoted({ children }: { children: ReactNode }) {
  return <div className="border-l-2 border-line-bright pl-3">{children}</div>;
}

function NewerPart({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="mt-3">
      <p className="mt-0 mb-1 text-meta font-semibold text-ink-dim">{label}</p>
      <Quoted>{children}</Quoted>
    </div>
  );
}

/** A field of plain words, as it reads now. */
function NewerLine({ label, children }: { label: string; children: string }) {
  return (
    <NewerPart label={label}>
      <p className="m-0 text-body leading-[23px] text-ink">{children}</p>
    </NewerPart>
  );
}

/**
 * What moved while the operator wrote: the newer words, marked against the ones
 * they replaced, above the text typed, which stays as it was. It takes focus as
 * it mounts, so it is read and scrolled to before Save is pressed again; the
 * caller keys it by the refusal it answers.
 */
export function MovedCard({ moved, onDiscard }: { moved: Moved; onDiscard?: () => void }) {
  const card = useRef<HTMLElement>(null);
  useEffect(() => {
    card.current?.focus();
  }, []);
  const { newer } = moved;
  return (
    <div {...BLOCK_PROPS}>
      <StateBanner
        ref={card}
        tone="warning"
        title={moved.title}
        dot={<StateMark mark={STATE_MARKS.signal.warning} />}
      >
        <BannerText>{moved.says}</BannerText>
        {newer?.title !== undefined && <NewerLine label="The title now">{newer.title}</NewerLine>}
        {newer?.wording !== undefined && (
          <NewerPart label="The wording now">
            <MarkKey className="mb-2" />
            <MarkedWording against={newer.against} show="both" cut>
              {newer.wording}
            </MarkedWording>
          </NewerPart>
        )}
        {newer?.applies_to !== undefined && (
          <NewerLine label="Applies to, now">{newer.applies_to}</NewerLine>
        )}
        {newer?.why !== undefined && <NewerLine label="Why it exists, now">{newer.why}</NewerLine>}
        {newer?.reason !== undefined && (
          <NewerPart label="The reason now">
            <MarkdownBody size="body">{newer.reason}</MarkdownBody>
          </NewerPart>
        )}
        {onDiscard !== undefined && (
          <BannerActions>
            <ActionButton size="header" variant="formOutline" onClick={onDiscard}>
              Use the newer text
            </ActionButton>
          </BannerActions>
        )}
      </StateBanner>
    </div>
  );
}
