import { expect, test } from 'bun:test';

import type { WorkflowProgressRecord, WorkflowProgressView } from '@mimir/contract';

import { renderProgress } from './index';

const step: WorkflowProgressRecord = {
  at: '2026-12-01T09:00:00.000Z',
  attempt: 'panel-1',
  caller: 'device:desktop',
  id: 'AUR-d1',
  instructions: 'Check imports.\nInclude CSV.',
  model: null,
  next: 'Collect findings.',
  number: 1,
  project: 'AUR',
  provider: null,
  reason: null,
  request_digest: 'digest',
  request_id: 'review-1',
  result: null,
  role: null,
  settings_revision: 2,
  skill: 'acme:review',
  state: 'started',
  step: 'review',
  work_revision: '9edec13',
};
const p = { isTTY: false, plain: true, zone: 'UTC' };

test('a handoff keeps the step method, findings and separate Judge selection when switched off', () => {
  const view: WorkflowProgressView = {
    enabled: false,
    id: step.id,
    judge: {
      ...step,
      attempt: 'judge-1',
      caller: 'grant:remote',
      model: 'judge-v2',
      next: 'Recover the ruling before retrying.',
      number: 5,
      provider: 'cloud',
      reason: 'Runner disconnected.',
      request_id: 'judge-lost',
      role: 'judge',
      settings_revision: 3,
      state: 'uncertain',
    },
    latest_revision: 4,
    project: step.project,
    recorded: 1,
    reviewer: {
      ...step,
      attempt: 'reviewer-1',
      model: 'reviewer-v1',
      next: 'Send findings to the Judge.',
      number: 3,
      provider: 'local',
      request_id: 'findings-1',
      result: 'AUR-a12',
      role: 'reviewer',
      state: 'completed',
    },
    step,
    version: 'v-current',
  };
  const text = renderProgress(view, p);
  expect(text).toStartWith('AUR-d1 progress · workflow off · latest revision 4');
  expect(text).toContain('version: v-current');
  expect(text).toContain('recorded: 1');
  expect(text).toContain('finish the current step');
  expect(text).toContain('mimir workflow -p AUR --revision 2');
  expect(text).toContain('review · started · settings revision 2');
  expect(text).toContain('method: acme:review');
  expect(text).toContain('instructions: Check imports.\n              Include CSV.');
  expect(text).toContain('work_revision: 9edec13');
  expect(text).toContain('reviewer · completed · settings revision 2');
  expect(text).toContain('result: AUR-a12');
  expect(text).toContain('judge · uncertain · settings revision 3');
  expect(text).toContain('grant:remote');
  expect(text).toContain('attempt: judge-1');
  expect(text).toContain('model: judge-v2');
  expect(text).toContain('provider: cloud');
  expect(text).toContain('request_id: judge-lost');
  expect(text).toContain('reason: Runner disconnected.');
  expect(text).toContain('next: Recover the ruling before retrying.');
  expect(text).toContain('mimir progress AUR-d1 --history');
});

test('history includes earlier attempts and identifies the current one', () => {
  const stopped = {
    ...step,
    number: 2,
    reason: 'Runner stopped.',
    request_id: 'review-2',
    state: 'interrupted',
  } as const;
  const retry = { ...step, attempt: 'panel-2', number: 3, request_id: 'review-3' };
  const text = renderProgress(
    {
      enabled: true,
      history: [step, stopped, retry],
      id: step.id,
      judge: null,
      latest_revision: 3,
      project: step.project,
      reviewer: null,
      step: retry,
      version: 'v3',
    },
    p,
  );
  expect(text).toContain('current entries: 3');
  expect(text).toMatch(/entry 1 .*started.*entry 2 .*interrupted.*entry 3 .*started/s);
  expect(text).toContain('reason: Runner stopped.');
  expect(text).toContain('attempt: panel-2');
  expect(text).not.toContain('--history');
});

test('an empty record points to current settings and permission separately', () => {
  const view = {
    enabled: true,
    id: step.id,
    judge: null,
    latest_revision: 3,
    project: step.project,
    reviewer: null,
    step: null,
    version: 'v0',
  };
  const text = renderProgress(view, { ...p, commands: false });
  expect(text).toContain('no progress recorded');
  expect(text).toContain('get AUR with view workflow');
  expect(text).toContain('get AUR-d1 with view agreement');
  const off = renderProgress({ ...view, enabled: false }, p);
  expect(off).toContain('ordinary project process');
  expect(off).not.toContain('finish the current step');
});
