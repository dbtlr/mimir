import { validation } from '../errors';

/**
 * The shared stored-text rule (MMR-831): no stored text holds a NUL
 * (U+0000). PostgreSQL `text` and `jsonb` refuse it and SQLite stores it, so
 * without one rule a write that succeeds on SQLite fails on a Postgres host
 * with a raw database error, and a SQLite store holding a NUL cannot import
 * into Postgres. The rule is one `validation` refusal on every backend, raised
 * before anything is written.
 */

/** Where a NUL sits: a dotted/indexed path such as `options[1].label`. */
function joinPath(parent: string, key: string | number): string {
  if (typeof key === 'number') {
    return `${parent}[${String(key)}]`;
  }
  return parent === '' ? key : `${parent}.${key}`;
}

/**
 * The path of the first string, or object key, under `value` that holds a NUL,
 * or `undefined` when none does. Walks arrays and plain objects; every other
 * value (numbers, dates, booleans, null) cannot hold one. `root` names the
 * value itself when it is a bare string.
 */
export function findNul(value: unknown, root = ''): string | undefined {
  if (typeof value === 'string') {
    return value.includes('\u0000') ? root : undefined;
  }
  if (Array.isArray(value)) {
    for (const [index, entry] of value.entries()) {
      const found = findNul(entry, joinPath(root, index));
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  }
  if (typeof value === 'object' && value !== null && !(value instanceof Date)) {
    for (const [key, entry] of Object.entries(value)) {
      if (key.includes('\u0000')) {
        return joinPath(root, key);
      }
      const found = findNul(entry, joinPath(root, key));
      if (found !== undefined) {
        return found;
      }
    }
  }
  return undefined;
}

/** The refusal for a NUL at `path`; `path` is empty only for a bare string. */
export function nulRefusal(path: string, record?: string) {
  const where = record === undefined ? path : `${record} ${path}`;
  return validation(
    `${where === '' ? 'text' : where} contains a NUL character (U+0000)`,
    'remove the NUL character; stored text cannot hold one, and nothing was saved',
  );
}

/**
 * Refuse a NUL anywhere in `value`, a write's input. `name` labels a bare
 * string, such as a remote. Runs in the Engine's domain layer, so every
 * transport and both backends get the same refusal, and BEFORE any patch or
 * write is built.
 */
export function refuseNul(value: unknown, name = ''): void {
  const path = findNul(value, name);
  if (path !== undefined) {
    throw nulRefusal(path);
  }
}
