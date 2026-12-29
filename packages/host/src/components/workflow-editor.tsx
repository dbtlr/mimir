import { WORKFLOW_STEPS, emptyWorkflowSettings } from '@mimir/contract';
import type { WorkflowStep } from '@mimir/contract';
import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { browserTimeZone } from '../api/queries';
import { t3CatalogQuery } from '../api/t3-queries';
import { useSaveWorkflow } from '../api/workflow-queries';
import { dayWord } from '../lib/agreement';
import { cn } from '../lib/cn';
import { useBrowserOnline } from '../lib/connectivity';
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
import { ActionButton, HELD_OUTLINE } from './ui/action-button';
import { RecordColumn } from './work-page';
import { WorkflowDraftBar } from './workflow-draft-bar';
import { StepFacts, StepSource } from './workflow-parts';
import { FaultNote, STAGES, STAGE_NAME, WorkflowPreview } from './workflow-preview';
import type { ReadUnder } from './workflow-preview';
import { EarlierRevisions } from './workflow-revisions';
import { StepForm } from './workflow-step-form';
import type { ModelOffer } from './workflow-step-form';
import { SwitchOffline, WorkflowSwitch, settingsName } from './workflow-switch';
import { changesWord, setPlaces, stepText } from './workflow-words';

/** The page's own switch while it cannot run, which the page then explains. */
const SWITCH_HELD_ID = 'workflow-switch-held';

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
 * the preview, the only place the draft can be saved. _Turn on…_ and _Turn off…_
 * open a review of the saved revision (MMR-1212), which leaves the draft alone.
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
  const { enabled } = newest;
  const settings = settingsOf(draft);
  const compared = { saved: base.settings, settings };
  const changed = changesIn(open);
  const changes = changed.length;
  const marked = changed.some((place) => !onlyLayoutChanged(compared, place));
  const faults = draftFaults(draft);
  const set = setPlaces(settings).length;

  const held = !useBrowserOnline() || offline;
  const save = useSaveWorkflow(project);
  const [steps, setSteps] = useState<ReadonlySet<WorkflowStep>>(new Set());
  const [sheet, setSheet] = useState<'earlier' | 'preview' | 'switch' | null>(null);
  /** What the open preview's effect was read under, which its save names. */
  const [read, setRead] = useState<ReadUnder>({ seen: newest });
  const offer = useModelOffer(project, steps.has('review') || sheet === 'preview');

  const title = useRef<HTMLHeadingElement>(null);
  const previewButton = useRef<HTMLButtonElement>(null);
  const earlierButton = useRef<HTMLButtonElement>(null);
  const switchButton = useRef<HTMLButtonElement>(null);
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
  /** Opens the preview on what a save does as the workflow stands now, whatever the draft was opened under. */
  const openPreview = () => {
    setRead({ seen: newest });
    setSheet('preview');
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
      // The review of the switch is about the saved revision, so taking the draft back leaves it open.
      setSheet((now) => (now === 'switch' ? now : null));
    });
  };

  const commit = async () => {
    // A notice stays in reach over the sheet, and its Undo would change the draft being sent.
    dropUndo();
    const outcome = await save.mutateAsync({
      base,
      generation: read.seen.generation,
      settings,
    });
    if (outcome.kind === 'saved' || outcome.kind === 'held') {
      dropDraft(project, open);
      setSteps(new Set());
      toast.success(
        <>
          <b>Revision {outcome.view.revision}</b> saved.{' '}
          {outcome.view.enabled
            ? 'Agents use it for steps they start from now on.'
            : 'The workflow is still off.'}
        </>,
      );
      return;
    }
    if (outcome.kind !== 'failed') {
      setRead((was) => ({ ...was, refusedBy: outcome.latest.generation }));
    }
    // The page may have been left and the draft edited or cancelled while the save was out.
    const now = keptDraft(project);
    if (now !== undefined) {
      if (outcome.kind === 'moved') {
        keepDraft(project, moveOnto(now, outcome.latest, base));
      } else {
        // A switch is the preview's to tell: the draft and what it was opened from still hold.
        keepDraft(project, {
          ...now,
          note: outcome.kind === 'failed' ? outcome.note : undefined,
        });
      }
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
        {/* The actions stand beside the title while it keeps 440, and go under the text otherwise. */}
        <header className="flex flex-wrap items-start gap-x-6 gap-y-4 md:gap-y-5">
          <div className="min-w-0 flex-1 basis-full md:basis-[27.5rem]">
            <h1
              ref={title}
              tabIndex={-1}
              className={`${RECORD_TITLE_CLASS} w-fit rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent`}
            >
              Workflow
            </h1>
            <Standing newest={newest} />
            <p className="mt-3 mb-0 max-w-[70ch] text-body text-pretty text-ink">
              {enabled
                ? 'How agents work in this project. Each step uses the revision that is saved when it starts.'
                : 'How agents work in this project once you turn the workflow on. Until then they follow its ordinary process.'}
            </p>
            {held && (
              <p
                id={SWITCH_HELD_ID}
                className="mt-2 mb-0 max-w-[27.5rem] text-meta leading-5 text-pretty text-ink-dim"
              >
                <SwitchOffline enabled={enabled} />
              </p>
            )}
          </div>
          {/* A phone gives the workflow's own switch a row above the two that change only the draft. */}
          <div className="flex max-w-full gap-3 max-md:basis-full max-md:flex-col max-md:items-start md:-my-1">
            <ActionButton
              ref={switchButton}
              size="header"
              variant="pageOutline"
              className={cn(held && HELD_OUTLINE)}
              aria-haspopup="dialog"
              aria-disabled={held || undefined}
              aria-describedby={held ? SWITCH_HELD_ID : undefined}
              onClick={() => {
                if (!held) {
                  setSheet('switch');
                }
              }}
            >
              {enabled ? 'Turn off…' : 'Turn on…'}
            </ActionButton>
            <div className="flex max-w-full flex-wrap gap-3 empty:hidden">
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
          </div>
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
          onPreview={openPreview}
          previewRef={previewButton}
        >
          {faults[0] === undefined ? (
            (note ?? (
              <>
                <b className="font-semibold text-ink-bright">{changesWord(changes)}</b> not saved.
                {/* A phone's status line says it: two more lines here left large text no page. */}
                {enabled && (
                  <span className="max-md:hidden">
                    {' '}
                    Agents still use {settingsName(newest.revision)}.
                  </span>
                )}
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
        newest={newest}
        read={read}
        onContinue={() => {
          setRead({ before: read.seen, seen: newest });
        }}
        offline={held}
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
      <WorkflowSwitch
        project={project}
        open={sheet === 'switch'}
        onClose={close}
        newest={newest}
        changes={changes}
        offline={held}
        finalFocus={() => switchButton.current}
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
          openPreview();
        }}
        finalFocus={() => earlierButton.current}
      />
    </>
  );
}

/**
 * The page's status line: whether the workflow is on, the saved revision agents
 * would use, and how much of it the project sets. A draft changes none of it.
 */
function Standing({ newest: { enabled, revision, saved_at, settings } }: { newest: WorkflowView }) {
  const set = setPlaces(settings).length;
  return (
    // Each part carries the rule before it, and the clip hides the one that would start a line.
    <p className="mt-2 mb-0 -ml-[17px] flex flex-wrap items-center text-meta leading-5 text-ink-dim [clip-path:inset(0_0_0_17px)] *:relative *:pl-[17px] *:before:absolute *:before:top-[3px] *:before:left-[8px] *:before:h-3.5 *:before:w-px *:before:bg-line-bright *:before:content-['']">
      <b className="font-semibold text-ink-bright">{enabled ? 'On' : 'Off'}</b>{' '}
      <span>
        {saved_at === null
          ? 'Nothing saved yet'
          : `Revision ${String(revision)}, saved ${dayWord(saved_at, browserTimeZone())}`}
      </span>
      <span>{set === 0 ? 'Every choice is a default' : `${String(set)} set by this project`}</span>
    </p>
  );
}
