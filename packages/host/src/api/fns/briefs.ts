import { consoleSchemas, engineSchemas, parseEngineInput } from '@mimir/contract';
import type { ConsoleInput, EngineInput } from '@mimir/contract';
import { createServerFn } from '@tanstack/react-start';

import { engine } from './engine';

/*
 * The daily brief's server functions: a project's latest brief, one
 * brief by its id, the records a brief's pieces cite, and the strip's counts.
 * Each is one Engine method on the host's shared Engine, named after the method
 * and validated by its contract input schema through `parseEngineInput`. Reads
 * are GETs, and the cache keys and every other query policy stay in
 * brief-queries.ts. The one write is an earlier build's.
 */

/** A project's latest brief, or null when it has none. */
export const latestBrief = createServerFn({ method: 'GET' })
  .validator((input: EngineInput<'latestBrief'>) =>
    parseEngineInput(engineSchemas.latestBrief.input, input),
  )
  .handler(async ({ data }) => (await engine()).latestBrief(data));

/** One brief by its id (`KEY-bN`); an unknown id or an archived project is not found. */
export const getBrief = createServerFn({ method: 'GET' })
  .validator((input: EngineInput<'getBrief'>) =>
    parseEngineInput(engineSchemas.getBrief.input, input),
  )
  .handler(async ({ data }) => (await engine()).getBrief(data));

/**
 * Marks a brief read, for a console tab still running an earlier build, which
 * reads and marks a brief through this function. This console marks one as it
 * does any inbox entry (`readInboxEntry`). The function's id comes from this
 * file and this name, so both stay.
 */
export const markBriefRead = createServerFn({ method: 'POST' })
  .validator((input: EngineInput<'markBriefRead'>) =>
    parseEngineInput(engineSchemas.markBriefRead.input, input),
  )
  .handler(async ({ data }) => (await engine()).markBriefRead(data));

/**
 * The records a brief's pieces cite, once each in reading order, with their
 * kinds and titles. A record no active project holds now reads as missing, not
 * as a failure: a brief keeps citing a record whose project was archived after
 * it was saved.
 */
export const briefRecords = createServerFn({ method: 'GET' })
  .validator((input: ConsoleInput<'briefRecords'>) =>
    parseEngineInput(consoleSchemas.briefRecords.input, input),
  )
  .handler(async ({ data }) => (await engine()).console.briefRecords(data));

/** What changed on a project between a brief's predecessor and that brief, by brief id. */
export const briefChanges = createServerFn({ method: 'GET' })
  .validator((input: ConsoleInput<'briefChanges'>) =>
    parseEngineInput(consoleSchemas.briefChanges.input, input),
  )
  .handler(async ({ data }) => (await engine()).console.briefChanges(data));
