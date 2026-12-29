import { consoleSchemas, parseEngineInput } from '@mimir/contract';
import type { ConsoleInput } from '@mimir/contract';
import { createServerFn } from '@tanstack/react-start';

import { engine } from './engine';

/*
 * A task's pickup: where it stands with its agreement, and the operator's
 * answer to it. The Engine takes an answer from the console alone, and refuses
 * one that names another version than the board's, so neither function checks
 * who asks or what they saw.
 */

/** One version of a task, its agreement, and its merge terms; null while the project's workflow is off. */
export const pickup = createServerFn({ method: 'GET' })
  .validator((input: ConsoleInput<'pickup'>) =>
    parseEngineInput(consoleSchemas.pickup.input, input),
  )
  .handler(async ({ data }) => (await engine()).console.pickup(data));

/** Approve the version named, let it begin, or both. It starts nothing and opens no thread. */
export const answerPickup = createServerFn({ method: 'POST' })
  .validator((input: ConsoleInput<'answerPickup'>) =>
    parseEngineInput(consoleSchemas.answerPickup.input, input),
  )
  .handler(async ({ data }) => (await engine()).console.answerPickup(data));
