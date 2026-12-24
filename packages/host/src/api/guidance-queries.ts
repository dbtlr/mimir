import type { EngineInput, EngineOutput } from '@mimir/contract';
import { queryOptions } from '@tanstack/react-query';

import {
  getGuidanceChange,
  getGuidanceRule,
  guidanceChanges,
  guidanceRules,
  guidanceSearch,
  taskGuidance,
} from './fns/guidance';

/*
 * Guidance's reads. Every key but the search's sits under `guidance`, so one
 * invalidation after a write refreshes them all. The poll every read shares
 * (query-client.ts) is what turns Being checked into Your call: a check
 * finishes on an agent's machine, never through this console.
 */

/**
 * The persisted shape version of this module's reads. Bump it in the same
 * change that alters a persisted read's key or data shape here; it is part of
 * the persister's buster (lib/persist.ts).
 */
export const GUIDANCE_CACHE_VERSION = 2;

export type EngineRules = EngineOutput<'guidanceRules'>;
export type EngineRuleRow = EngineRules['rules'][number];
export type EngineRule = EngineOutput<'getGuidanceRule'>;
export type EngineRuleVersion = NonNullable<EngineRule['version']>;
export type EngineChangeRow = EngineOutput<'guidanceChanges'>[number];
export type EngineChange = EngineOutput<'getGuidanceChange'>;
export type EngineDraft = EngineChange['drafts'][number];
export type EngineCheck = EngineChange['checks'][number];
export type EngineFinding = EngineCheck['findings'][number];

type RuleState = NonNullable<EngineInput<'guidanceRules'>['state']>;
type ChangeLifecycle = NonNullable<EngineInput<'guidanceChanges'>['lifecycle']>;

/**
 * A project's rules, without their wording. The ones in force are also what
 * the sidebar and the project's tabs count. `all` adds the proposed and the
 * retired ones, which the list folds away and a change's card names.
 */
export const guidanceRulesQuery = (project: string, state: RuleState = 'in_force') =>
  queryOptions({
    queryFn: () => guidanceRules({ data: { project, state } }),
    queryKey: ['guidance', 'rules', project, state],
  });

/** The rules in force that took over from this one, which a retired rule's page names. */
export const guidanceReplacementsQuery = (project: string, rule: string) =>
  queryOptions({
    queryFn: () => guidanceRules({ data: { project, replaces: rule } }),
    queryKey: ['guidance', 'rules', project, 'replaces', rule],
  });

/** A project's changes, oldest first: the open ones unless `lifecycle` asks for others. */
export const guidanceChangesQuery = (project: string, lifecycle: ChangeLifecycle = 'open') =>
  queryOptions({
    queryFn: () => guidanceChanges({ data: { lifecycle, project } }),
    queryKey: ['guidance', 'changes', project, lifecycle],
  });

/** One rule as it stands, with the draft an open change holds. */
export const guidanceRuleQuery = (id: string) =>
  queryOptions({
    queryFn: () => getGuidanceRule({ data: { draft: true, id } }),
    queryKey: ['guidance', 'rule', id],
  });

/** One rule with every version, the rules it took over from, and its log: the History tab's read. */
export const guidanceRuleHistoryQuery = (id: string) =>
  queryOptions({
    queryFn: () => getGuidanceRule({ data: { history: true, id } }),
    queryKey: ['guidance', 'rule', id, 'history'],
  });

/**
 * One settled version of a rule: the wording a draft started from, which a
 * closed change is still read against. A version never changes, so it is not
 * polled.
 */
export const guidanceVersionQuery = (id: string, version: number) =>
  queryOptions({
    queryFn: () => getGuidanceRule({ data: { id, version } }),
    queryKey: ['guidance', 'rule', id, 'version', version],
    refetchInterval: false,
  });

/** One change with its drafts, checks, and follow-ups. */
export const guidanceChangeQuery = (id: string) =>
  queryOptions({
    queryFn: () => getGuidanceChange({ data: { id } }),
    queryKey: ['guidance', 'change', id],
  });

/**
 * One change with its log and what each check read, which the marks for words
 * edited after the check compare with.
 */
export const guidanceChangeHistoryQuery = (id: string) =>
  queryOptions({
    queryFn: () => getGuidanceChange({ data: { history: true, id } }),
    queryKey: ['guidance', 'change', id, 'history'],
  });

/** How a task stands against the rules: its latest check, and the exact words that changed since. */
export const taskGuidanceQuery = (id: string) =>
  queryOptions({
    queryFn: () => taskGuidance({ data: { id } }),
    queryKey: ['guidance', 'task', id],
  });

/** The most rules one search shows, which is the most the Engine answers. */
export const GUIDANCE_SEARCH_LIMIT = 100;

/**
 * The rules in force that match `query`. A passing question, as every search
 * is: never polled or persisted.
 */
export const guidanceSearchQuery = (project: string, query: string) =>
  queryOptions({
    gcTime: 60_000,
    queryFn: () => guidanceSearch({ data: { limit: GUIDANCE_SEARCH_LIMIT, project, query } }),
    queryKey: ['search', 'guidance', project, query],
    refetchInterval: false,
  });
