import type { WorkflowStep } from '@mimir/contract';
import { WORKFLOW_STEP_VALUES } from '@mimir/contract';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode, Ref } from 'react';

import { browserTimeZone } from '../api/queries';
import { useSwitchWorkflow } from '../api/workflow-queries';
import { dayWord } from '../lib/agreement';
import { STATE_MARKS } from '../lib/state-marks';
import { useMediaQuery } from '../lib/use-media-query';
import { placeName, valueAt } from '../lib/workflow-draft';
import type { WorkflowPlace } from '../lib/workflow-draft';
import type { WorkflowView } from '../lib/workflow-save';
import { movedSince, stateWord } from '../lib/workflow-switch';
import type { MovedSince } from '../lib/workflow-switch';
import { FactRow, Facts } from './patterns/facts';
import { DOUBLE_PRESS_MS } from './patterns/feed/double-press';
import { BLOCK_PROPS } from './patterns/form-block';
import { FormSheet } from './patterns/form-sheet';
import { toast } from './patterns/notice';
import type { FinalFocus } from './patterns/opener';
import { useOpeningKey } from './patterns/opening';
import { BannerFacts, BannerText, StateBanner, pointAtBanner } from './patterns/state-banner';
import { StateMark } from './ui/state-mark';
import { PlaceValue } from './workflow-parts';
import { placeLabel, setPlaces, stepName } from './workflow-words';

/*
 * Turning a project's workflow on or off (MMR-1212). Both ways open a sheet to
 * read first, so what the saved revision does is on screen before the one press
 * that switches. A draft stays apart from all of it.
 */

/** Thrown to keep the sheet open when the workflow did not switch: the sheet already says why. */
class NotSwitchedError extends Error {
  override name = 'NotSwitchedError';
}

/** Words that read as one: they go to the next line together, and break only where even that is too narrow. */
function Together({ children }: { children: ReactNode }) {
  return <span className="inline-block max-w-full">{children}</span>;
}

/** A form's one measure for prose, 440 at the default text size, which grows with it. */
const PROSE = 'm-0 max-w-[27.5rem] text-pretty';
const HEADING = 'm-0 scroll-mt-6 text-base leading-6 font-semibold text-ink-bright';

/** What the page and the sheet say while nothing can be sent. */
export function SwitchOffline({ enabled, unsure = false }: { enabled: boolean; unsure?: boolean }) {
  return (
    <>
      You’re offline.{' '}
      {unsure
        ? `The host didn’t answer your last press, so the workflow may be ${stateWord(!enabled)}.`
        : `The workflow was ${stateWord(enabled)} at the last sync.`}{' '}
      Nothing will be sent when <Together>you reconnect.</Together>
    </>
  );
}

/** The saved settings in a sentence: "revision 3", or "the defaults" before any save. */
export const settingsName = (revision: number): string =>
  revision === 0 ? 'the defaults' : `revision ${String(revision)}`;

/** The least an ID's last line holds, so none is left with one character. */
const LEAST_TAIL = 6;

/** An ID split where it may wrap: before the last run of hyphenated parts that is long enough. */
function splitName(name: string): [head: string, tail: string] {
  const parts = name.split('-');
  let tail = parts.pop() ?? '';
  while (parts.length > 0 && tail.length < LEAST_TAIL) {
    tail = `${parts.pop() ?? ''}-${tail}`;
  }
  return [parts.length === 0 ? '' : `${parts.join('-')}-`, tail];
}

/** A skill or a model ID in the sheet's prose and facts, with the mark that follows it kept on its last line. */
function Name({ children, mark = '' }: { children: string; mark?: string }) {
  const [head, tail] = splitName(children);
  const mono = 'font-mono [font-size-adjust:var(--mono-adjust)]';
  return (
    <span className="inline-block max-w-full wrap-anywhere">
      <span className={mono}>{head}</span>
      <span className="inline-block max-w-full wrap-anywhere">
        <span className={mono}>{tail}</span>
        {mark}
      </span>
    </span>
  );
}

/** Everything a step waits for that an agent might not have, or nothing for a step with no such choice. */
function StepWaits({ step, view: { settings } }: { step: WorkflowStep; view: WorkflowView }) {
  const { skill } = settings.steps[step];
  const { judge_model: judge, reviewer_model: reviewer } = settings.fields;
  const models = step === 'review' ? [reviewer, judge].filter((id) => id !== null) : [];
  const [first, second] = models;
  return (
    <>
      {stepName(step)} pauses if{' '}
      {skill !== null && (
        <>
          an agent can’t find <Name mark={first === undefined ? '.' : ''}>{skill}</Name>
        </>
      )}
      {skill !== null && first !== undefined && ' or '}
      {first !== undefined && (
        <>
          no authorized provider offers <Name mark={second === undefined ? '.' : ''}>{first}</Name>
        </>
      )}
      {second !== undefined && (
        <>
          {' '}
          for the reviewer or <Name>{second}</Name> for the Judge.
        </>
      )}
    </>
  );
}

const mayWait = (step: WorkflowStep, { settings: { fields, steps } }: WorkflowView): boolean =>
  steps[step].skill !== null ||
  (step === 'review' && (fields.reviewer_model !== null || fields.judge_model !== null));

type Effect = { key: string; says: ReactNode };

function effectsOfOn(view: WorkflowView): Effect[] {
  return [
    {
      key: 'from-now',
      says: `Agents use ${settingsName(view.revision)} for each step they start from now on. A step already under way finishes as it began.`,
    },
    {
      key: 'approval',
      says: (
        <>
          A task needs your approval and your <Together>go-ahead</Together> before an agent starts
          it. Turning this on gives neither.
        </>
      ),
    },
    ...WORKFLOW_STEP_VALUES.filter((step) => mayWait(step, view)).map((step) => ({
      key: step,
      says: <StepWaits step={step} view={view} />,
    })),
    ...(view.settings.fields.merge_owner === 'agent'
      ? [{ key: 'merge', says: 'The agent merges only where you agree to that.' }]
      : []),
    {
      key: 'later',
      says: (
        <>
          A later save applies to steps that <Together>haven’t started.</Together>
        </>
      ),
    },
  ];
}

/** What stays saved when the workflow goes off: the revision, the draft, both, or nothing to name. */
function kept({ revision }: WorkflowView, draft: boolean): string | undefined {
  if (revision === 0) {
    return draft ? 'Your draft stays as it is.' : undefined;
  }
  return `Revision ${String(revision)} stays saved${draft ? ', and your draft stays as it is' : ''}.`;
}

function effectsOfOff(view: WorkflowView, draft: boolean): Effect[] {
  const stays = kept(view, draft);
  return [
    {
      key: 'under-way',
      says: 'A step under way finishes with the settings it started with, even if another agent takes it over. Later steps follow the project’s ordinary process.',
    },
    {
      key: 'approval',
      says: (
        <>
          Mimir stops requiring your approval and <Together>go-ahead</Together> before a task
          starts.
        </>
      ),
    },
    {
      key: 'stands',
      says: 'Approvals, holds and merge limits you’ve already set still stand. Nothing is merged or restarted.',
    },
    ...(stays === undefined ? [] : [{ key: 'stays', says: stays }]),
  ];
}

/** What the sheet has on screen: the settings a press names, and what the last press ran into. */
type Reviewed = {
  /** The opening it belongs to (`useOpeningKey`). */
  opening: number;
  view: WorkflowView;
  moved?: MovedSince;
  failure?: { note: string; unsure: boolean };
};

/**
 * The review before the workflow is switched, over the saved settings as they
 * were when it opened. A press that finds others switches nothing: the sheet
 * turns to them, says what changed, and waits for another press.
 */
export function WorkflowSwitch({
  project,
  open,
  onClose,
  newest,
  changes,
  offline,
  finalFocus,
}: {
  project: string;
  open: boolean;
  onClose: () => void;
  /** The newest settings read, which a new opening starts from. */
  newest: WorkflowView;
  /** How many unsaved changes the draft holds. */
  changes: number;
  offline: boolean;
  finalFocus: FinalFocus;
}) {
  const press = useSwitchWorkflow(project);
  const opening = useOpeningKey(open);
  const [shown, setReviewed] = useState<Reviewed>(() => ({ opening, view: newest }));
  let reviewed = shown;
  if (reviewed.opening !== opening) {
    reviewed = { opening, view: newest };
    setReviewed(reviewed);
  }
  const { failure, moved, view } = reviewed;
  const banner = useRef<HTMLElement>(null);
  const movedAt = useRef(Number.NEGATIVE_INFINITY);
  /** The Notice of the last switch, by its id. */
  const notice = useRef<string | null>(null);
  useEffect(() => {
    // It speaks of the state before this review, and on a phone it would cover the review's top.
    if (open && notice.current !== null) {
      toast.dismiss(notice.current);
      notice.current = null;
    }
  }, [open]);

  // A stale press: the operator reads what changed first.
  useEffect(() => {
    if (moved !== undefined && banner.current !== null) {
      pointAtBanner(banner.current);
    }
  }, [moved]);

  const commit = async () => {
    // A second press meant for the settings before never switches over the ones that took their place.
    if (performance.now() - movedAt.current < DOUBLE_PRESS_MS) {
      throw new NotSwitchedError();
    }
    const outcome = await press.mutateAsync(view);
    if (outcome.kind === 'failed') {
      const { note, unsure = false } = outcome;
      setReviewed({ ...reviewed, failure: { note, unsure } });
      throw new NotSwitchedError();
    }
    if (outcome.kind === 'moved') {
      const { latest } = outcome;
      setReviewed({ moved: movedSince(view, latest), opening, view: latest });
      movedAt.current = performance.now();
      throw new NotSwitchedError();
    }
    notice.current = toast.success(
      <Switched view={outcome.view} already={outcome.kind === 'already'} />,
    );
  };

  const on = !view.enabled;
  const name = settingsName(view.revision);
  let note: ReactNode = on
    ? 'You can turn it off here at any time.'
    : 'You can turn it on again here.';
  if (press.isPending) {
    note = on ? `Turning on with ${name}.` : 'Turning off.';
  } else if (offline) {
    note = <SwitchOffline enabled={view.enabled} unsure={failure?.unsure ?? false} />;
  } else if (failure !== undefined) {
    ({ note } = failure);
  } else if (on && changes > 0) {
    note =
      changes === 1
        ? 'Your unsaved change stays in the draft.'
        : `Your ${String(changes)} unsaved changes stay in the draft.`;
  }
  let commitLabel = on ? `Turn on with ${name}` : 'Turn off';
  if (press.isPending) {
    commitLabel = on ? 'Turning on…' : 'Turning off…';
  }

  return (
    <FormSheet
      reading
      open={open}
      onClose={onClose}
      title={on ? 'Turn on the workflow' : 'Turn off the workflow'}
      context={on ? <SavedLine view={view} /> : <UsedLine name={name} />}
      commitLabel={commitLabel}
      commitHeld={offline}
      onCommit={commit}
      note={<span role="status">{note}</span>}
      noteTone={!press.isPending && !offline && failure !== undefined ? 'error' : 'default'}
      finalFocus={finalFocus}
    >
      {moved !== undefined && (
        <div {...BLOCK_PROPS}>
          <MovedBanner ref={banner} moved={moved} view={view} />
        </div>
      )}
      <Effects
        heading={`Once the workflow is ${stateWord(on)}`}
        effects={on ? effectsOfOn(view) : effectsOfOff(view, changes > 0)}
      />
      {on && view.revision > 0 && <Sets view={view} />}
    </FormSheet>
  );
}

function SavedLine({ view: { revision, saved_at } }: { view: WorkflowView }) {
  return saved_at === null ? (
    'Nothing saved yet. Every choice is a default.'
  ) : (
    <>
      Revision {revision}, <Together>saved {dayWord(saved_at, browserTimeZone())}.</Together>
    </>
  );
}

const UsedLine = ({ name }: { name: string }) => (
  <>
    Agents use <Together>{name} now.</Together>
  </>
);

/** The Notice once the workflow stands as asked. */
function Switched({ view, already }: { view: WorkflowView; already: boolean }) {
  const word = stateWord(view.enabled);
  if (already) {
    return (
      <>
        The workflow was already <b>{word}</b>.
      </>
    );
  }
  const { enabled, revision } = view;
  if (enabled) {
    return (
      <>
        The workflow is <b>on</b> with <Together>{settingsName(revision)}.</Together>
      </>
    );
  }
  return (
    <>
      The workflow is <b>off</b>.
      {revision > 0 && (
        <>
          {' '}
          <Together>Revision {revision}</Together> stays saved.
        </>
      )}
    </>
  );
}

/** Where Tailwind's `md` closes the items up, in rem, so large text keeps a phone's gaps in a wide window. */
const ITEMS_CLOSE = '(min-width: 48rem)';

/**
 * Marks a section's blocks for the sheet's scroll. A phone's items are a field
 * gap apart, so it may rest on each: the heading's own rest shows the first with
 * it, so that item is no block. Items closer than that, or a lone one, rest whole.
 */
function useBlocks(items: number) {
  const whole = useMediaQuery(ITEMS_CLOSE) || items < 2;
  const none = {};
  const block = { 'data-form-block': '' };
  return {
    head: whole ? none : block,
    item: (index: number) => (whole || index === 0 ? none : block),
    section: whole ? block : none,
  };
}

function Effects({ heading, effects }: { heading: string; effects: readonly Effect[] }) {
  const { head, item, section } = useBlocks(effects.length);
  return (
    <section {...section} aria-labelledby="switch-effects" className="scroll-mt-6">
      <h3 id="switch-effects" {...head} className={HEADING}>
        {heading}
      </h3>
      <ul className="m-0 mt-3 flex list-none flex-col gap-6 p-0 text-body leading-[1.4375rem] text-ink md:gap-3">
        {effects.map(({ key, says }, index) => (
          <li
            key={key}
            {...item(index)}
            className={`${PROSE} scroll-mt-6 border-l-2 border-line-bright pl-3`}
          >
            {says}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What the revision sets, a row a step. */
function Sets({ view }: { view: WorkflowView }) {
  const steps = byStep(setPlaces(view.settings));
  const { head, item, section } = useBlocks(steps.length);
  return (
    <section
      {...section}
      aria-labelledby="switch-sets"
      className="mt-2 scroll-mt-6 border-t border-line pt-6"
    >
      <h3 id="switch-sets" {...head} className={HEADING}>
        What revision {view.revision} sets
      </h3>
      {steps.length === 0 ? (
        <p className={`${PROSE} mt-3 text-body text-ink`}>Nothing. Every choice is a default.</p>
      ) : (
        <Facts layout="sheet" className="mt-3">
          {steps.map(({ places, step }, index) => (
            <FactRow key={step} label={stepName(step)} className="scroll-mt-6" {...item(index)}>
              <Places places={places} view={view} />
            </FactRow>
          ))}
        </Facts>
      )}
    </section>
  );
}

type StepPlaces = { places: WorkflowPlace[]; step: WorkflowStep };
const byStep = (places: readonly WorkflowPlace[]): StepPlaces[] =>
  WORKFLOW_STEP_VALUES.map((step) => ({
    places: places.filter((place) => place.step === step),
    step,
  })).filter((each) => each.places.length > 0);

/** Each place on a line of its own with its value. */
function Places({ places, view }: { places: readonly WorkflowPlace[]; view: WorkflowView }) {
  return places.map((place) => {
    const value = valueAt(view.settings, place);
    const named = place.part === 'skill' || place.part.endsWith('_model');
    return (
      <span key={placeName(place)} className="block whitespace-pre-line">
        {placeLabel(place)}:{' '}
        {named && value !== null ? (
          <Name>{value}</Name>
        ) : (
          <PlaceValue place={place} value={value} origin={value === null} />
        )}
      </span>
    );
  });
}

function choicesWord(count: number): string {
  if (count === 0) {
    return 'no choice.';
  }
  return count === 1 ? 'one choice.' : `${String(count)} choices.`;
}

/** What a stale press found, and that it switched nothing. */
function MovedBanner({
  moved: { changes, resaved, restored, switched },
  view: { enabled, revision },
  view,
  ref,
}: {
  moved: MovedSince;
  view: WorkflowView;
  ref: Ref<HTMLElement>;
}) {
  const name = `Revision ${String(revision)}`;
  const word = stateWord(enabled);
  let title = 'The workflow was switched while you were reading';
  if (restored) {
    title = revision === 0 ? 'The saved revision is gone' : `${name} is not the one you opened`;
  } else if (resaved) {
    title = `${name} was saved while you were reading`;
  }
  return (
    <StateBanner
      ref={ref}
      tone="warning"
      inSheet
      dot={<StateMark mark={STATE_MARKS.signal.warning} />}
      title={title}
    >
      <BannerText>
        <p className={PROSE}>
          {switched
            ? `It was turned ${stateWord(!enabled)} and ${word} again. Your press switched nothing.`
            : `Nothing was switched. The workflow is still ${word}.`}
          {restored && ' The board has other settings now, as a restored one can.'}
          {resaved && !restored && (
            <>
              {' '}
              {name} changes <Together>{choicesWord(changes.length)}</Together>
            </>
          )}
        </p>
      </BannerText>
      {changes.length > 0 && (
        <BannerFacts>
          <Facts layout="sheet">
            {byStep(changes).map(({ places, step }) => (
              <FactRow key={step} label={stepName(step)}>
                <Places places={places} view={view} />
              </FactRow>
            ))}
          </Facts>
        </BannerFacts>
      )}
    </StateBanner>
  );
}
