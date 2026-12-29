import type { WorkflowSettings, WorkflowStep } from '@mimir/contract';
import type { ComponentProps, ReactNode } from 'react';

import { cn } from '../lib/cn';
import { plainMarks } from '../lib/plain-marks';
import type { PlainRun } from '../lib/plain-marks';
import { SPOKEN } from '../lib/wording-marks';
import type { MarkSpeech, WordMark } from '../lib/wording-marks';
import { onlyLayoutChanged, placesOf, valueAt } from '../lib/workflow-draft';
import type { WorkflowPlace } from '../lib/workflow-draft';
import { MARK_CLASS } from './marked-wording';
import { Fact, Facts } from './patterns/facts';
import { mergeWord, placeLabel } from './workflow-words';

/* What the workflow page and its preview both draw: a choice's value, its changed words, and a step's facts. */

/**
 * A small text button beside what it acts on (Clear, Put back, Open Review):
 * 13 / 20, 500, underlined, in a target 36 tall and 44 on a phone. `reach`
 * says which way a phone's target runs past the line, so it covers no control.
 */
export function TextAction({
  reach = 'both',
  className,
  ...props
}: Omit<ComponentProps<'button'>, 'type'> & { reach?: 'both' | 'down' | 'up' }) {
  return (
    <button
      type="button"
      className={cn(
        "relative rounded-sm text-meta leading-5 font-medium whitespace-nowrap text-accent-foreground underline underline-offset-3 outline-none after:absolute after:-inset-x-2 after:-inset-y-2 after:content-[''] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent disabled:text-ink-dim disabled:no-underline",
        reach === 'both' && 'max-md:after:-inset-y-3',
        reach === 'down' && 'max-md:after:-top-1 max-md:after:-bottom-5',
        reach === 'up' && 'max-md:after:-top-4 max-md:after:-bottom-2',
        className,
      )}
      {...props}
    />
  );
}

/** Two segments share a phone's row equally, until large text makes a label need more (`fit`). */
export const EQUAL_SEGMENTS = 'flex-1';

/** A skill or a model ID: mono at the sans x-height. It moves whole to the next line and breaks only when wider than its column. */
export function ExactName({ children }: { children: string }) {
  return (
    <span className="inline-block max-w-full font-mono wrap-anywhere [font-size-adjust:var(--mono-adjust)] [text-decoration:inherit]">
      {children}
    </span>
  );
}

/**
 * A place's value as it applies: the default's name for null. A project can set
 * a merge choice to what the default already is, so wherever two values stand
 * against each other `origin` says which of the two this one is.
 */
export function PlaceValue({
  place,
  value,
  origin = false,
}: {
  place: WorkflowPlace;
  value: string | null;
  origin?: boolean;
}) {
  switch (place.part) {
    case 'skill': {
      if (value === null) {
        return 'Default';
      }
      return value === '' ? 'No skill named' : <ExactName>{value}</ExactName>;
    }
    case 'instructions': {
      return value ?? 'None';
    }
    case 'judge_model':
    case 'reviewer_model': {
      return value === null ? 'The agent picks' : <ExactName>{value}</ExactName>;
    }
    default: {
      const word = mergeWord(place.part, value);
      return origin ? `${word} (${value === null ? 'default' : 'project'})` : word;
    }
  }
}

/** A run of plain text in its mark, announced as `MarkedWording` announces its own. */
export function Marked({
  mark,
  spoken = SPOKEN,
  children,
}: {
  mark: WordMark;
  spoken?: MarkSpeech;
  children: ReactNode;
}) {
  const Tag = mark === 'removed' ? 'del' : 'ins';
  return (
    <Tag className={MARK_CLASS[mark]}>
      <span className="sr-only select-none">{spoken[mark].start} </span>
      {children}
      <span className="sr-only select-none"> {spoken[mark].end}</span>
    </Tag>
  );
}

const runKey = (run: PlainRun, index: number) => `${String(index)}-${run.mark ?? ''}`;

/** One of two layouts of the same words, its spaces kept, since they may be all that differs. */
function Layout({ label, children }: { label: string; children: string }) {
  return (
    <span className="mt-3 block">
      <span className="block text-meta leading-5 font-semibold text-ink-dim">{label}</span>
      <span className="block whitespace-pre-wrap">{children}</span>
    </span>
  );
}

/**
 * A place's value with what the draft changes marked against what is saved. A
 * new layout for the same words shows both texts instead, with no mark.
 */
export function MarkedValue({ place, ...compared }: Compared & { place: WorkflowPlace }) {
  const was = valueAt(compared.saved, place);
  const is = valueAt(compared.settings, place);
  if (was === is) {
    return <PlaceValue place={place} value={is} />;
  }
  if (place.part === 'instructions' && was !== null && is !== null) {
    if (onlyLayoutChanged(compared, place)) {
      return (
        <>
          <span className="block text-meta leading-5 text-pretty text-ink-dim">
            Only the layout changed. The words are the same.
          </span>
          <Layout label="Saved">{was}</Layout>
          <Layout label="Your draft">{is}</Layout>
        </>
      );
    }
    return plainMarks(was, is).map((run, index) =>
      run.mark === undefined ? (
        run.text
      ) : (
        <Marked key={runKey(run, index)} mark={run.mark}>
          {run.text}
        </Marked>
      ),
    );
  }
  return (
    <>
      <Marked mark="removed">
        <PlaceValue place={place} value={was} origin />
      </Marked>{' '}
      <Marked mark="added">
        <PlaceValue place={place} value={is} origin />
      </Marked>
    </>
  );
}

/** The two settings a step's facts compare. */
export type Compared = { saved: WorkflowSettings; settings: WorkflowSettings };

const isField = ({ part }: WorkflowPlace) => part !== 'instructions' && part !== 'skill';

/**
 * A step as it applies: its method and instructions once they are not the
 * defaults, and its fields always, with the method over them. Nothing for a
 * step that is all defaults and has no fields.
 */
export function StepFacts({
  step,
  saved,
  settings,
  className,
}: Compared & { step: WorkflowStep; className?: string }) {
  const places = placesOf(step);
  const hasFields = places.some(isField);
  const shown = places.filter(
    (place) =>
      isField(place) ||
      (hasFields && place.part === 'skill') ||
      valueAt(settings, place) !== null ||
      valueAt(saved, place) !== null,
  );
  if (shown.length === 0) {
    return null;
  }
  return (
    <Facts className={className ?? ''}>
      {shown.map((place) => {
        const was = valueAt(saved, place);
        const is = valueAt(settings, place);
        const model = place.part === 'judge_model' || place.part === 'reviewer_model';
        return (
          <Fact key={place.part} label={placeLabel(place)}>
            <span className="whitespace-pre-line">
              <MarkedValue place={place} saved={saved} settings={settings} />
            </span>
            {/* A changed value says so itself. */}
            {is === null && was === null && isField(place) && !model && (
              <span className="ml-2 text-meta whitespace-nowrap text-ink-dim"> default</span>
            )}
          </Fact>
        );
      })}
    </Facts>
  );
}

/** Where a step's choices come from, at its head's end. */
export function StepSource({ step, saved, settings }: Compared & { step: WorkflowStep }) {
  const places = placesOf(step);
  if (places.some((place) => valueAt(saved, place) !== valueAt(settings, place))) {
    return <span className="font-semibold text-ink-bright">Changed</span>;
  }
  return (
    <span className="text-ink-dim">
      {places.some((place) => valueAt(settings, place) !== null) ? 'Set by project' : 'Default'}
    </span>
  );
}
