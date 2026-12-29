import { WORKFLOW_STEPS, emptyWorkflowSettings } from '@mimir/contract';
import type { WorkflowStep } from '@mimir/contract';
import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { browserTimeZone } from '../api/queries';
import { t3CatalogQuery } from '../api/t3-queries';
import { useSaveWorkflow } from '../api/workflow-queries';
import { useBrowserOnline } from '../lib/connectivity';
import { dayName } from '../lib/day-folds';
import { projectViewTarget } from '../lib/project-navigation';
import { draftFaults, onlyLayoutChanged, settingsOf } from '../lib/workflow-draft';
import type { WorkflowPlace } from '../lib/workflow-draft';
import { offeredModels } from '../lib/workflow-models';
import {
  changesIn,
  dropDraft,
  editPlace,
  keepDraft,
  keptDraft,
  moveOnto,
  openDraft,
  replaceDraft,
  useKeptDraft,
} from '../lib/workflow-open-draft';
import type { OpenDraft } from '../lib/workflow-open-draft';
import type { WorkflowView } from '../lib/workflow-save';
import { MarkKey } from './marked-wording';
import { FoldFrame, FoldRow } from './patterns/fold-row';
import { toast } from './patterns/notice';
import { RECORD_TITLE_CLASS } from './patterns/record-header';
import { useScrollCue } from './patterns/scroll-cue';
import { WayLink } from './patterns/way-link';
import { ActionButton } from './ui/action-button';
import { RecordColumn } from './work-page';
import { WorkflowDraftBar } from './workflow-draft-bar';
import { StepFacts, StepSource } from './workflow-parts';
import { FaultNote, STAGES, STAGE_NAME, WorkflowPreview } from './workflow-preview';
import { EarlierRevisions } from './workflow-revisions';
import { StepForm } from './workflow-step-form';
import type { ModelOffer } from './workflow-step-form';
import { changesWord, setPlaces, stepText } from './workflow-words';

/** Thrown to keep the preview open when a save did not land: the draft already says why. */
class NotSavedError extends Error {
  override name = 'NotSavedError';
}

/** T3's models for the project, asked for once a step or the preview shows one. */
function useModelOffer(project: string, wanted: boolean): ModelOffer {
  const catalog = useQuery({ ...t3CatalogQuery(project), enabled: wanted });
  if (catalog.data === undefined) {
    return catalog.isError ? 'unconnected' : 'asking';
  }
  return offeredModels(catalog.data) ?? 'unconnected';
}

/**
 * Puts a draft back after an action replaced it, unless it was edited since,
 * so an Undo never takes words typed after the press.
 */
function undoTo(project: string, before: OpenDraft, after: OpenDraft | undefined) {
  if (keptDraft(project) === after) {
    keepDraft(project, before);
  } else {
    toast.info('The draft has changed since, so it stays as it is.');
  }
}

/**
 * A project's workflow, read and edited in one place (MMR-1210): each step
 * opens where it stands and edits one draft. The bar under the page leads to
 * the preview, the only place the draft can be saved. The workflow is off, and
 * nothing here turns it on.
 */
export function WorkflowEditor({
  project,
  newest,
  offline,
}: {
  project: string;
  newest: WorkflowView;
  /** The page's reads failed. */
  offline: boolean;
}) {
  const open = openDraft(useKeptDraft(project), newest);
  const { base, draft, note } = open;
  const settings = settingsOf(draft);
  const compared = { saved: base.settings, settings };
  const changed = changesIn(open);
  const changes = changed.length;
  const marked = changed.some((place) => !onlyLayoutChanged(compared, place));
  const faults = draftFaults(draft);
  const set = setPlaces(settings).length;

  const online = useBrowserOnline();
  const save = useSaveWorkflow(project);
  const [steps, setSteps] = useState<ReadonlySet<WorkflowStep>>(new Set());
  const [sheet, setSheet] = useState<'earlier' | 'preview' | null>(null);
  const offer = useModelOffer(project, steps.has('review') || sheet === 'preview');

  const title = useRef<HTMLHeadingElement>(null);
  const previewButton = useRef<HTMLButtonElement>(null);
  const earlierButton = useRef<HTMLButtonElement>(null);
  const heads = useRef(new Map<WorkflowStep, HTMLButtonElement>());
  /** Where focus lands when the preview closes, when that is not its button. */
  const landing = useRef<WorkflowStep | null>(null);
  /** The notice that offers an Undo, by its id. */
  const undoNotice = useRef<string | null>(null);
  const { attach, continues } = useScrollCue();

  const toTitle = () => title.current?.focus();
  const toggle = (step: WorkflowStep, on: boolean) => {
    const next = new Set(steps);
    if (on) {
      next.add(step);
    } else {
      next.delete(step);
    }
    setSteps(next);
  };
  const edit = (place: WorkflowPlace, value: string | null) => {
    keepDraft(project, editPlace(open, place, value));
  };
  const fix = (step: WorkflowStep) => {
    toggle(step, true);
    // Only the preview closing asks where to land; from the bar, focus goes there now.
    landing.current = sheet === 'preview' ? step : null;
    setSheet(null);
    heads.current.get(step)?.focus();
  };
  const close = () => {
    setSheet(null);
  };

  const dropUndo = () => {
    if (undoNotice.current !== null) {
      toast.dismiss(undoNotice.current);
      undoNotice.current = null;
    }
  };
  /** Offers an Undo in place of the last one: an older one no longer fits the draft. */
  const offerUndo = (text: ReactNode, undo: () => void) => {
    dropUndo();
    undoNotice.current = toast(text, { action: { label: 'Undo', onClick: undo } });
  };
  const cancel = () => {
    keepDraft(project, undefined);
    toTitle();
    offerUndo('Draft discarded. Nothing was saved.', () => {
      undoTo(project, open, undefined);
    });
  };
  const replace = (next: OpenDraft, text: ReactNode) => {
    keepDraft(project, next);
    offerUndo(text, () => {
      undoTo(project, open, next);
      setSheet(null);
    });
  };

  const commit = async () => {
    // A notice stays in reach over the sheet, and its Undo would change the draft being sent.
    dropUndo();
    const outcome = await save.mutateAsync({ base, settings });
    if (outcome.kind === 'saved' || outcome.kind === 'held') {
      dropDraft(project, open);
      setSteps(new Set());
      toast.success(
        <>
          <b>Revision {outcome.view.revision}</b> saved. The workflow is still off.
        </>,
      );
      return;
    }
    // The page may have been left and the draft edited or cancelled while the save was out.
    const now = keptDraft(project);
    if (now !== undefined) {
      keepDraft(
        project,
        outcome.kind === 'moved' ? moveOnto(now, outcome.latest) : { ...now, note: outcome.note },
      );
    }
    throw new NotSavedError();
  };

  return (
    <>
      <RecordColumn offline={offline} ref={attach}>
        <WayLink
          link={projectViewTarget(project, 'details')}
          className="relative mb-2 block w-fit rounded text-meta leading-5 text-ink-dim after:absolute after:-inset-x-1 after:-inset-y-2 after:content-[''] hover:text-ink-bright focus-visible:outline-2 focus-visible:outline-accent max-md:mb-3.5 max-md:after:-inset-y-3"
        >
          ← Details
        </WayLink>
        <header className="flex flex-wrap items-start gap-x-6 gap-y-4 md:flex-nowrap">
          <div className="min-w-0 flex-1 max-md:basis-full">
            <h1
              ref={title}
              tabIndex={-1}
              className={`${RECORD_TITLE_CLASS} w-fit rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent`}
            >
              Workflow
            </h1>
            <Standing base={base} set={set} />
            <p className="mt-3 mb-0 max-w-[70ch] text-body text-pretty text-ink">
              How agents would work in this project. They don’t follow it yet: you can set it up and
              save it now, and turning it on comes in a later version.
            </p>
          </div>
          {(set > 0 || base.latest_revision > 1) && (
            <div className="flex shrink-0 flex-wrap gap-3 max-md:basis-full md:-my-1">
              {set > 0 && (
                <ActionButton
                  size="header"
                  variant="pageOutline"
                  onClick={() => {
                    replace(
                      replaceDraft(open, emptyWorkflowSettings()),
                      'Every choice is back to its default in this draft.',
                    );
                    toTitle();
                  }}
                >
                  Use all defaults
                </ActionButton>
              )}
              {base.latest_revision > 1 && (
                <ActionButton
                  ref={earlierButton}
                  size="header"
                  variant="pageOutline"
                  aria-haspopup="dialog"
                  onClick={() => {
                    setSheet('earlier');
                  }}
                >
                  Earlier revisions
                </ActionButton>
              )}
            </div>
          )}
        </header>
        <div className="mt-8 flex flex-col gap-8">
          {marked && <MarkKey className="-mb-4" />}
          {STAGES.map(({ stage, steps: members }) => (
            <section key={stage} aria-labelledby={`workflow-${stage}`}>
              <h2
                id={`workflow-${stage}`}
                className="m-0 mb-2 text-section font-semibold text-ink-bright"
              >
                {STAGE_NAME[stage]}
              </h2>
              <FoldFrame>
                {members.map((step) => (
                  <FoldRow
                    key={step}
                    name={WORKFLOW_STEPS[step].title}
                    detail={stepText(step).leaves}
                    note={<StepSource step={step} {...compared} />}
                    open={steps.has(step)}
                    onOpenChange={(on) => {
                      toggle(step, on);
                    }}
                    triggerRef={(head) => {
                      if (head === null) {
                        heads.current.delete(step);
                      } else {
                        heads.current.set(step, head);
                      }
                    }}
                    closed={<StepFacts step={step} {...compared} className="pb-4" />}
                  >
                    <StepForm
                      step={step}
                      draft={draft}
                      faults={faults}
                      offer={offer}
                      onEdit={edit}
                    />
                  </FoldRow>
                ))}
              </FoldFrame>
            </section>
          ))}
        </div>
      </RecordColumn>
      {changes > 0 && (
        <WorkflowDraftBar
          wrong={faults.length > 0 || note !== undefined}
          continues={continues}
          onCancel={cancel}
          onPreview={() => {
            setSheet('preview');
          }}
          previewRef={previewButton}
        >
          {faults[0] === undefined ? (
            (note ?? (
              <>
                <b className="font-semibold text-ink-bright">{changesWord(changes)}</b> not saved.
              </>
            ))
          ) : (
            <FaultNote fault={faults[0]} onFix={fix} />
          )}
        </WorkflowDraftBar>
      )}
      <WorkflowPreview
        shown={sheet === 'preview'}
        onClose={close}
        open={open}
        faults={faults}
        offer={offer}
        offline={offline || !online}
        saving={save.isPending}
        onEdit={edit}
        onFix={fix}
        onSave={commit}
        finalFocus={() => {
          const step = landing.current;
          landing.current = null;
          return step === null
            ? (previewButton.current ?? title.current)
            : (heads.current.get(step) ?? null);
        }}
      />
      <EarlierRevisions
        project={project}
        open={sheet === 'earlier'}
        onClose={close}
        onPick={({ revision, settings: earlier }) => {
          replace(
            replaceDraft(open, earlier),
            <>
              <b>Revision {revision}</b> is in your draft. Save to use it.
            </>,
          );
          setSheet('preview');
        }}
        finalFocus={() => earlierButton.current}
      />
    </>
  );
}

/** The page's status line: off, the revision the page shows, and how much of it the project sets. */
function Standing({ base: { revision, saved_at }, set }: { base: WorkflowView; set: number }) {
  const parts = [
    saved_at === null
      ? 'Nothing saved yet'
      : `Revision ${String(revision)}, saved ${dayName(saved_at, browserTimeZone())}`,
    set === 0 ? 'Every choice is a default' : `${String(set)} set by this project`,
  ];
  return (
    // Each part carries the rule before it, and the clip hides the one that would start a line.
    <p className="mt-2 mb-0 -ml-[17px] flex flex-wrap items-center text-meta leading-5 text-ink-dim [clip-path:inset(0_0_0_17px)] *:relative *:pl-[17px] *:before:absolute *:before:top-[3px] *:before:left-[8px] *:before:h-3.5 *:before:w-px *:before:bg-line-bright *:before:content-['']">
      <b className="font-semibold text-ink-bright">Off</b>{' '}
      {parts.map((part) => (
        <span key={part}>{part}</span>
      ))}
    </p>
  );
}
