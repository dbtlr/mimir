import { parseEngineInput } from '@mimir/contract';
import type { z } from 'zod';

import { refuseNul } from './mutations/stored-text';

/**
 * Parse one Engine method's input as the contract does, after the stored-text
 * rule (MMR-831): a NUL anywhere in the input is refused with the same
 * `validation` error on every backend. Every `LocalEngine` method parses
 * through here, so the rule covers each text-bearing write at one choke point.
 */
export function parseStoredInput<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  refuseNul(value);
  return parseEngineInput(schema, value);
}
