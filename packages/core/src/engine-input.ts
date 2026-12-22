import { parseEngineInput } from '@mimir/contract';
import type { z } from 'zod';

import { validation } from './errors';
import { isSeedRef } from './ids';
import { refuseNul } from './mutations/stored-text';

/**
 * Parse one Engine method's input as the contract does, after the stored-text
 * rule (MMR-831): a NUL anywhere in the input is refused with the same
 * `validation` error on every backend. Every `LocalEngine` method parses
 * through here except `saveBrief`, whose contract orders its refusals (an
 * unknown project first) and so reports a NUL in its combined failure list;
 * the rule covers each other text-bearing write at one choke point.
 *
 * `matchOnly` names top-level fields the method only compares against stored
 * data and never writes (`untag.tags`, `seedUpdate.expected`); they stay out
 * of the scan so a NUL an earlier build stored can still be named and removed.
 */
export function parseStoredInput<T extends z.ZodType>(
  schema: T,
  value: unknown,
  matchOnly: readonly string[] = [],
): z.output<T> {
  refuseNul(
    matchOnly.length > 0 && typeof value === 'object' && value !== null
      ? Object.fromEntries(Object.entries(value).filter(([key]) => !matchOnly.includes(key)))
      : value,
  );
  return parseEngineInput(schema, value);
}

/** A blank required text is a refusal in the Engine, so every client gets the same one. */
export function requireText(value: string, what: string) {
  if (value.trim() === '') {
    throw validation(`${what} cannot be blank`);
  }
}

/** The Engine takes `upstream` as a seed id or null; the CLI's 'none' sentinel stays in the CLI. */
export function requireSeedUpstream(upstream: string | null | undefined) {
  if (typeof upstream === 'string' && !isSeedRef(upstream)) {
    throw validation(`upstream expects a seed id (KEY-sN) or null to clear, got ${upstream}`);
  }
}
