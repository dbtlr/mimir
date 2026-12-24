import type {
  ExportedGuidanceChange,
  ExportedGuidanceRule,
  ExportedTaskCheck,
  StoreExport,
} from '../export';
import { isCanonicalInstant } from '../time';
import { versionAt } from './task-standing';
import type { SettledRule } from './task-standing';

/** One broken rule, worded to follow the check it is about, which `id` names as `TASK check N`. */
export type TaskCheckFault = { id: string; message: string; task: string };

/** The task checks, with the fields of the records they reference. */
export type TaskCheckRecords = Pick<
  StoreExport,
  'guidance_changes' | 'guidance_rules' | 'task_checks'
> & {
  nodes: readonly { id: string; project_id: string; type: string }[];
  projects: readonly { guidance_number: number; key: string }[];
};

type Fail = (message: string) => void;
type RuleRecord = SettledRule & { project_key: string };

/** A document's rules as a standing reads them. Which texts still hold does not matter here. */
function settledRules(
  rules: readonly ExportedGuidanceRule[],
  changes: readonly ExportedGuidanceChange[],
): Map<string, RuleRecord> {
  const numbers = new Map(changes.map(({ guidance_number, id }) => [id, guidance_number]));
  const retiredIn = new Map(
    changes
      .filter(({ lifecycle }) => lifecycle === 'approved')
      .flatMap(({ drafts, guidance_number }) =>
        drafts
          .filter(({ action, state }) => action === 'retire' && state === 'closed')
          .map(({ rule }) => [rule, guidance_number] as const),
      ),
  );
  return new Map(
    rules.map(({ id, kind, project_key, retired_at, versions }) => [
      id,
      {
        id,
        kind,
        project_key,
        retired: retired_at === null ? null : { in: retiredIn.get(id) ?? null },
        versions: versions
          .map(({ change_id, replaces, version }) => ({
            reads_as_current: true,
            replaces,
            settled_in: numbers.get(change_id) ?? 0,
            version,
          }))
          .toSorted((a, b) => a.version - b.version),
      },
    ]),
  );
}

/** A blank title is no fault: it copies the task's, which a promoted seed can leave blank. */
function checkText(check: ExportedTaskCheck, fail: Fail): void {
  for (const field of ['reason', 'session'] as const) {
    if (check[field]?.trim() === '') {
      fail(`${field} is blank`);
    }
  }
  if (!isCanonicalInstant(check.at)) {
    fail('at is not a canonical UTC instant');
  }
}

/** Whether the check's outcome agrees with its reason and with the departures it grants. */
function checkOutcome({ number, outcome, reason, rules }: ExportedTaskCheck, fail: Fail): void {
  const grants = rules.some(
    ({ granted_in, relation }) => relation === 'departs_from' && granted_in === number,
  );
  if (outcome === 'exception' && reason === null) {
    fail('is an exception with no reason');
  }
  if ((outcome === 'exception') !== grants) {
    fail(
      outcome === 'fits'
        ? 'fits, but grants a departure'
        : 'is an exception that grants no departure',
    );
  }
}

/** Why `granted_in` names no exception that granted a departure from `rule`, or null when it does. */
function grantFault(
  granted_in: number | null,
  rule: string,
  number: number,
  beside: ReadonlyMap<number, ExportedTaskCheck>,
): string | null {
  if (granted_in === null) {
    return 'has no granted_in';
  }
  const named = `was granted in check ${String(granted_in)}, which`;
  if (granted_in > number) {
    return `${named} is later`;
  }
  const grant = beside.get(granted_in);
  if (grant?.outcome !== 'exception') {
    return `${named} is no exception of the task`;
  }
  const granted = grant.rules.some(
    (other) => other.rule === rule && other.granted_in === granted_in,
  );
  return granted ? null : `${named} did not grant it`;
}

function checkRules(
  check: ExportedTaskCheck,
  project: string,
  rules: ReadonlyMap<string, RuleRecord>,
  beside: ReadonlyMap<number, ExportedTaskCheck>,
  fail: Fail,
): void {
  const named = new Set(check.rules.map(({ rule }) => rule));
  if (named.size !== check.rules.length) {
    fail('names a rule twice');
  }
  for (const { granted_in, relation, rule: id, version } of check.rules) {
    const failRule: Fail = (message) => {
      fail(`${id} ${message}`);
    };
    const rule = rules.get(id);
    if (rule === undefined) {
      failRule('is missing');
      continue;
    }
    if (rule.project_key !== project) {
      failRule('is in another project');
      continue;
    }
    if (!rule.versions.some((settled) => settled.version === version)) {
      failRule(`has no v${String(version)}`);
    } else if (
      versionAt(rule, { guidance_number: check.guidance_number, named })?.version !== version
    ) {
      failRule(
        `v${String(version)} was not in force at guidance number ${String(check.guidance_number)}`,
      );
    }
    if (relation === 'relies_on') {
      if (granted_in !== null) {
        failRule('is relied on, but has a granted_in');
      }
      continue;
    }
    const fault = grantFault(granted_in, id, check.number, beside);
    if (fault !== null) {
      failRule(fault);
    }
  }
}

/** Why a check cannot be of the node it names, which is missing or a container. */
const taskFault = (node: { type: string } | undefined): string =>
  node === undefined
    ? 'names a missing task'
    : `names ${node.type === 'initiative' ? 'an' : 'a'} ${node.type}, not a task`;

/**
 * Every way stored or imported task checks break their contract (docs/schema/transfer.md,
 * version 24): import refuses what this finds, and doctor reports it.
 */
export function taskCheckFaults(records: TaskCheckRecords): TaskCheckFault[] {
  const faults: TaskCheckFault[] = [];
  const nodes = new Map(records.nodes.map((node) => [node.id, node]));
  const numbers = new Map(records.projects.map((row) => [row.key, row.guidance_number]));
  const rules = settledRules(records.guidance_rules, records.guidance_changes);
  for (const [task, checks] of Map.groupBy(records.task_checks, (check) => check.task)) {
    const beside = new Map(checks.map((check) => [check.number, check]));
    // Numbers that count up from 1 without a gap or a repeat are exactly 1 to their count.
    if (beside.size !== checks.length || Math.max(...beside.keys()) !== checks.length) {
      faults.push({ id: task, message: 'checks do not count up from 1 without a gap', task });
    }
    const node = nodes.get(task);
    for (const check of checks) {
      const fail: Fail = (message) => {
        faults.push({ id: `${task} check ${String(check.number)}`, message, task });
      };
      if (node?.type !== 'task') {
        fail(taskFault(node));
        continue;
      }
      checkText(check, fail);
      checkOutcome(check, fail);
      const latest = numbers.get(node.project_id) ?? 0;
      if (check.guidance_number < 1 || check.guidance_number > latest) {
        fail(
          `names guidance number ${String(check.guidance_number)}, but its project's is ${String(latest)}`,
        );
      }
      checkRules(check, node.project_id, rules, beside, fail);
    }
  }
  return faults;
}
