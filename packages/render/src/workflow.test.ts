import { expect, test } from 'bun:test';

import { emptyWorkflowSettings, resolveWorkflow } from '@mimir/contract';
import type { WorkflowSettings, WorkflowView } from '@mimir/contract';

import { renderWorkflow } from './index';

const p = { isTTY: false, plain: true, zone: 'UTC' };

const view = (settings: WorkflowSettings, more: Partial<WorkflowView> = {}): WorkflowView => ({
  ...resolveWorkflow(settings),
  enabled: false,
  generation: 0,
  latest_revision: 0,
  project: 'AUR',
  revision: 0,
  saved_at: null,
  settings,
  version: 'v',
  ...more,
});

test('settings nobody saved read as off, with the defaults named as defaults', () => {
  const text = renderWorkflow(view(emptyWorkflowSettings()), p);
  expect(text.split('\n\n').slice(0, 4).join('\n\n')).toBe(
    `AUR workflow · off · revision 0 · defaults
Finish any underway step with its saved settings. New steps follow the ordinary project process.
Merge settings are proposals. Each agreement says who may merge, and how.

merge_owner: operator (default)
task_merge_method: squash (default)
group_merge_method: rebase (default)
reviewer_model: chosen by the agent (default)
judge_model: chosen by the agent (default)

Stage: plan

triage · Triage
starts_with: A seed
leaves_behind: A ruling with its reason
method: default (default)`,
  );
  expect(text).not.toContain('instructions:');
  expect(text).not.toContain('History');
});

test('a project’s own choices are marked, beside when each revision was saved', () => {
  const settings = emptyWorkflowSettings();
  settings.fields.judge_model = 'claude-opus-5-6';
  settings.steps.review = { instructions: 'Use a phone.\nThen a desktop.', skill: 'acme:review' };
  const history = [
    { revision: 2, saved_at: '2026-12-02T09:00:00.000Z' },
    { revision: 1, saved_at: '2026-12-01T09:00:00.000Z' },
  ];
  const saved_at = '2026-12-01T09:00:00.000Z';
  const text = renderWorkflow(
    view(settings, { history, latest_revision: 2, revision: 1, saved_at }),
    p,
  );
  expect(text).toStartWith('AUR workflow · off · revision 1 of 2 · saved 2026-12-01');
  expect(text).toContain('\njudge_model: claude-opus-5-6 (project)\n');
  expect(text).toContain('\nmethod: acme:review (project)\ninstructions: Use a phone.\n');
  expect(text).toMatch(/Then a desktop\. \(project\)/);
  expect(text).toMatch(
    /\n\nHistory\nrevision 2: saved 2026-12-02.*\nrevision 1: saved 2026-12-01.*$/,
  );
});
