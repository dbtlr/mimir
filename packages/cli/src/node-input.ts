/**
 * The input rules the node-write commands share: how a typed id or flag value
 * becomes what the Engine takes. The Engine takes canonical ids and typed
 * values; deciding that a token names the wrong kind of record, or reading
 * `--upstream none` as a clear, is the client's job, and the refusals keep the
 * old CLI's words.
 */
import type { Content } from '@loomcli/core';
import { blankProse, MimirError, projectNotFound } from '@mimir/contract';
import type { ClearOnlyProse } from '@mimir/contract';

import { MimirUsageError } from './failures';
import type { Grammar } from './ports';

/** What a not-found refusal points at when the Engine named none. */
export const LIST_HINT = 'see what exists: mimir list -f ids';

/** What a refusal says when a seed id stands where a node id belongs. */
/** What a refused brief id points to: a brief is read with `get` and written by the daily brief run. */
export const BRIEF_HINT = 'a brief takes get only; the daily brief run writes it';
export const SEED_HINT = 'act on a seed with promote / reject / resolve';

/** Comma-separated ids or tags as a list, blanks dropped. */
export function splitCsv(csv: string): string[] {
  return csv
    .split(',')
    .map((token) => token.trim())
    .filter((token) => token !== '');
}

/** A comma-separated id list as it reads in a note: `MMR-3, MMR-4`. */
export const idList = (csv: string): string => splitCsv(csv).join(', ');

/**
 * A token that must name a task, phase, or initiative. A project, artifact, or
 * seed id is a refusal that says what it names; a malformed or absent id is
 * left to the Engine, which answers that it does not exist.
 */
export function nodeToken(
  grammar: Grammar,
  token: string,
  expected = 'task, phase, or initiative',
): string {
  const kind = grammar.idKind(token);
  if (kind === 'decision') {
    throw new MimirError(
      'validation',
      `${token} is a decision, not a ${expected}`,
      'use get, update, confirm, or overturn; decide records a new decision',
    );
  }
  if (kind === 'brief') {
    throw new MimirError('validation', `${token} is a brief, not a ${expected}`, BRIEF_HINT);
  }
  if (kind === 'project') {
    throw new MimirError('validation', `${token} is a project, not a ${expected}`);
  }
  if (kind === 'artifact') {
    throw new MimirError('validation', `${token} is an artifact, not a ${expected}`);
  }
  if (kind === 'delivery') {
    throw new MimirError('validation', `${token} is a delivery, not a ${expected}`);
  }
  if (kind === 'seed') {
    throw new MimirError('validation', `${token} is a seed, not a ${expected}`, SEED_HINT);
  }
  return token;
}

/** A blank where an id belongs is a malformed invocation, not a lookup miss. */
export function requireIdToken(token: string, verb: string, flag: string): string {
  if (token.trim() === '') {
    throw new MimirUsageError(`${verb} --${flag} expects an id (KEY-seq)`);
  }
  return token;
}

/**
 * Run an Engine write whose ids were typed by the caller. A not-found refusal
 * that names one of `tokens` and carries no hint gains the list hint, so the
 * caller learns where to look.
 */
export async function withListHint<T>(
  tokens: readonly string[],
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (
      error instanceof MimirError &&
      error.code === 'not_found' &&
      error.hint === undefined &&
      tokens.some((token) => error.message === `${token} doesn't exist`)
    ) {
      throw new MimirError('not_found', error.message, LIST_HINT);
    }
    throw error;
  }
}

/** Run an Engine write on a project the caller named; one that is not there gains the create hint. */
export async function withProjectHint<T>(key: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (
      error instanceof MimirError &&
      error.code === 'not_found' &&
      error.hint === undefined &&
      error.message === `${key} doesn't exist`
    ) {
      throw projectNotFound(key);
    }
    throw error;
  }
}

/** The flag that clears each long prose field, which blank text may not. */
const CLEAR_FLAGS: readonly (readonly [field: ClearOnlyProse, flag: string])[] = [
  ['agreement', '--clear-agreement'],
  ['description', '--clear-desc'],
  ['next', '--clear-direction'],
];

/**
 * Run an Engine write whose `--direction`, `--desc`, or `--agreement` text may be blank. The
 * Engine refuses blank text and says only that `null` clears; a refusal gains
 * the flag that clears here.
 */
export async function withClearHint<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    for (const [field, flag] of CLEAR_FLAGS) {
      const refusal = blankProse(field);
      if (
        error instanceof MimirError &&
        error.code === refusal.code &&
        error.message === refusal.message
      ) {
        throw new MimirError(refusal.code, refusal.message, `to clear it, use ${flag}`);
      }
    }
    throw error;
  }
}

/**
 * A prose flag and its clear flag as the Engine takes them: the text, `null`
 * for the clear, or `undefined` to leave it alone. Both at once is a usage
 * error; `--clear-x=false` reads as not given.
 */
export function proseOrClear(
  text: string | undefined,
  clear: boolean | undefined,
  usage: string,
): string | null | undefined {
  if (clear !== true) {
    return text;
  }
  if (text !== undefined) {
    throw new MimirUsageError(usage);
  }
  return null;
}

/** The clear sentinel `--upstream` takes. */
const UPSTREAM_CLEAR = 'none';

/**
 * `--upstream KEY-sN` or `--upstream none`: a seed id, `null` to clear, or
 * `undefined` to leave it alone. Anything else is a usage error.
 */
export function parseUpstream(
  grammar: Grammar,
  raw: string | undefined,
): string | null | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (raw === UPSTREAM_CLEAR) {
    return null;
  }
  if (grammar.idKind(raw) === 'seed') {
    return raw;
  }
  throw new MimirUsageError(
    `--upstream expects a seed id (KEY-sN) or '${UPSTREAM_CLEAR}' to clear, got ${raw}`,
  );
}

/** The tri-state of a converse flag pair such as `--open-ended` and `--not-open-ended`. */
export function flagPair(
  on: boolean | undefined,
  off: boolean | undefined,
  usage: string,
): boolean | undefined {
  if (on === true && off === true) {
    throw new MimirUsageError(usage);
  }
  if (on === true) {
    return true;
  }
  return off === true ? false : undefined;
}

/**
 * The text of a content source, or '' when it is the process's stdin and that
 * is an interactive terminal: the old CLI never blocks waiting for a keyboard,
 * so a missing body is the caller's usage refusal instead.
 */
export async function contentText(
  source: Content | undefined,
  stdinInteractive: boolean,
): Promise<string> {
  if (source === undefined || (source.kind === 'stdin' && stdinInteractive)) {
    return '';
  }
  return source.text();
}
