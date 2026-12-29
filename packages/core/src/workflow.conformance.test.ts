import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { emptyWorkflowSettings } from '@mimir/contract';
import type { Caller, WorkflowSettings } from '@mimir/contract';

import { LocalEngine } from './engine';
import { errorOf, sqliteInstance, withoutStamp } from './testing/conformance';
import type { Instance } from './testing/conformance';
import { saveWorkflowAsRead, workflowDraft } from './testing/workflow';
import { documentSource } from './transfer-source';

/*
 * The workflow settings of a project through the Engine. These rules are JavaScript's; what
 * a database decides is in workflow-sql.conformance.test.ts, and the draft's own rules are in
 * workflow/settings.test.ts.
 */

let board: Instance;
let operator: LocalEngine;

beforeEach(async () => {
  board = await sqliteInstance();
  operator = new LocalEngine(board.store.withCaller('console'));
  await operator.create({ key: 'WRK', name: 'Work', type: 'project' });
  await operator.create({ key: 'OTH', name: 'Other', type: 'project' });
});
afterEach(() => board.close());

/** Save over a revision as the board holds it now, whether or not it is the newest. */
async function save(revision: number, settings: WorkflowSettings, project = 'WRK') {
  const { generation, version } = await operator.workflow({ project, revision });
  return operator.console.saveWorkflow({ generation, project, revision, settings, version });
}

/** Everything stored, which a refused write must leave as it was. */
const stored = async () => withoutStamp(await board.store.export());

test('a project starts off, at revision 0, with the defaults', async () => {
  expect(await operator.workflow({ history: true, project: 'WRK' })).toMatchObject({
    enabled: false,
    fields: { merge_owner: { source: 'default', value: 'operator' } },
    history: [],
    latest_revision: 0,
    project: 'WRK',
    revision: 0,
    saved_at: null,
    settings: emptyWorkflowSettings(),
  });
});

test('a save keeps the whole draft as one revision, reads back the same, and leaves the workflow off', async () => {
  const draft = workflowDraft();
  const answer = await save(0, draft);
  expect(answer).toMatchObject({
    enabled: false,
    fields: {
      group_merge_method: { source: 'project', value: 'merge' },
      judge_model: { source: 'project', value: 'claude-opus-5-6' },
      merge_owner: { source: 'project', value: 'agent' },
      reviewer_model: { source: 'default', value: null },
      task_merge_method: { source: 'default', value: 'squash' },
    },
    latest_revision: 1,
    revision: 1,
    settings: draft,
  });
  expect(answer.saved_at).toBeInstanceOf(Date);
  expect(await operator.workflow({ project: 'WRK' })).toEqual(answer);
  expect((await operator.workflow({ project: 'OTH' })).revision).toBe(0);
});

test('an earlier revision stays readable, and its settings can be saved again as a new one', async () => {
  const first = await save(0, workflowDraft());
  const cleared = await save(1, emptyWorkflowSettings());
  expect(cleared.fields.merge_owner).toEqual({ source: 'default', value: 'operator' });
  const earlier = await operator.workflow({ project: 'WRK', revision: 1 });
  expect(earlier).toEqual({ ...first, latest_revision: 2 });
  const recovered = await save(2, earlier.settings);
  expect(recovered).toMatchObject({ revision: 3, settings: first.settings });
  const { history } = await operator.workflow({ history: true, project: 'WRK' });
  expect(history?.map(({ revision }) => revision)).toEqual([3, 2, 1]);
  expect((await operator.workflow({ project: 'WRK', revision: 0 })).settings).toEqual(
    emptyWorkflowSettings(),
  );
});

test('a save over a revision that is no longer the newest names what changed, and writes nothing', async () => {
  await save(0, workflowDraft());
  const before = await stored();
  const refused = await errorOf(save(0, emptyWorkflowSettings()));
  expect(refused).toMatchObject({
    code: 'conflict',
    message:
      "WRK's workflow settings are at revision 1, not 0: review.skill, review.instructions, merge_owner, group_merge_method, judge_model changed",
  });
  expect(refused.hint).toContain('nothing was saved');
  // A number this board has not reached, as after a restore.
  const ahead = {
    generation: 0,
    project: 'WRK',
    revision: 4,
    settings: emptyWorkflowSettings(),
    version: 'x',
  };
  expect((await errorOf(operator.console.saveWorkflow(ahead))).message).toBe(
    "WRK's workflow settings are at revision 1, not 4",
  );
  expect(await stored()).toEqual(before);
});

test('of two saves over one revision, one is saved and the other is told what changed', async () => {
  const drafts = (['agent', 'operator'] as const).map((merge_owner) => {
    const settings = emptyWorkflowSettings();
    settings.fields.merge_owner = merge_owner;
    return save(0, settings);
  });
  const results = await Promise.allSettled(drafts);
  expect(results.map(({ status }) => status).toSorted()).toEqual(['fulfilled', 'rejected']);
  expect(results.find((result) => result.status === 'rejected')?.reason).toMatchObject({
    code: 'conflict',
    message: "WRK's workflow settings are at revision 1, not 0: merge_owner changed",
  });
  expect((await operator.workflow({ project: 'WRK' })).latest_revision).toBe(1);
});

test('a draft opened before a restore is refused when the same number holds other settings', async () => {
  const backup = await board.store.export();
  await save(0, workflowDraft());
  const opened = await operator.workflow({ project: 'WRK' });
  const draft = workflowDraft();
  draft.fields.reviewer_model = 'claude-opus-5-6';
  const saveOver = (engine: LocalEngine) =>
    engine.console.saveWorkflow({
      generation: opened.generation,
      project: 'WRK',
      revision: opened.revision,
      settings: draft,
      version: opened.version,
    });

  const target = await sqliteInstance();
  try {
    await target.store.import(documentSource(backup), { dryRun: false, mode: 'fresh' });
    const restored = new LocalEngine(target.store.withCaller('console'));
    const other = emptyWorkflowSettings();
    other.fields.merge_owner = 'operator';
    const beside = await saveWorkflowAsRead(restored, 'WRK', other);
    expect([beside.revision, beside.version === opened.version]).toEqual([opened.revision, false]);
    expect(await errorOf(saveOver(restored))).toMatchObject({
      code: 'conflict',
      hint: expect.stringContaining('nothing was saved'),
      message: "WRK's workflow settings at revision 1 are not the ones this draft was opened from",
    });
    expect(await restored.workflow({ project: 'WRK' })).toEqual(beside);
    // One save later the number differs too, and what changed since the draft is not known.
    await saveWorkflowAsRead(restored, 'WRK', emptyWorkflowSettings());
    expect((await errorOf(saveOver(restored))).message).toBe(
      "WRK's workflow settings are at revision 2, not 1",
    );
  } finally {
    await target.close();
  }
  expect((await saveOver(operator)).revision).toBe(2);
});

test('a board restored with the settings a draft was opened from still takes it', async () => {
  const opened = await save(0, workflowDraft());
  const target = await sqliteInstance();
  try {
    const backup = documentSource(await board.store.export());
    await target.store.import(backup, { dryRun: false, mode: 'fresh' });
    const restored = new LocalEngine(target.store.withCaller('console'));
    expect((await restored.workflow({ project: 'WRK' })).version).toBe(opened.version);
  } finally {
    await target.close();
  }
});

test('a draft that changes nothing adds no revision', async () => {
  expect((await save(0, emptyWorkflowSettings())).revision).toBe(0);
  const first = await save(0, workflowDraft());
  const spaced = workflowDraft();
  spaced.steps.review.instructions = `  ${spaced.steps.review.instructions ?? ''}\n`;
  expect(await save(1, spaced)).toEqual(first);
});

test('an invalid draft writes nothing, whatever else it holds', async () => {
  const draft = workflowDraft();
  draft.fields.judge_model = 'two words';
  const before = await stored();
  expect(await errorOf(save(0, draft))).toMatchObject({
    code: 'validation',
    message: expect.stringContaining('fields.judge_model'),
  });
  draft.fields.judge_model = null;
  draft.steps.close.instructions = 'a\u0000b';
  expect((await errorOf(save(0, draft))).code).toBe('validation');
  expect(await stored()).toEqual(before);
});

test('switching defaults preserves a draft and stale presses stop in both directions', async () => {
  const project = 'WRK';
  const off = await operator.workflow({ project });
  const choice = {
    generation: off.generation,
    project,
    revision: off.revision,
    version: off.version,
  };
  const on = await operator.console.setWorkflowEnabled({ ...choice, enabled: true });
  expect(on).toMatchObject({ enabled: true, generation: 1, revision: 0 });
  const saved = await operator.console.saveWorkflow({
    generation: on.generation,
    project,
    revision: 0,
    settings: workflowDraft(),
    version: off.version,
  });
  expect(saved).toMatchObject({ enabled: true, generation: 1, revision: 1 });
  const earlier = { ...choice, enabled: false, generation: on.generation };
  expect((await errorOf(operator.console.setWorkflowEnabled(earlier))).code).toBe('conflict');
  const again = await operator.console.setWorkflowEnabled({
    ...earlier,
    revision: 1,
    version: saved.version,
  });
  expect(again).toEqual({ ...saved, enabled: false, generation: 2 });
  expect(
    (await errorOf(operator.console.setWorkflowEnabled({ ...choice, enabled: true }))).code,
  ).toBe('conflict');
  const restored = await operator.console.setWorkflowEnabled({
    enabled: true,
    generation: 2,
    project,
    revision: 1,
    version: saved.version,
  });
  expect(restored.generation).toBe(3);
  expect(
    (
      await errorOf(
        operator.console.setWorkflowEnabled({ ...earlier, revision: 1, version: saved.version }),
      )
    ).code,
  ).toBe('conflict');
  expect(await operator.workflow({ project })).toEqual(restored);
});

describe('who may save', () => {
  test.each<Caller | null>(['device:laptop', 'grant:remote', 'agent-run', null])(
    '%s may read the settings and not change them',
    async (caller) => {
      await save(0, workflowDraft());
      const before = await stored();
      const store = caller === null ? board.store : board.store.withCaller(caller);
      const engine = new LocalEngine(store);
      const opened = await engine.workflow({ project: 'WRK' });
      expect(
        (
          await errorOf(
            engine.console.setWorkflowEnabled({
              enabled: true,
              generation: opened.generation,
              project: 'WRK',
              revision: opened.revision,
              version: opened.version,
            }),
          )
        ).code,
      ).toBe('validation');
      expect((await engine.workflow({ project: 'WRK' })).enabled).toBe(false);
      const refused = await errorOf(
        engine.console.saveWorkflow({
          generation: opened.generation,
          project: 'WRK',
          revision: 1,
          settings: emptyWorkflowSettings(),
          version: (await engine.workflow({ project: 'WRK' })).version,
        }),
      );
      expect(refused).toMatchObject({
        code: 'validation',
        message: 'workflow settings are changed only in the console',
      });
      expect(await stored()).toEqual(before);
      expect((await engine.workflow({ project: 'WRK' })).revision).toBe(1);
    },
  );

  test('an ordinary project edit takes no workflow field', async () => {
    for (const field of ['workflow', 'settings', 'merge_owner']) {
      const edit = { [field]: 'agent', id: 'WRK' };
      expect((await errorOf(operator.updateProject(edit))).code).toBe('validation');
    }
  });
});

test('an unknown or archived project reads and saves as one that does not exist or is archived', async () => {
  await operator.archive({ id: 'OTH' });
  for (const project of ['NONE', 'OTH']) {
    expect((await errorOf(operator.workflow({ project }))).code).toBe('not_found');
  }
  const draft = workflowDraft();
  const saveTo = (project: string) =>
    errorOf(
      operator.console.saveWorkflow({
        generation: 0,
        project,
        revision: 0,
        settings: draft,
        version: 'x',
      }),
    );
  expect((await saveTo('NONE')).code).toBe('not_found');
  expect((await saveTo('WRK-1')).code).toBe('not_found');
  expect(await saveTo('OTH')).toMatchObject({
    code: 'conflict',
    message: expect.stringContaining('archived'),
  });
  expect(await errorOf(operator.workflow({ project: 'WRK', revision: 7 }))).toMatchObject({
    code: 'not_found',
    message: 'WRK has no revision 7 of its workflow settings',
  });
});

test('a preview save must still have the switch state reviewed, even after a switch back', async () => {
  const project = 'WRK';
  const first = await operator.workflow({ project });
  const { version, revision, generation } = first;
  const draft = { generation, project, revision, settings: workflowDraft(), version };
  const on = await operator.console.setWorkflowEnabled({
    enabled: true,
    generation,
    project,
    revision,
    version,
  });
  expect((await errorOf(operator.console.saveWorkflow(draft))).code).toBe('conflict');
  const off = await operator.console.setWorkflowEnabled({
    enabled: false,
    generation: on.generation,
    project,
    revision,
    version,
  });
  expect(
    (await errorOf(operator.console.saveWorkflow({ ...draft, generation: on.generation }))).code,
  ).toBe('conflict');
  expect((await errorOf(operator.console.saveWorkflow(draft))).code).toBe('conflict');
  expect(await operator.workflow({ project })).toEqual(off);
  expect(
    await operator.console.saveWorkflow({ ...draft, generation: off.generation }),
  ).toMatchObject({ enabled: false, revision: 1 });
});
