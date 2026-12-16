import type { BriefView, EngineInput } from '@mimir/contract';

import { assertBoardActive } from '../archive-lock';
import { notFound, projectNotFound, validation } from '../errors';
import { parseIdentity, renderBriefRef } from '../ids';
import type { Store } from '../store';
import { isCanonicalInstant, now } from '../time';
import { checkDailyBrief } from './check';
import { briefSwitchOff } from './store';
import type { BriefFailure } from './validate';

/** A brief id as stored, or a validation refusal for anything that is not a `KEY-bN` id. */
function briefRef(id: string): string {
  const parsed = parseIdentity(id);
  if (parsed?.kind !== 'brief') {
    throw validation(`${id} is not a brief`, 'use a KEY-bN id');
  }
  return renderBriefRef(parsed);
}

/** The project's state, or a not-found refusal when it is unknown or archived. */
async function activeProject(store: Store, key: string) {
  const project = (await store.loadProjects()).find((candidate) => candidate.key === key);
  if (project === undefined || project.archived_at !== null) {
    throw projectNotFound(key);
  }
  return project;
}

/** One failure per line, in the order the checks found them, with its piece when it has one. */
function failureLine({ code, message, piece }: BriefFailure): string {
  return `${piece === undefined ? '' : `piece ${String(piece)}: `}${message} (${code})`;
}

/** Read one brief; one whose project is archived or missing reads as absent. */
export async function getBrief(store: Store, id: string): Promise<BriefView> {
  const brief = await store.briefs.load(briefRef(id));
  const project =
    brief && (await store.loadProjects()).find((candidate) => candidate.key === brief.project_key);
  if (!brief || !project || project.archived_at !== null) {
    throw notFound(`${id} doesn't exist`);
  }
  return brief;
}

/** The project's newest brief, or null when it has none. */
export async function latestBrief(store: Store, project: string): Promise<BriefView | null> {
  await activeProject(store, project);
  return store.briefs.latest(project);
}

/** Mark a brief read; an absent one is not found by the id as given. */
export async function markBriefRead(store: Store, id: string): Promise<BriefView> {
  const ref = briefRef(id);
  if ((await store.briefs.load(ref)) === null) {
    throw notFound(`${id} doesn't exist`);
  }
  return store.briefs.markRead(ref);
}

/**
 * Save what a brief run returned. The refusals hold in the contract's order: an
 * unknown project, an archived one, a switch that is off, then one validation
 * refusal listing every failure (the model, the page time, the content). The
 * store re-checks the first three and the page time inside its write, which
 * stays the authority.
 */
export async function saveBrief(store: Store, input: EngineInput<'saveBrief'>): Promise<BriefView> {
  const project = (await store.loadProjects()).find(({ key }) => key === input.project);
  assertBoardActive(project, input.project);
  if (!project.briefed) {
    throw briefSwitchOff(input.project);
  }
  const failures: string[] = [];
  const pageReadAt = input.page_read_at.toISOString();
  if (input.model.trim() === '') {
    failures.push('the model is blank (model_blank)');
  }
  if (input.model.includes('\u0000')) {
    failures.push('the model contains a NUL character (U+0000) (model_nul)');
  }
  if (!isCanonicalInstant(pageReadAt) || pageReadAt > now()) {
    failures.push(
      `the page time ${pageReadAt} is not an instant at or before the save (page_time_invalid)`,
    );
  }
  const checked = await checkDailyBrief(store, input.brief, input.project);
  if (!checked.ok) {
    failures.push(...checked.failures.map(failureLine));
  }
  if (failures.length > 0 || !checked.ok) {
    throw validation(
      `the brief fails ${String(failures.length)} check${failures.length === 1 ? '' : 's'}:\n${failures.join('\n')}`,
      'fix every failure and save again',
    );
  }
  return store.briefs.save({
    model: input.model,
    pageReadAt,
    pieces: checked.brief.pieces,
    project: input.project,
  });
}

/** Every active project's latest unread brief with pieces. */
export function briefInbox(store: Store): Promise<BriefView[]> {
  return store.briefs.inbox();
}
