import { consoleSchemas, engineSchemas, parseEngineInput } from '@mimir/contract';
import type { ConsoleInput, EngineInput } from '@mimir/contract';
import { createServerFn } from '@tanstack/react-start';

import { engine } from './engine';

/*
 * The project workflow's server functions: the read every client has, and the
 * save and the switch only the console has. The Engine refuses those two from
 * every other caller, so no function here checks who asks.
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

/** Turn the workflow on or off, over the exact saved revision and state the operator reviewed. */
export const setWorkflowEnabled = createServerFn({ method: 'POST' })
  .validator((input: ConsoleInput<'setWorkflowEnabled'>) =>
    parseEngineInput(consoleSchemas.setWorkflowEnabled.input, input),
  )
  .handler(async ({ data }) => (await engine()).console.setWorkflowEnabled(data));
