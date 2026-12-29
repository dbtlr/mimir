import { expect, test } from 'bun:test';

import {
  emptyWorkflowSettings,
  resolveWorkflow,
  storedWorkflowSettings,
  workflowChangeName,
  workflowChanges,
  workflowSettingsSchema,
} from '@mimir/contract';
import type { WorkflowSettings } from '@mimir/contract';

/* The pure rules of a workflow draft, which the console's preview shares with the Engine. */

function drafted(edit: (settings: WorkflowSettings) => void): WorkflowSettings {
  const settings = emptyWorkflowSettings();
  edit(settings);
  return settings;
}

test('a project that sets nothing gets every default, over the nine steps in order', () => {
  const { fields, steps } = resolveWorkflow(emptyWorkflowSettings());
  expect(fields).toEqual({
    group_merge_method: { source: 'default', value: 'rebase' },
    judge_model: { source: 'default', value: null },
    merge_owner: { source: 'default', value: 'operator' },
    reviewer_model: { source: 'default', value: null },
    task_merge_method: { source: 'default', value: 'squash' },
  });
  expect(steps.map(({ stage, step }) => `${stage} ${step}`)).toEqual([
    'plan triage',
    'plan shape',
    'plan work_together',
    'plan groom',
    'build pick_up',
    'build implement',
    'build review',
    'build deliver',
    'close close',
  ]);
  for (const { instructions, skill } of steps) {
    expect([instructions, skill]).toEqual([
      { source: 'default', value: null },
      { source: 'default', value: null },
    ]);
  }
});

test('a choice that equals its default is still the project’s own', () => {
  const settings = drafted(({ fields }) => {
    fields.merge_owner = 'operator';
  });
  expect(resolveWorkflow(settings).fields.merge_owner).toEqual({
    source: 'project',
    value: 'operator',
  });
});

test('extra instructions stay when a step’s method is replaced, and when it is put back', () => {
  const settings = drafted(({ steps }) => {
    steps.review.instructions = 'Check the console on a phone.';
  });
  const review = () => resolveWorkflow(settings).steps.find(({ step }) => step === 'review');
  const instructions = { source: 'project', value: 'Check the console on a phone.' } as const;
  settings.steps.review.skill = 'acme:review';
  expect(review()).toMatchObject({
    instructions,
    skill: { source: 'project', value: 'acme:review' },
  });
  settings.steps.review.skill = null;
  expect(review()).toMatchObject({ instructions, skill: { source: 'default', value: null } });
});

test('blank instructions are none, so a draft that only adds spaces changes nothing', () => {
  const blank = drafted(({ steps }) => {
    steps.close.instructions = ' \n ';
  });
  expect(storedWorkflowSettings(blank)).toEqual(emptyWorkflowSettings());
  expect(workflowChanges(emptyWorkflowSettings(), blank)).toEqual([]);
  expect(resolveWorkflow(blank).steps.at(-1)?.instructions.source).toBe('default');
});

test('what differs between two drafts is each choice by name, with both values', () => {
  const from = drafted(({ fields }) => {
    fields.judge_model = 'claude-opus-5-6';
  });
  const to = drafted(({ fields, steps }) => {
    fields.merge_owner = 'agent';
    steps.review.skill = 'acme:review';
  });
  const changes = workflowChanges(from, to);
  expect(changes.map(workflowChangeName)).toEqual(['review.skill', 'merge_owner', 'judge_model']);
  expect(changes.at(-1)).toEqual({
    after: null,
    before: 'claude-opus-5-6',
    field: 'judge_model',
  });
});

test.each(['claude-opus-5-6', 'us.anthropic.claude-v2:0', 'openai/gpt-5.1', 'claude-opus-5-6[1m]'])(
  'the model ID %s is kept exactly',
  (id) => {
    const settings = drafted(({ fields }) => {
      fields.reviewer_model = id;
    });
    expect(workflowSettingsSchema().parse(settings).fields.reviewer_model).toBe(id);
  },
);

test.each([
  ['a blank model ID', { fields: { judge_model: '' } }],
  ['a model ID with a space around it', { fields: { judge_model: 'claude-opus-5-6 ' } }],
  ['a skill name with a space', { steps: { review: { instructions: null, skill: 'my review' } } }],
  ['a merge method no forge has', { fields: { task_merge_method: 'octopus' } }],
  ['a tenth step', { steps: { retro: { instructions: null, skill: null } } }],
])('%s is refused', (_what, wrong: { fields?: object; steps?: object }) => {
  const { fields, steps } = emptyWorkflowSettings();
  const input = { fields: { ...fields, ...wrong.fields }, steps: { ...steps, ...wrong.steps } };
  expect(workflowSettingsSchema().safeParse(input).success).toBe(false);
});

test('a draft that leaves a choice out is refused, so an older client cannot clear it', () => {
  const { fields, steps } = emptyWorkflowSettings();
  const { close: _close, ...eight } = steps;
  expect(workflowSettingsSchema().safeParse({ fields, steps: eight }).success).toBe(false);
});
