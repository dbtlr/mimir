import { createHash } from 'node:crypto';

import type {
  EngineInput,
  WorkflowProgressRecord,
  WorkflowProgressView,
  WorkflowView,
} from '@mimir/contract';

import { currentTasks, groupOf, subject } from '../agreements/read';
import { requireText } from '../engine-input';
import { conflict, validation } from '../errors';
import type { AgreementReader, Store } from '../store';
import { now } from '../time';
import { workflowViewOf } from './intent';

type Input = EngineInput<'recordProgress'>;
type Entry = WorkflowProgressRecord;
type Active = Pick<WorkflowProgressView, 'step' | 'reviewer' | 'judge'>;

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** Carry a finished review into delivery of the same revision so that a late
 * finding can go to a Judge without replacing the delivery attempt. */
function advance(current: Active, entry: Entry): Active {
  if (entry.role !== null) {
    return { ...current, [entry.role]: entry };
  }
  if (
    entry.step === 'deliver' &&
    current.step?.work_revision === entry.work_revision &&
    (current.step.step === 'review' || current.step.step === 'deliver')
  ) {
    return { ...current, step: entry };
  }
  if (
    current.step === null ||
    current.step.state === 'completed' ||
    current.step.state === 'waiting'
  ) {
    return { judge: null, reviewer: null, step: entry };
  }
  return { ...current, step: entry };
}

async function snapshot(read: AgreementReader, id: string) {
  const ref = await subject(read, id);
  if (ref.kind === 'delivery') {
    await groupOf(read, id);
  } else {
    await currentTasks(read, [id]);
  }
  const workflow = workflowViewOf(ref.key, await read.progressWorkflow(ref.key));
  const history = await read.progressHistory(id);
  const current = history.reduce<Active>(advance, { judge: null, reviewer: null, step: null });
  return { current, history, id, workflow };
}

type Snapshot = Awaited<ReturnType<typeof snapshot>>;

function view({ current, history, id, workflow }: Snapshot): WorkflowProgressView {
  const { enabled, project, latest_revision } = workflow;
  return {
    ...current,
    enabled,
    id,
    latest_revision,
    project,
    version: digest([
      id,
      workflow.version,
      workflow.generation,
      enabled,
      history.length,
      history.at(-1)?.request_digest,
    ]),
  };
}

export function readProgress(store: Store, input: EngineInput<'progress'>) {
  return store.readAgreements(async (read) => {
    const saved = await snapshot(read, input.id);
    return { ...view(saved), ...(input.history ? { history: saved.history } : {}) };
  });
}

function refused(message: string): never {
  throw conflict(
    message,
    'read progress and check the actual work and any outstanding results first',
  );
}

function validate(input: Input) {
  for (const [name, value] of Object.entries(input)) {
    if (typeof value === 'string') {
      requireText(value, name);
    }
  }
  if (input.role && input.step !== 'review') {
    throw validation('a role belongs to the review step');
  }
  if (!input.role && (input.model || input.provider)) {
    throw validation('only a review role takes a model and provider');
  }
  if (input.state === 'waiting') {
    if (input.attempt || input.provider || input.model) {
      throw validation('a waiting step or role has not started an attempt');
    }
  } else if (!input.attempt) {
    throw validation('name the attempt that started this work');
  }
  if (input.state === 'completed' && !input.result) {
    throw validation('name the durable result, or clean for a review without findings');
  }
  if (input.state !== 'completed' && input.result) {
    throw validation('only completed work takes a result');
  }
  if (['waiting', 'uncertain', 'interrupted'].includes(input.state) && !input.reason) {
    throw validation('say what is waiting or what happened to this attempt');
  }
}

function lateReview({ step }: Active) {
  return (step?.step === 'review' && step.state === 'completed') || step?.step === 'deliver';
}

/** A new finding must identify the evidence. A retry continues the same
 * Judge. It cannot turn an old finding into another review. */
function checkLateJudge(input: Input, { current, history, workflow }: Snapshot) {
  const { step, reviewer, judge } = current;
  if (
    input.role !== 'judge' ||
    step?.work_revision !== input.work_revision ||
    reviewer?.state !== 'completed' ||
    reviewer.work_revision !== input.work_revision
  ) {
    refused('a late finding needs a completed review of this work revision');
  }
  if (judge && judge.state !== 'completed') {
    return judge;
  }
  if (
    !workflow.enabled ||
    !input.reason ||
    (input.state !== 'started' && input.state !== 'waiting')
  ) {
    refused('identify the new findings in the reason before starting a late Judge');
  }
  if (
    history.some(
      (entry) =>
        entry.role === 'judge' &&
        entry.work_revision === input.work_revision &&
        (entry.reason === input.reason || (input.attempt && entry.attempt === input.attempt)),
    )
  ) {
    refused('these findings or this Judge attempt are already recorded');
  }
  return null;
}

function checkRole(input: Input, { step, reviewer, judge }: Active) {
  if (
    step?.step !== 'review' ||
    step.state !== 'started' ||
    step.work_revision !== input.work_revision
  ) {
    refused('start review of this work revision before recording a role');
  }
  if (input.role === 'judge' && (reviewer?.state !== 'completed' || reviewer.result === 'clean')) {
    refused('a Judge requires completed reviewer findings');
  }
  if (input.role === 'reviewer' && judge !== null) {
    refused('the Judge already has the findings');
  }
}

function checkReview({ reviewer, judge }: Active) {
  if (reviewer?.state !== 'completed') {
    refused('the reviewer has no completed result');
  }
  if (reviewer.result !== 'clean' && judge?.state !== 'completed') {
    refused('the findings need a ruling');
  }
}

/** A return value pins the method and selection. Waiting for a missing
 * prerequisite has not started an attempt, so its selection can still change. */
function pinned(input: Input, saved: Snapshot): Entry | null {
  const { current, history, workflow } = saved;
  const { step } = current;
  let previous = input.role ? current[input.role] : step;
  if (input.role) {
    if (lateReview(current)) {
      previous = checkLateJudge(input, saved);
    } else {
      checkRole(input, current);
    }
  } else if (lateReview(current) && current.judge && current.judge.state !== 'completed') {
    refused('finish the outstanding ruling before advancing delivery');
  }
  const begins = input.state === 'started' || input.state === 'waiting';
  if (!previous || previous.state === 'waiting' || previous.state === 'completed') {
    if (!begins) {
      refused('no such attempt is in progress');
    }
    if (
      previous?.state === 'completed' &&
      (input.role ||
        (previous.step === input.step && previous.work_revision === input.work_revision))
    ) {
      refused('this work already has a completed result');
    }
    if (!input.role && !workflow.enabled) {
      refused('the workflow is off for new steps');
    }
    return null;
  }
  if (input.step !== previous.step || input.work_revision !== previous.work_revision) {
    refused('the unfinished work is for another step or revision');
  }
  // A checkpoint updates the handoff for a running attempt. It does not
  // select a new method, change provider or permit a second worker.
  if (
    (previous.state === 'started' || previous.state === 'uncertain') &&
    input.state === 'started' &&
    previous.attempt === input.attempt
  ) {
    return previous;
  }
  if (begins) {
    if (input.state !== 'started' || previous.state !== 'interrupted') {
      refused('establish that the earlier attempt stopped without a result before retrying');
    }
    if (
      history.some(
        (item) =>
          item.step === input.step &&
          item.role === previous.role &&
          item.attempt === input.attempt &&
          item.work_revision === input.work_revision,
      )
    ) {
      refused('use a new attempt for a retry');
    }
  } else if (input.attempt !== previous.attempt || previous.state === 'interrupted') {
    refused('this attempt is no longer running');
  }
  return previous;
}

/** A role taking up a review after switch-off still belongs to that review. */
async function selection(
  read: AgreementReader,
  saved: Snapshot,
  input: Input,
  prior: Entry | null,
) {
  const { current, workflow } = saved;
  if (input.role && !prior && !workflow.enabled && current.step) {
    const revision = current.step.settings_revision;
    return workflowViewOf(
      workflow.project,
      await read.progressWorkflow(workflow.project, revision),
      revision,
    );
  }
  return workflow;
}

function chooseModel(input: Input, settings: WorkflowView, prior: Entry | null) {
  if (!input.role) {
    return { model: null, provider: null };
  }
  const field = input.role === 'judge' ? 'judge_model' : 'reviewer_model';
  const selected = prior ? prior.model : settings.fields[field].value;
  if (selected && input.model && selected !== input.model) {
    refused(`the ${input.role} needs model ${selected}`);
  }
  const starting = input.state === 'started' && prior?.attempt !== input.attempt;
  if (starting && (!input.model || !input.provider)) {
    throw validation('name the actual model and authorized provider for this role');
  }
  if (prior && !starting && input.provider && input.provider !== prior.provider) {
    refused('the running role has a different provider');
  }
  return { model: input.model ?? selected, provider: input.provider ?? prior?.provider ?? null };
}

export function recordProgress(store: Store, input: Input) {
  validate(input);
  return store.transact(async (w) => {
    const saved = await snapshot(w, input.id);
    const request_digest = digest(input);
    const duplicate = saved.history.find((entry) => entry.request_id === input.request_id);
    if (duplicate) {
      if (duplicate.request_digest !== request_digest) {
        refused('this request ID was used for another progress write');
      }
      return { ...view(saved), recorded: duplicate.number };
    }
    if (input.version !== view(saved).version) {
      refused('the workflow or progress changed');
    }
    const prior = pinned(input, saved);
    if (input.step === 'review' && !input.role && input.state === 'completed') {
      checkReview(saved.current);
    }
    const settings = await selection(w, saved, input, prior);
    // The role's model can change before it starts, but the review's
    // instructions must never come from the delivery step.
    const method = input.role ? (saved.current.reviewer ?? saved.current.step) : prior;
    const choice = settings.steps.find((item) => item.step === input.step)!;
    // A waiting late Judge already has evidence, even before its model is pinned.
    const { judge } = saved.current;
    const continuingLateJudge =
      input.role === 'judge' && lateReview(saved.current) && judge && judge.state !== 'completed';
    const entry = await w.insertProgress({
      ...chooseModel(input, settings, prior),
      at: now(),
      attempt: input.attempt ?? null,
      id: input.id,
      instructions: method ? method.instructions : choice.instructions.value,
      next: input.next,
      number: saved.history.length + 1,
      project: settings.project,
      reason: input.reason ?? (continuingLateJudge ? judge.reason : null),
      request_digest,
      request_id: input.request_id,
      result: input.result ?? null,
      role: input.role ?? null,
      settings_revision: prior?.settings_revision ?? settings.revision,
      skill: method ? method.skill : choice.skill.value,
      state: input.state,
      step: input.step,
      work_revision: input.work_revision,
    });
    saved.history.push(entry);
    saved.current = advance(saved.current, entry);
    return { ...view(saved), recorded: entry.number };
  });
}
