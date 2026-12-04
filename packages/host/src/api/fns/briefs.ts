import { consoleSchemas, engineSchemas, parseEngineInput } from '@mimir/contract';
import type { ConsoleInput, EngineInput } from '@mimir/contract';
import { createServerFn } from '@tanstack/react-start';

import { engine } from './engine';

/*
 * The daily brief's server functions (ADR 0048): the inbox and the read mark.
 * Each is one Engine method on the host's shared Engine, named after the
 * method and validated by its contract input schema through
 * `parseEngineInput`. Reads are GETs and writes are POSTs; the cache keys and
 * every other query policy stay in brief-queries.ts and brief-mutations.ts.
 */

/** Each active project's latest unread brief with pieces, newest saved first. */
export const briefInbox = createServerFn({ method: 'GET' })
  .validator((input: ConsoleInput<'briefInbox'>) =>
    parseEngineInput(consoleSchemas.briefInbox.input, input),
  )
  .handler(async ({ data }) => (await engine()).console.briefInbox(data));

/** Mark a brief read; a brief already read stays as it was. */
export const markBriefRead = createServerFn({ method: 'POST' })
  .validator((input: EngineInput<'markBriefRead'>) =>
    parseEngineInput(engineSchemas.markBriefRead.input, input),
  )
  .handler(async ({ data }) => (await engine()).markBriefRead(data));
