import type { WorkflowProgressRecord, WorkflowProgressView } from '@mimir/contract';
import { formatInstant } from '@mimir/helpers';

import { clauses, fieldLines } from './guidance';
import { bold } from './presentation';
import type { Presentation } from './presentation';

function entryText(entry: WorkflowProgressRecord, p: Presentation): string {
  const { number, role, settings_revision, state, step } = entry;
  return [
    bold(
      clauses(
        `entry ${String(number)}`,
        step,
        role ?? undefined,
        state,
        `settings revision ${String(settings_revision)}`,
      ),
      p.plain,
    ),
    ...fieldLines([
      ['recorded', `${formatInstant(entry.at, p.zone)} by ${entry.caller}`],
      ['request_id', entry.request_id],
      ['work_revision', entry.work_revision],
      ['method', role === null ? (entry.skill ?? 'default') : null],
      ['instructions', role === null ? entry.instructions : null],
      ['attempt', entry.attempt],
      ['model', entry.model],
      ['provider', entry.provider],
      ['reason', entry.reason],
      ['result', entry.result],
      ['next', entry.next],
    ]),
  ].join('\n');
}

function settingsAdvice({ enabled, project, step }: WorkflowProgressView, p: Presentation) {
  const read =
    p.commands === false ? `get ${project} with view workflow` : `mimir workflow -p ${project}`;
  if (enabled) {
    return [`settings for a new step or role: ${read}`];
  }
  if (!step || step.state === 'waiting' || step.state === 'completed') {
    return ['use the ordinary project process'];
  }
  const revision = String(step.settings_revision);
  return [
    'finish the current step under its recorded settings, then use the ordinary project process',
    `step settings: ${read} ${p.commands === false ? 'and revision' : '--revision'} ${revision}`,
  ];
}

export function renderProgress(view: WorkflowProgressView, p: Presentation): string {
  const { enabled, history, id, judge, latest_revision, recorded, reviewer, step, version } = view;
  const current = [step, reviewer, judge].filter((entry) => entry !== null);
  const agreement =
    p.commands === false ? `get ${id} with view agreement` : `mimir agreement ${id}`;
  const historyHint =
    p.commands === false
      ? `get ${id} with view progress and history true`
      : `mimir progress ${id} --history`;
  return [
    [
      bold(
        clauses(
          `${id} progress`,
          enabled ? 'workflow on' : 'workflow off',
          `latest revision ${String(latest_revision)}`,
        ),
        p.plain,
      ),
      ...fieldLines([
        ['version', version],
        ['recorded', recorded === undefined ? undefined : String(recorded)],
        ['current entries', history && current.map(({ number }) => String(number))],
        ['permission to start or merge', agreement],
      ]),
      ...settingsAdvice(view, p),
    ].join('\n'),
    ...(current.length === 0 ? ['no progress recorded'] : []),
    ...(history ?? current).map((entry) => entryText(entry, p)),
    ...(step && !history ? [`history: ${historyHint}`] : []),
  ].join('\n\n');
}
