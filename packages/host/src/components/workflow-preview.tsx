import { WORKFLOW_STAGE_VALUES, WORKFLOW_STEPS, WORKFLOW_STEP_VALUES } from '@mimir/contract';
import type { WorkflowStage, WorkflowStep } from '@mimir/contract';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { STATE_MARKS } from '../lib/state-marks';
import { useMediaQuery } from '../lib/use-media-query';
import { onlyLayoutChanged, placeName, settingsOf, valueAt } from '../lib/workflow-draft';
import type { WorkflowFault, WorkflowPlace } from '../lib/workflow-draft';
import { changesIn, unsettled } from '../lib/workflow-open-draft';
import type { MovedWorkflow, OpenDraft } from '../lib/workflow-open-draft';
import type { WorkflowView } from '../lib/workflow-save';
import { stateWord } from '../lib/workflow-switch';
import { MarkKey } from './marked-wording';
import { Fact, Facts } from './patterns/facts';
import { DOUBLE_PRESS_MS } from './patterns/feed/double-press';
import { BLOCK_PROPS } from './patterns/form-block';
import { FormSheet, useFormSheetBusy } from './patterns/form-sheet';
import { useLeaveFocus } from './patterns/leave-focus';
import type { FinalFocus } from './patterns/opener';
import {
  BannerActions,
  BannerFacts,
  BannerText,
  StateBanner,
  pointAtBanner,
} from './patterns/state-banner';
import { VersionChoice } from './patterns/version-choice';
import { ActionButton } from './ui/action-button';
import { DRAWER_DESKTOP_QUERY } from './ui/drawer';
import { SegmentedControl } from './ui/segmented-control';
import { StateMark } from './ui/state-mark';
import {
  EQUAL_SEGMENTS,
  ExactName,
  MarkedValue,
  PlaceValue,
  StepFacts,
  StepSource,
  TextAction,
} from './workflow-parts';
import type { Compared } from './workflow-parts';
import type { ModelOffer } from './workflow-step-form';
import { changesWord, placeLabel, placeTitle, stepName, stepText } from './workflow-words';

export const STAGE_NAME: Record<WorkflowStage, string> = {
  build: 'Build',
  close: 'Close',
  plan: 'Plan',
};

/** Each stage with its steps, in order. */
export const STAGES = WORKFLOW_STAGE_VALUES.map((stage) => ({
  stage,
  steps: WORKFLOW_STEP_VALUES.filter((step) => WORKFLOW_STEPS[step].stage === stage),
}));

/** Whether the workflow is on, and which switch made it so. */
type Activation = Pick<WorkflowView, 'enabled' | 'generation'>;

const sameActivation = (a: Activation, b: Activation): boolean =>
  a.generation === b.generation && a.enabled === b.enabled;

/** What the operator has read the draft's effect under: a save goes no further than that. */
export type ReadUnder = {
  /** The activation read, and continued with if it changed while the preview was open. */
  seen: Activation;
  /** The one before the operator continued. */
  before?: Activation;
  /** The generation of the switch that refused a save. */
  refusedBy?: number;
};

type Edit = (place: WorkflowPlace, value: string | null) => void;

/** What holds the save, as its note says it, and whether that is something wrong. */
type Held = { note: ReactNode; wrong?: boolean };

function heldBy({
  open,
  faults,
  offline,
  switched,
  onFix,
}: {
  open: OpenDraft;
  faults: readonly WorkflowFault[];
  offline: boolean;
  /** The workflow was switched, and the operator has yet to continue with it as it is now. */
  switched: boolean;
  onFix: (step: WorkflowStep) => void;
}): Held | undefined {
  if (offline) {
    return { note: 'You’re offline. Your draft stays here until you can save it.' };
  }
  if (switched) {
    return { note: 'Read what changed above, then continue.' };
  }
  const [fault] = faults;
  if (fault !== undefined) {
    return { note: <FaultNote fault={fault} onFix={onFix} />, wrong: true };
  }
  const waiting = unsettled(open);
  if (waiting.length > 0) {
    // A narrow phone's note keeps to one line: the choices stand right above it.
    return {
      note: (
        <>
          <span className="md:hidden">Choose which to keep above.</span>
          <span className="max-md:hidden">
            Choose what to keep for {waiting.map(placeTitle).join(' and ')}.
          </span>
        </>
      ),
    };
  }
  return changesIn(open).length === 0 ? { note: 'Nothing to save yet.' } : undefined;
}

/** What is wrong with the draft, and the way to it. */
export function FaultNote({
  fault: { place, text },
  onFix,
}: {
  fault: WorkflowFault;
  onFix: (step: WorkflowStep) => void;
}) {
  return (
    <>
      {stepName(place.step)}: {text}{' '}
      <TextAction
        onClick={() => {
          onFix(place.step);
        }}
      >
        Open {stepName(place.step)}
      </TextAction>
    </>
  );
}

/**
 * The whole draft before it is saved (MMR-1210): what it changes, or the whole
 * workflow with the changes marked, then what they would do. Its one Save makes
 * the draft a revision, and it is where a save that found newer settings says so.
 */
export function WorkflowPreview({
  shown,
  onClose,
  open,
  faults,
  offer,
  newest,
  read,
  offline,
  saving,
  onContinue,
  onEdit,
  onFix,
  onSave,
  finalFocus,
}: {
  /** The sheet is open. */
  shown: boolean;
  onClose: () => void;
  open: OpenDraft;
  faults: readonly WorkflowFault[];
  offer: ModelOffer;
  /** Whether the workflow is on now, so whether a save reaches agents. */
  newest: Activation;
  read: ReadUnder;
  offline: boolean;
  saving: boolean;
  /** The operator goes on with the workflow as it is now. */
  onContinue: () => void;
  onEdit: Edit;
  /** Leaves the preview for the step a fault is in. */
  onFix: (step: WorkflowStep) => void;
  /** Rejects when the draft did not become the saved settings, so the sheet stays. */
  onSave: () => Promise<void>;
  finalFocus: FinalFocus;
}) {
  const [view, setView] = useState<'changes' | 'whole'>('changes');
  const banner = useRef<HTMLElement>(null);
  const { base, moved, note } = open;
  const compared: Compared = { saved: base.settings, settings: settingsOf(open.draft) };
  const changes = changesIn(open);
  const next = String(base.revision + 1);
  const { enabled } = newest;
  // A save on its way was read under what it names, whatever a poll brings in meanwhile.
  const switched = !saving && !sameActivation(read.seen, newest);
  const before = switched ? read.seen : read.before;
  const held = heldBy({ faults, offline, onFix, open, switched });

  // A save that found newer settings: the operator reads what changed first.
  const arrived = moved?.incoming;
  useEffect(() => {
    if (shown && arrived !== undefined && banner.current !== null) {
      pointAtBanner(banner.current);
    }
  }, [arrived, shown]);

  // A save refused for a switch leads to it. One a poll brings in moves no focus: the note tells it.
  const switchBanner = useRef<HTMLElement>(null);
  const refused = switched && read.refusedBy === newest.generation;
  useEffect(() => {
    if (refused && switchBanner.current !== null) {
      pointAtBanner(switchBanner.current);
    }
  }, [refused]);

  let footer: Held = { note: `Saves ${changesWord(changes.length)} together.` };
  if (saving) {
    footer = { note: 'Saving the whole draft as one revision.' };
  } else if (held !== undefined) {
    footer = held;
  } else if (note !== undefined) {
    footer = { note, wrong: true };
  }

  return (
    <FormSheet
      open={shown}
      onClose={onClose}
      title="Preview"
      context={`Revision ${next}. ${enabled ? 'Agents use it for steps they start after you save.' : 'The workflow stays off.'}`}
      commitLabel={saving ? 'Saving…' : `Save revision ${next}`}
      cancelLabel="Keep editing"
      commitHeld={held !== undefined}
      note={<span role="status">{footer.note}</span>}
      noteTone={footer.wrong === true ? 'error' : 'default'}
      onCommit={onSave}
      finalFocus={finalFocus}
    >
      {before !== undefined && (
        <div {...BLOCK_PROPS}>
          <SwitchedBanner
            ref={switchBanner}
            before={before}
            now={newest}
            revision={next}
            onContinue={
              switched
                ? () => {
                    onContinue();
                    // The button goes: focus stays with what it answered, clear of Save.
                    if (switchBanner.current !== null) {
                      pointAtBanner(switchBanner.current);
                    }
                  }
                : undefined
            }
          />
        </div>
      )}
      {moved !== undefined && (
        <div {...BLOCK_PROPS}>
          <MovedBanner ref={banner} moved={moved} open={open} onEdit={onEdit} />
        </div>
      )}
      <div {...BLOCK_PROPS}>
        <SegmentedControl
          size="field"
          fit
          segmentClassName={EQUAL_SEGMENTS}
          ariaLabel="What the preview shows"
          options={[
            { label: `Changes ${String(changes.length)}`, value: 'changes' },
            { label: 'Whole workflow', value: 'whole' },
          ]}
          value={view}
          onChange={setView}
        />
      </div>
      {changes.some((place) => !onlyLayoutChanged(compared, place)) && (
        <div {...BLOCK_PROPS}>
          <MarkKey />
        </div>
      )}
      {view === 'changes' ? (
        <Changes changes={changes} compared={compared} onEdit={onEdit} />
      ) : (
        <Whole compared={compared} />
      )}
      <Effects compared={compared} offer={offer} enabled={enabled} />
    </FormSheet>
  );
}

const HEADING = 'm-0 text-base leading-6 font-semibold text-ink-bright';

function Changes({
  changes,
  compared: { saved, settings },
  onEdit,
}: {
  changes: readonly WorkflowPlace[];
  compared: Compared;
  onEdit: Edit;
}) {
  const desktop = useMediaQuery(DRAWER_DESKTOP_QUERY);
  if (changes.length === 0) {
    return (
      <p {...BLOCK_PROPS} className="m-0 scroll-mt-6 text-body text-ink">
        Nothing has changed.
      </p>
    );
  }
  const row = (place: WorkflowPlace, block: object) => (
    <dl
      key={placeName(place)}
      {...block}
      className="m-0 grid scroll-mt-6 grid-cols-[104px_minmax(0,1fr)] gap-x-4 gap-y-1 md:grid-cols-[104px_minmax(0,1fr)_auto]"
    >
      <dt className="pt-px text-meta text-ink-dim">{placeLabel(place)}</dt>
      <dd className="m-0 min-w-0 text-label whitespace-pre-line wrap-anywhere text-ink-bright">
        <MarkedValue place={place} saved={saved} settings={settings} />
      </dd>
      <dd className="m-0 pt-px text-meta leading-5 max-md:col-start-2">
        <PutBack
          place={place}
          onPress={() => {
            onEdit(place, valueAt(saved, place));
          }}
        />
      </dd>
    </dl>
  );
  // A phone's rows are a field gap apart, so its scroll may rest on each; a desktop's are 14, so
  // only a whole step is a rest. A heading rests with its first row, which is 12 under it.
  const whole = desktop ? BLOCK_PROPS : {};
  const part = desktop ? {} : BLOCK_PROPS;
  return WORKFLOW_STEP_VALUES.flatMap((step) => {
    const [first, ...rest] = changes.filter((place) => place.step === step);
    return first === undefined ? (
      []
    ) : (
      <section
        key={step}
        {...whole}
        aria-label={stepName(step)}
        className="flex scroll-mt-6 flex-col gap-6 md:gap-3.5 [section+&]:mt-2"
      >
        <div {...part} className="flex scroll-mt-6 flex-col gap-3">
          <h3 className={HEADING}>{stepName(step)}</h3>
          {row(first, {})}
        </div>
        {rest.map((place) => row(place, part))}
      </section>
    );
  });
}

/** Undoes one change, unless a save has it. Its row goes with it, so focus moves on by the console's rule. */
function PutBack({ place, onPress }: { place: WorkflowPlace; onPress: () => void }) {
  const button = useRef<HTMLSpanElement>(null);
  const busy = useFormSheetBusy();
  useLeaveFocus(button);
  return (
    <span ref={button}>
      <TextAction
        reach="down"
        aria-label={`Put back ${placeTitle(place)}`}
        disabled={busy}
        onClick={onPress}
      >
        Put back
      </TextAction>
    </span>
  );
}

function Whole({ compared }: { compared: Compared }) {
  const row = (step: WorkflowStep) => (
    <div key={step}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h4 className="m-0 text-base leading-[1.375rem] font-medium text-ink-bright">
            {stepName(step)}
          </h4>
          <p className="m-0 text-meta leading-5 text-pretty text-ink-dim">
            {stepText(step).leaves}
          </p>
        </div>
        <span className="mt-px shrink-0 text-meta leading-5">
          <StepSource step={step} {...compared} />
        </span>
      </div>
      <StepFacts step={step} {...compared} className="mt-3" />
    </div>
  );
  return STAGES.map(({ stage, steps: [first, ...rest] }) => (
    <section
      key={stage}
      aria-label={STAGE_NAME[stage]}
      className="flex flex-col gap-6 [section+&]:mt-2"
    >
      {/* The heading rests with its first step, which is 12 under it: less than a field gap. */}
      <div {...BLOCK_PROPS} className="flex scroll-mt-6 flex-col gap-3">
        <h3 className={HEADING}>{STAGE_NAME[stage]}</h3>
        {first !== undefined && row(first)}
      </div>
      {rest.map((step) => (
        <div key={step} {...BLOCK_PROPS}>
          {row(step)}
        </div>
      ))}
    </section>
  ));
}

/** What the draft would do once the workflow is on, or once it is saved if it is, said before that. */
function Effects({
  compared: { settings },
  offer,
  enabled,
}: {
  compared: Compared;
  offer: ModelOffer;
  enabled: boolean;
}) {
  const { fields, steps } = settings;
  const replaced = WORKFLOW_STEP_VALUES.filter((step) => (steps[step].skill ?? '') !== '');
  const models = [
    { id: fields.reviewer_model, role: 'reviewer' },
    { id: fields.judge_model, role: 'Judge' },
  ].flatMap(({ id, role }) => (id === null ? [] : [{ id, role }]));
  const item = 'm-0 text-pretty [li+&]:pt-3';
  return (
    <section
      {...BLOCK_PROPS}
      aria-labelledby="workflow-effects"
      className="mt-2 scroll-mt-6 border-t border-line pt-6"
    >
      <h3 id="workflow-effects" className={HEADING}>
        {enabled ? 'Once you save this' : 'Once the workflow is on'}
      </h3>
      <ul className="m-0 mt-3 list-none border-l-2 border-line-bright pl-3 text-body text-ink">
        {replaced.map((step) => (
          <li key={step} className={item}>
            {stepName(step)} runs <ExactName>{steps[step].skill ?? ''}</ExactName> in place of the
            default. It pauses if an agent can’t find that skill
            {steps[step].instructions === null
              ? '.'
              : ' or your extra instructions conflict with it.'}
          </li>
        ))}
        {models.map(({ id, role }) => (
          <li key={role} className={item}>
            Review pauses if no authorized provider offers <ExactName>{id}</ExactName> when the{' '}
            {role} is needed.
            {typeof offer !== 'string' &&
              !offer.some((each) => each.id === id) &&
              ' T3 doesn’t list it now.'}
          </li>
        ))}
        {fields.merge_owner === 'agent' && (
          <li className={item}>
            Agreements start from “the agent merges when green”. The agent merges only where you
            agree to that.
          </li>
        )}
        <li className={item}>
          A saved change reaches steps that haven’t started. Finished work stays valid.
        </li>
      </ul>
    </section>
  );
}

/**
 * The workflow was switched while the preview was open, so a save would do other
 * than what was read. It says what a save does now, and Save waits until the
 * operator continues with that (MMR-1212).
 */
function SwitchedBanner({
  before,
  now: { enabled, generation },
  revision,
  onContinue,
  ref,
}: {
  before: Activation;
  now: Activation;
  /** The revision a save would make. */
  revision: string;
  /** Left out once the operator has continued. */
  onContinue: (() => void) | undefined;
  ref: React.Ref<HTMLElement>;
}) {
  const word = stateWord(enabled);
  const shown = useRef({ at: 0, generation });
  useLayoutEffect(() => {
    shown.current = { at: performance.now(), generation };
  }, [generation]);
  return (
    <StateBanner
      ref={ref}
      tone="warning"
      inSheet
      dot={<StateMark mark={STATE_MARKS.signal.warning} />}
      title={`The workflow was ${before.enabled === enabled ? 'switched' : `turned ${word}`} while you were reading`}
    >
      <BannerText>
        {before.enabled === enabled && `It was turned ${stateWord(!enabled)} and ${word} again. `}
        Nothing you did was saved, and your draft is still here.{' '}
        {enabled
          ? `Agents use revision ${revision} for steps they start after you save.`
          : 'If you save now, the workflow stays off.'}
      </BannerText>
      {onContinue !== undefined && (
        <BannerActions>
          <ActionButton
            size="header"
            variant="formOutline"
            className="max-w-full py-1.5 text-center whitespace-normal"
            onClick={() => {
              // A press meant for what stood here before this appeared never answers it.
              if (performance.now() - shown.current.at >= DOUBLE_PRESS_MS) {
                onContinue();
              }
            }}
          >
            Continue with the workflow {word}
          </ActionButton>
        </BannerActions>
      )}
    </StateBanner>
  );
}

/** What was saved while the draft was open, and each value both changed, for the operator to settle. */
function MovedBanner({
  moved: { clashes, incoming, restored, revision },
  open,
  onEdit,
  ref,
}: {
  moved: MovedWorkflow;
  open: OpenDraft;
  onEdit: Edit;
  ref: React.Ref<HTMLElement>;
}) {
  const number = String(revision);
  const settings = settingsOf(open.draft);
  return (
    <StateBanner
      ref={ref}
      tone="warning"
      inSheet
      dot={<StateMark mark={STATE_MARKS.signal.warning} />}
      title={
        restored
          ? `Revision ${number} is not the one you opened`
          : `Revision ${number} was saved while you were editing`
      }
    >
      <BannerText>
        {restored && 'The board has other settings under that number, as a restored one can. '}
        Nothing you did was saved, and your draft is still here. It now starts from revision{' '}
        {number}.
      </BannerText>
      {incoming.length > 0 && (
        <BannerFacts>
          <Facts>
            {incoming.map(({ place, value }) => (
              <Fact key={placeName(place)} label={stepName(place.step)}>
                <span className="whitespace-pre-line">
                  {placeLabel(place)}: <PlaceValue place={place} value={value} origin />
                </span>{' '}
                <span className="text-meta text-ink-dim max-md:block md:whitespace-nowrap">
                  from revision {number}
                </span>
              </Fact>
            ))}
          </Facts>
        </BannerFacts>
      )}
      {clashes.map(({ mine, place, settled, theirs }) => {
        const now = valueAt(settings, place);
        // An edit made since stands as the draft's version.
        const draftValue = settled && now !== theirs ? now : mine;
        const kept = now === theirs ? 'theirs' : 'mine';
        return (
          <BannerFacts key={placeName(place)}>
            <p className="m-0 text-body text-ink">
              <b className="font-semibold text-ink-bright">{placeTitle(place)}</b> changed in both.
            </p>
            <VersionChoice
              label={`Which ${placeTitle(place)} to keep`}
              value={settled ? kept : null}
              versions={[
                {
                  id: 'mine',
                  shown: <PlaceValue place={place} value={draftValue} origin />,
                  whose: 'Your draft',
                },
                {
                  id: 'theirs',
                  shown: <PlaceValue place={place} value={theirs} origin />,
                  whose: `Revision ${number}`,
                },
              ]}
              onChange={(id) => {
                onEdit(place, id === 'theirs' ? theirs : draftValue);
              }}
            />
          </BannerFacts>
        );
      })}
    </StateBanner>
  );
}
