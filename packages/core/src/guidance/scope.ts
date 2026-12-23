import { validation } from '../errors';
import { parseChangeRef, parseRuleRef } from '../ids';
import type { Store } from '../store';
import { closedChange, missing, sessionFromConsole, sessionMissing } from './refusals';
import type { GuidanceWriter, StoredChange } from './store';

/* What every guidance verb does first: read its id, its session, and the open change. */

type Ref = { id: string; project: string };

export function ruleRef(id: string): Ref {
  const ref = parseRuleRef(id);
  if (ref === null) {
    throw validation(`${id} is not a guidance rule`, 'use a KEY-gN id');
  }
  return { id, project: ref.key };
}

/** A rule named beside `project`'s own records, which must be one of its rules. */
export function requireRuleOf(project: string, id: string): void {
  if (ruleRef(id).project !== project) {
    throw validation(`${id} is not a rule of ${project}`, 'name a rule of the same project');
  }
}

export function changeRef(id: string): Ref {
  const ref = parseChangeRef(id);
  if (ref === null) {
    throw validation(`${id} is not a guidance change`, 'use a KEY-cN id');
  }
  return { id, project: ref.key };
}

/**
 * The session a write to a draft or to a change's rules is stored with. The
 * console's writes are the operator's and name none; every other caller, one
 * with no name included, must say which session made the edit.
 */
export function sessionOf(store: Store, session: string | undefined): string | null {
  if (store.guidance.caller === 'console') {
    if (session !== undefined) {
      throw sessionFromConsole();
    }
    return null;
  }
  if (session === undefined || session.trim() === '') {
    throw sessionMissing();
  }
  return session;
}

export async function openChange(w: GuidanceWriter, id: string): Promise<StoredChange> {
  const change = await w.loadChange(id);
  if (change === undefined) {
    throw missing(id);
  }
  if (change.lifecycle !== 'open') {
    throw closedChange(id, change.lifecycle);
  }
  return change;
}

export async function answer<T>(read: Promise<T | undefined>, id: string): Promise<T> {
  const value = await read;
  if (value === undefined) {
    throw missing(id);
  }
  return value;
}
