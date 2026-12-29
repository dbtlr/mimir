import { consoleSchemas, engineSchemas, parseEngineInput } from '@mimir/contract';
import type { ConsoleInput, EngineInput } from '@mimir/contract';
import { createServerFn } from '@tanstack/react-start';

import { engine } from './engine';

/*
 * The project workflow's server functions: the read every client has, and the
 * save only the console has. The Engine refuses the save from every other
 * caller, so neither function checks who asks.
 */

/** A project's workflow settings: the newest revision, or the one named; `history` lists them all. */
export const workflow = createServerFn({ method: 'GET' })
  .validator((input: EngineInput<'workflow'>) =>
    parseEngineInput(engineSchemas.workflow.input, input),
  )
  .handler(async ({ data }) => (await engine()).workflow(data));

/** Save a whole draft as one revision, over the exact settings it was opened from. */
export const saveWorkflow = createServerFn({ method: 'POST' })
  .validator((input: ConsoleInput<'saveWorkflow'>) =>
    parseEngineInput(consoleSchemas.saveWorkflow.input, input),
  )
  .handler(async ({ data }) => (await engine()).console.saveWorkflow(data));
