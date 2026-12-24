import { engineSchemas, parseEngineInput } from '@mimir/contract';
import type { EngineInput } from '@mimir/contract';
import { createServerFn } from '@tanstack/react-start';

import { engine } from './engine';

/*
 * Guidance's server functions: a project's rules and changes, one of each, a
 * search of the rules, how a task stands against them, and every write the
 * operator makes from the console.
 * Each is one Engine method on the host's shared Engine, named after the
 * method and validated by its contract input schema through
 * `parseEngineInput`. Reads are GETs. The cache keys live in
 * guidance-queries.ts and the refusals' handling in guidance-mutations.ts.
 *
 * The console starts and finishes no check, because it has no agent session,
 * and it declines a change rather than withdraw it, so those three methods
 * have no function here.
 *
 * Like nodes.ts, each is written out as a top-level declaration: Start's
 * compiler extracts each server function from one.
 */

/** A project's rules, in the list's order; the ones in force unless `state` asks for others. */
export const guidanceRules = createServerFn({ method: 'GET' })
  .validator((input: EngineInput<'guidanceRules'>) =>
    parseEngineInput(engineSchemas.guidanceRules.input, input),
  )
  .handler(async ({ data }) => (await engine()).guidanceRules(data));

/** A project's changes, oldest first; the open ones unless `lifecycle` asks for others. */
export const guidanceChanges = createServerFn({ method: 'GET' })
  .validator((input: EngineInput<'guidanceChanges'>) =>
    parseEngineInput(engineSchemas.guidanceChanges.input, input),
  )
  .handler(async ({ data }) => (await engine()).guidanceChanges(data));

/** One rule: its version in force or the one asked for, with its draft and its history on request. */
export const getGuidanceRule = createServerFn({ method: 'GET' })
  .validator((input: EngineInput<'getGuidanceRule'>) =>
    parseEngineInput(engineSchemas.getGuidanceRule.input, input),
  )
  .handler(async ({ data }) => (await engine()).getGuidanceRule(data));

/** One change with its drafts, checks, and follow-ups; `history` adds its log and what each check read. */
export const getGuidanceChange = createServerFn({ method: 'GET' })
  .validator((input: EngineInput<'getGuidanceChange'>) =>
    parseEngineInput(engineSchemas.getGuidanceChange.input, input),
  )
  .handler(async ({ data }) => (await engine()).getGuidanceChange(data));

/** The rules in force whose text matches; `history` searches only the text that is not. */
export const guidanceSearch = createServerFn({ method: 'GET' })
  .validator((input: EngineInput<'guidanceSearch'>) =>
    parseEngineInput(engineSchemas.guidanceSearch.input, input),
  )
  .handler(async ({ data }) => (await engine()).guidanceSearch(data));

/** Open a change with its first drafts. */
export const guidanceOpen = createServerFn({ method: 'POST' })
  .validator((input: EngineInput<'guidanceOpen'>) =>
    parseEngineInput(engineSchemas.guidanceOpen.input, input),
  )
  .handler(async ({ data }) => (await engine()).guidanceOpen(data));

/** Put a rule in a change, or save over the draft it holds there. */
export const guidanceDraft = createServerFn({ method: 'POST' })
  .validator((input: EngineInput<'guidanceDraft'>) =>
    parseEngineInput(engineSchemas.guidanceDraft.input, input),
  )
  .handler(async ({ data }) => (await engine()).guidanceDraft(data));

/** Take a rule out of a change. */
export const guidanceRemove = createServerFn({ method: 'POST' })
  .validator((input: EngineInput<'guidanceRemove'>) =>
    parseEngineInput(engineSchemas.guidanceRemove.input, input),
  )
  .handler(async ({ data }) => (await engine()).guidanceRemove(data));

/** Edit a rule's kind, tags, related rules, or sources, which need no change. */
export const guidanceEditRule = createServerFn({ method: 'POST' })
  .validator((input: EngineInput<'guidanceEditRule'>) =>
    parseEngineInput(engineSchemas.guidanceEditRule.input, input),
  )
  .handler(async ({ data }) => (await engine()).guidanceEditRule(data));

/** Edit a change's own title or reason. */
export const guidanceEditChange = createServerFn({ method: 'POST' })
  .validator((input: EngineInput<'guidanceEditChange'>) =>
    parseEngineInput(engineSchemas.guidanceEditChange.input, input),
  )
  .handler(async ({ data }) => (await engine()).guidanceEditChange(data));

/** Answer a gap a check found. */
export const guidanceAnswer = createServerFn({ method: 'POST' })
  .validator((input: EngineInput<'guidanceAnswer'>) =>
    parseEngineInput(engineSchemas.guidanceAnswer.input, input),
  )
  .handler(async ({ data }) => (await engine()).guidanceAnswer(data));

/** Link and unlink the work a change calls for. */
export const guidanceFollowUps = createServerFn({ method: 'POST' })
  .validator((input: EngineInput<'guidanceFollowUps'>) =>
    parseEngineInput(engineSchemas.guidanceFollowUps.input, input),
  )
  .handler(async ({ data }) => (await engine()).guidanceFollowUps(data));

/** Put every draft of a change in force, as the revision and checks named were read. */
export const guidanceApprove = createServerFn({ method: 'POST' })
  .validator((input: EngineInput<'guidanceApprove'>) =>
    parseEngineInput(engineSchemas.guidanceApprove.input, input),
  )
  .handler(async ({ data }) => (await engine()).guidanceApprove(data));

/** Send a change back for more work, with the reason. */
export const guidanceSendBack = createServerFn({ method: 'POST' })
  .validator((input: EngineInput<'guidanceSendBack'>) =>
    parseEngineInput(engineSchemas.guidanceSendBack.input, input),
  )
  .handler(async ({ data }) => (await engine()).guidanceSendBack(data));

/** Close a change without putting it in force, with the reason. */
export const guidanceDecline = createServerFn({ method: 'POST' })
  .validator((input: EngineInput<'guidanceDecline'>) =>
    parseEngineInput(engineSchemas.guidanceDecline.input, input),
  )
  .handler(async ({ data }) => (await engine()).guidanceDecline(data));

/** How a task stands against the rules: its latest check, and what changed since. */
export const taskGuidance = createServerFn({ method: 'GET' })
  .validator((input: EngineInput<'taskGuidance'>) =>
    parseEngineInput(engineSchemas.taskGuidance.input, input),
  )
  .handler(async ({ data }) => (await engine()).taskGuidance(data));

/** Record that a task fits the rules in force, with the reason. */
export const checkTask = createServerFn({ method: 'POST' })
  .validator((input: EngineInput<'checkTask'>) =>
    parseEngineInput(engineSchemas.checkTask.input, input),
  )
  .handler(async ({ data }) => (await engine()).checkTask(data));

/** Let a task depart from the rules named, with the reason. */
export const exceptTask = createServerFn({ method: 'POST' })
  .validator((input: EngineInput<'exceptTask'>) =>
    parseEngineInput(engineSchemas.exceptTask.input, input),
  )
  .handler(async ({ data }) => (await engine()).exceptTask(data));
