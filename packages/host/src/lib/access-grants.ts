import { refusedByHost } from '../api/errors';
import type { ListedGrant, NewGrantInput } from '../api/fns/access-grants';
import { dayName } from './day-folds';
import { capitalized } from './sentence-case';
import { STATE_MARKS } from './state-marks';
import type { StateMark } from './state-marks';
import { ago } from './time';
import { dayOf } from './work-page';

/*
 * What the Access grants page says about a grant, and what its form sends.
 * Pure, so the wording is proved once and the page only draws it.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

export type GrantAccess = ListedGrant['access'];

/** Whether a grant's token has stopped working on its own. */
export function grantExpired(grant: Pick<ListedGrant, 'expires_at'>, now = Date.now()): boolean {
  return grant.expires_at !== null && Date.parse(grant.expires_at) <= now;
}

/** A grant's mark: a dash once it expired, else in use or never used, as a paired device's is. */
export function grantMark(grant: ListedGrant, now = Date.now()): StateMark {
  if (grantExpired(grant, now)) {
    return STATE_MARKS.signal.expired;
  }
  return grant.last_used_at === null ? STATE_MARKS.signal.unused : STATE_MARKS.signal.success;
}

/** The last use of a live grant: how long ago within a week, then its day. */
function liveUse(at: string, zone: string, now: number): string {
  return now - Date.parse(at) < 7 * DAY_MS
    ? `Used ${ago(at, now)}.`
    : `Used ${dayName(new Date(at), zone, now)}.`;
}

/**
 * A grant's second line, as two sentences: when it was used, then its expiry;
 * for an expired one, the day it expired (after the word "Expired"), then its last use.
 */
export function grantLife(
  grant: ListedGrant,
  zone: string,
  now = Date.now(),
): { expired: boolean; first: string; second: string } {
  const { expires_at: expiresAt, last_used_at: usedAt } = grant;
  if (expiresAt === null || !grantExpired(grant, now)) {
    return {
      expired: false,
      first: usedAt === null ? 'Never used.' : liveUse(usedAt, zone, now),
      second:
        expiresAt === null
          ? 'Doesn’t expire.'
          : `Expires ${dayName(new Date(expiresAt), zone, now)}.`,
    };
  }
  const first = `${dayName(new Date(expiresAt), zone, now)}.`;
  if (usedAt === null) {
    return { expired: true, first, second: 'Never used.' };
  }
  const sameDay = dayOf(Date.parse(usedAt), zone) === dayOf(Date.parse(expiresAt), zone);
  return {
    expired: true,
    first,
    second: `Last used ${sameDay ? 'that day' : dayName(new Date(usedAt), zone, now)}.`,
  };
}

/** Access grants' value on the Settings index: the grants that work now, else the expired ones left. */
export function accessGrantsValue(grants: readonly ListedGrant[], now = Date.now()): string {
  const expired = grants.filter((grant) => grantExpired(grant, now)).length;
  const active = grants.length - expired;
  if (active > 0) {
    return `${String(active)} active`;
  }
  return expired > 0 ? `${String(expired)} expired` : 'None';
}

/** How long a new grant lasts, in days; null does not expire. */
export const GRANT_TERMS = [
  { days: null, label: 'Never', value: 'never' },
  { days: 30, label: 'In 30 days', value: '30' },
  { days: 90, label: 'In 90 days', value: '90' },
  { days: 365, label: 'In 1 year', value: '365' },
] as const;
export type GrantTerm = (typeof GRANT_TERMS)[number];

/** The instant a term chosen at `from` ends; undefined for one that does not. */
export function termEnd(term: GrantTerm, from: number): Date | undefined {
  return term.days === null ? undefined : new Date(from + term.days * DAY_MS);
}

/** What the New grant form holds. */
export type GrantDraft = {
  name: string;
  access: GrantAccess;
  /** Kept while Manage is chosen, so a change of mind finds them again. */
  projects: readonly string[];
  term: GrantTerm;
};

/** Whether Create grant must wait: a field the level needs is empty. */
export function grantWaits({ access, name, projects }: GrantDraft): boolean {
  return name.trim() === '' || (access !== 'manage' && projects.length === 0);
}

/** The draft as the host takes it. The term runs from `from`, when the form showed its last day. */
export function newGrantInput(draft: GrantDraft, from: number): NewGrantInput {
  const { access, name, projects, term } = draft;
  const expiresAt = termEnd(term, from)?.toISOString();
  const facts = { name, ...(expiresAt === undefined ? {} : { expiresAt }) };
  return access === 'manage' ? { ...facts, access } : { ...facts, access, projects: [...projects] };
}

/** Where a failed create shows: under the field its refusal names, else in the footer. */
export type CreateFailure = { at: 'name' | 'projects' | 'footer'; message: string };

const sentence = (text: string) => `${text.replace(/\.$/, '')}.`;

/**
 * What a failed create says. The host's own reason, under the field it names;
 * and when no answer came, that the grant may exist, since its token is lost.
 */
export function createFailure(error: unknown): CreateFailure {
  if (!refusedByHost(error)) {
    return {
      at: 'footer',
      message:
        'The host didn’t confirm the grant. It may be on the list without its token: revoke it there, then create another.',
    };
  }
  const reason = sentence(`Not created: ${error.message}`);
  if (/\bname\b/.test(error.message)) {
    const hint = error.hint === undefined ? '' : ` ${sentence(capitalized(error.hint))}`;
    return { at: 'name', message: `${reason}${hint}` };
  }
  return {
    at: /\bproject\b|doesn't exist/.test(error.message) ? 'projects' : 'footer',
    message: reason,
  };
}
