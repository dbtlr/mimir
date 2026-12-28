import { validation } from '../errors';

/**
 * The shared stored-text rule: no stored text holds a NUL (U+0000, MMR-831)
 * or half a character (MMR-1158). Neither database keeps both faithfully.
 * PostgreSQL refuses a NUL and SQLite stores it. A text column on either saves
 * half a character as U+FFFD, while a JSON column refuses it on PostgreSQL and
 * stores it on SQLite. Without one rule a write is changed without a word, or
 * fails with a raw database error, and a SQLite store holding either cannot
 * import into PostgreSQL. The rule is one `validation` refusal on every
 * backend, raised before anything is written.
 */

/** Why text cannot be stored. `half_character` is an unpaired UTF-16 surrogate, as an emoji cut in two leaves. */
export type TextFault = 'half_character' | 'nul';

export function halfCharacterIn(text: string): TextFault | undefined {
  return text.isWellFormed() ? undefined : 'half_character';
}

/** What keeps `text` out of a store, or `undefined` when nothing does. */
export function textFaultOf(text: string): TextFault | undefined {
  return text.includes('\u0000') ? 'nul' : halfCharacterIn(text);
}

/** What a refusal says of each fault, after the name of the field. */
export const TEXT_FAULT_WORDS: Record<TextFault, string> = {
  half_character: 'contains half a character (an unpaired UTF-16 surrogate)',
  nul: 'contains a NUL character (U+0000)',
};

const REMEDIES: Record<TextFault, string> = {
  half_character: 'remove or retype the character, often an emoji cut in two; nothing was saved',
  nul: 'remove the NUL character; stored text cannot hold one, and nothing was saved',
};

/** Where a fault sits: a dotted/indexed path such as `options[1].label`. */
function joinPath(parent: string, key: string | number): string {
  if (typeof key === 'number') {
    return `${parent}[${String(key)}]`;
  }
  return parent === '' ? key : `${parent}.${key}`;
}

export type FoundTextFault = { fault: TextFault; path: string };

/**
 * The first string, or object key, under `value` that `faultOf` faults, or
 * `undefined` when there is none. Walks arrays and plain objects; every other
 * value (numbers, dates, booleans, null) holds no text. `root` names the value
 * itself when it is a bare string.
 */
export function findTextFault(
  value: unknown,
  root = '',
  faultOf: (text: string) => TextFault | undefined = textFaultOf,
): FoundTextFault | undefined {
  if (typeof value === 'string') {
    const fault = faultOf(value);
    return fault === undefined ? undefined : { fault, path: root };
  }
  if (Array.isArray(value)) {
    for (const [index, entry] of value.entries()) {
      const found = findTextFault(entry, joinPath(root, index), faultOf);
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  }
  if (typeof value === 'object' && value !== null && !(value instanceof Date)) {
    for (const [key, entry] of Object.entries(value)) {
      const path = joinPath(root, key);
      const fault = faultOf(key);
      const found = fault === undefined ? findTextFault(entry, path, faultOf) : { fault, path };
      if (found !== undefined) {
        return found;
      }
    }
  }
  return undefined;
}

/** The refusal for a fault; its `path` is empty only for a bare string with no name. */
export function textRefusal({ fault, path }: FoundTextFault) {
  return validation(`${path === '' ? 'text' : path} ${TEXT_FAULT_WORDS[fault]}`, REMEDIES[fault]);
}

/**
 * Refuse text no store can hold anywhere in `value`, a write's input. `name`
 * labels a bare string, such as a remote. Runs in the Engine's domain layer, so
 * every transport and both backends get the same refusal, and BEFORE any patch
 * or write is built.
 */
export function refuseUnstorableText(
  value: unknown,
  name = '',
  faultOf: (text: string) => TextFault | undefined = textFaultOf,
): void {
  const found = findTextFault(value, name, faultOf);
  if (found !== undefined) {
    throw textRefusal(found);
  }
}
