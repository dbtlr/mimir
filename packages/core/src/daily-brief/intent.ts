import type { BriefView, EngineInput } from '@mimir/contract';

import { notFound, projectNotFound, validation } from '../errors';
import { parseIdentity, renderBriefRef } from '../ids';
import type { Store } from '../store';
import { checkDailyBrief } from './check';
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

export function markBriefRead(store: Store, id: string): Promise<BriefView> {
  return store.briefs.markRead(briefRef(id));
}

/**
 * Save what a brief run returned. The refusals hold in the contract's order: an
 * unknown project, an archived one, a switch that is off, then the content. The
 * store re-checks the first three inside its write, which stays the authority.
 */
export async function saveBrief(store: Store, input: EngineInput<'saveBrief'>): Promise<BriefView> {
  const project = (await store.loadProjects()).find(({ key }) => key === input.project);
  if (project === undefined) {
    throw projectNotFound(input.project);
  }
  if (project.archived_at === null && project.briefed) {
    const checked = await checkDailyBrief(store, input.brief, input.project);
    if (!checked.ok) {
      throw validation(
        `the brief fails ${String(checked.failures.length)} check${checked.failures.length === 1 ? '' : 's'}:\n${checked.failures.map(failureLine).join('\n')}`,
        'fix every failure and save again',
      );
    }
  }
  return store.briefs.save({
    model: input.model,
    pageReadAt: input.page_read_at.toISOString(),
    pieces: input.brief.pieces,
    project: input.project,
  });
}

/** Every active project's latest unread brief with pieces. */
export function briefInbox(store: Store): Promise<BriefView[]> {
  return store.briefs.inbox();
}
