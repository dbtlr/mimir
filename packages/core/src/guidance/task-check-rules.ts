import { createHash } from 'node:crypto';

import type { TaskCheckRuleView, TaskExceptionView } from '@mimir/contract';

import { orderedByRule } from './links';
import type { TaskFacts } from './store';
import { rulesChangedSince, versionInForce } from './task-standing';
import type { LatestCheck } from './task-standing';

/* What a check read, the rules it names, and which of them the next check keeps. */

/**
 * A short name for everything a reader compared, which their check names: the title, the
 * description, the words of every rule in force, and each exception that stands, by its rule,
 * the check that granted it, and its reason. The guidance number alone does not say which
 * rules those are, nor a check's number which exception, because a restore or an import can
 * bring either back with others.
 */
export function textFingerprint(facts: TaskFacts): string {
  const { inForce, task } = facts;
  const exceptions = orderedByRule(standingExceptions(facts)).map(({ check, reason, rule }) => [
    rule,
    check,
    reason,
  ]);
  const rules = orderedByRule(inForce).map(({ applies_to, rule, title, version, why, wording }) => [
    rule,
    version,
    title,
    wording,
    applies_to,
    why,
  ]);
  return createHash('sha256')
    .update(JSON.stringify([task.title, task.description, rules, exceptions]))
    .digest('hex')
    .slice(0, 16);
}

/** What the latest check of a task says about where it stands, or undefined when it has none. */
export function latestOf({
  checks,
  task,
}: Pick<TaskFacts, 'checks' | 'task'>): LatestCheck | undefined {
  const [latest] = checks;
  return latest === undefined
    ? undefined
    : {
        edited: latest.title !== task.title || latest.description !== task.description,
        guidance_number: latest.guidance_number,
        named: new Set(latest.rules.map(({ rule }) => rule)),
      };
}

export type StandingDeparture = { granted_in: number; rule: string; version: number };

/** The departures of the latest check whose rule has not changed since, at the version in force. */
export function standingDepartures(facts: TaskFacts): StandingDeparture[] {
  const { checks, rules } = facts;
  const latest = latestOf(facts);
  if (latest === undefined) {
    return [];
  }
  const changed = new Set(rulesChangedSince(rules, latest).map(({ rule }) => rule.id));
  return (checks[0]?.rules ?? []).flatMap(({ granted_in, rule }) => {
    const settled = rules.find(({ id }) => id === rule);
    const version = settled === undefined ? undefined : versionInForce(settled)?.version;
    return granted_in === null || version === undefined || changed.has(rule)
      ? []
      : [{ granted_in, rule, version }];
  });
}

/** The departures that stand, each with the terms of the exception that granted it. */
export function standingExceptions(facts: TaskFacts): TaskExceptionView[] {
  const granting = new Map(facts.checks.map((check) => [check.number, check]));
  return standingDepartures(facts).flatMap(({ granted_in, rule, version }) => {
    const grant = granting.get(granted_in);
    return grant === undefined
      ? []
      : [
          {
            at: grant.at,
            caller: grant.caller,
            check: grant.number,
            reason: grant.reason ?? '',
            rule,
            version,
          },
        ];
  });
}

/** The rules a check asks to name: `relies_on` undefined keeps the ones the latest check has. */
export type AskedRules = {
  departs_from: readonly string[];
  relies_on: readonly string[] | undefined;
};

/**
 * The rows the next check names. A new departure is granted by this check. Every other
 * one that stands is carried with the check that granted it, unless the task now relies on
 * its rule. The rules relied on, asked for or kept, are named at their versions in force.
 */
export function rulesOfNextCheck(facts: TaskFacts, asked: AskedRules): TaskCheckRuleView[] {
  const [latest] = facts.checks;
  const number = (latest?.number ?? 0) + 1;
  const inForce = new Map(
    facts.rules.flatMap((rule) => {
      const version = versionInForce(rule)?.version;
      return version === undefined ? [] : [[rule.id, version] as const];
    }),
  );
  const departures = [
    ...asked.departs_from.map((rule) => ({ granted_in: number, rule })),
    ...standingDepartures(facts).filter(
      ({ rule }) => !asked.departs_from.includes(rule) && asked.relies_on?.includes(rule) !== true,
    ),
  ];
  const departed = new Set(departures.map(({ rule }) => rule));
  const relied =
    asked.relies_on ??
    (latest?.rules ?? []).flatMap(({ relation, rule }) =>
      relation === 'relies_on' && !departed.has(rule) ? [rule] : [],
    );
  const named = [
    ...relied.map((rule) => ({ granted_in: null, relation: 'relies_on' as const, rule })),
    ...departures.map(({ granted_in, rule }) => ({
      granted_in,
      relation: 'departs_from' as const,
      rule,
    })),
  ];
  // A rule retired since the latest check is in force no more, so it is not kept.
  return named.flatMap((row) => {
    const version = inForce.get(row.rule);
    return version === undefined ? [] : [{ ...row, version }];
  });
}
