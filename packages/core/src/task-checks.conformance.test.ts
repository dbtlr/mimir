import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import type { EngineInput } from '@mimir/contract';

import { LocalEngine } from './engine';
import { sqliteInstance, withoutStamp, errorOf } from './testing/conformance';
import type { Instance } from './testing/conformance';
import { approveGuidanceChange, checkTaskAsRead, readForCheck } from './testing/guidance';
import { addingRule } from './testing/guidance-board';

/*
 * Task checks through the Engine: what a check records and keeps, what outdates it, and
 * its refusals (docs/schema/task-checks.md, docs/output/task-checks.md). The derivation
 * itself is a pure table in guidance/task-standing.test.ts. JavaScript decides all of it,
 * so it runs on SQLite; what races in the database is in store-sql/guidance-sql.
 */

type Draft = EngineInput<'guidanceDraft'>['draft'];

let fixture: Instance;
let agent: LocalEngine;
let operator: LocalEngine;

const TASK = 'AUR-3';

/** Check the task again, and return the rules the check names, each at its version. */
const named = async (relies_on?: string[]) =>
  (await check(relies_on)).check?.rules.map(({ rule, version }) => `${rule} v${String(version)}`);

/** Put one change with these drafts in force. */
async function approve(...drafts: Draft[]): Promise<void> {
  const { id } = await agent.guidanceOpen({
    drafts,
    project: 'AUR',
    reason: 'The rules moved',
    session: 'author',
    title: 'Revise',
  });
  await approveGuidanceChange(fixture, id);
}
const reword = (rule: string, base_version: number, more: Partial<Draft> = {}): Draft => ({
  action: 'reword',
  base_version,
  rule,
  wording: `Do it as v${String(base_version + 1)} says.`,
  ...more,
});
const retire = (rule: string, base_version = 1): Draft => ({
  action: 'retire',
  base_version,
  rule,
});

const standing = (id = TASK) => agent.taskGuidance({ id });
/** Each changed rule as `id change`, in the order a reader sees them. */
const changed = async (id = TASK) =>
  (await standing(id)).changes.map(({ change, rule }) => `${rule} ${change}`);
const check = (relies_on?: string[], id = TASK) =>
  checkTaskAsRead(agent, id, { relies_on, session: 'checker' });
const except = async (departs_from: string[], more: Partial<EngineInput<'exceptTask'>> = {}) =>
  operator.exceptTask({
    ...(await readForCheck(operator, TASK)),
    departs_from,
    reason: 'Until the importer moves',
    ...more,
  });

beforeEach(async () => {
  fixture = await sqliteInstance();
  agent = new LocalEngine(fixture.store.withCaller('device:laptop'));
  operator = new LocalEngine(fixture.store.withCaller('console'));
  await agent.create({ key: 'AUR', name: 'Aurora', type: 'project' });
  await agent.create({ parent: 'AUR', title: 'Plan', type: 'initiative' });
  await agent.create({ parent: 'AUR-1', title: 'Phase', type: 'phase' });
  await agent.create({ description: 'Read it.', parent: 'AUR-2', title: 'Read CSV', type: 'task' });
});
afterEach(() => fixture.close());

describe('a board that already has rules and tasks', () => {
  test('a check at 142 catches at 149 a new rule that no pin names, and no draft', async () => {
    // 141 approvals before this one would only repeat it, so the project starts at their number.
    await fixture.db.updateTable('project').set({ guidance_number: 141 }).execute();
    await approve(addingRule('one'), addingRule('two'), addingRule('three'));
    const checked = await check(['AUR-g1']);
    expect(checked).toMatchObject({ guidance_number: 142, state: 'current' });

    await approve(addingRule('kept', { kind: 'branding' })); // 143
    await approve(reword('AUR-g2', 1, { applies_to: 'Every task' })); // 144: a wider scope
    await approve(addingRule('brief')); // 145
    await approve(retire('AUR-g5')); // 146: gone again
    await approve(reword('AUR-g3', 1)); // 147
    await approve(reword('AUR-g3', 2, { wording: 'Do three.' })); // 148: back as it was
    await approve(retire('AUR-g2', 2), addingRule('wide', { replaces: 'AUR-g2' })); // 149
    // Rules in an open change, which nobody approved.
    await agent.guidanceOpen({
      drafts: [reword('AUR-g1', 1), addingRule('draft')],
      project: 'AUR',
      reason: 'r',
      session: 'author',
      title: 't',
    });

    const now = await standing();
    expect(now).toMatchObject({
      check: { guidance_number: 142, rules: [{ rule: 'AUR-g1', version: 1 }] },
      edited: false,
      guidance_number: 149,
      state: 'outdated',
    });
    expect(now.changes).toEqual([
      {
        before: expect.objectContaining({ title: 'Rule two', version: 1 }),
        change: 'retired',
        fields: [],
        kind: 'principle',
        now: null,
        relation: null,
        replaced_by: 'AUR-g6',
        replaces: null,
        rule: 'AUR-g2',
      },
      expect.objectContaining({
        before: null,
        change: 'new',
        now: {
          applies_to: 'Work on wide',
          title: 'Rule wide',
          version: 1,
          why: 'Because of wide',
          wording: 'Do wide.',
        },
        replaces: 'AUR-g2',
        rule: 'AUR-g6',
      }),
      expect.objectContaining({ change: 'new', kind: 'branding', rule: 'AUR-g4' }),
    ]);
    const node = await agent.getNode({ id: TASK });
    expect(node.guidance).toEqual({ edited: false, rules_changed: 3, state: 'outdated' });
  });

  test('tells that a task was never checked until its first check, whatever its status', async () => {
    const states = async () => {
      const { items } = await agent.list({ project: 'AUR', status: 'all' });
      return items.map(({ guidance }) => guidance?.state);
    };
    await agent.start({ id: TASK, session: 's' });
    expect(await states()).toEqual(['nothing_to_check']);
    await approve(addingRule('one'));
    expect(await states()).toEqual(['never_checked']);
    expect(await standing()).toMatchObject({ changes: [], check: null, checks: 0 });
    await check();
    expect(await states()).toEqual(['current']);
    expect((await agent.getNode({ id: 'AUR-2' })).guidance).toBeUndefined();
  });
});

describe('what outdates a check', () => {
  beforeEach(async () => {
    await approve(addingRule('one'));
    await agent.create({ parent: 'AUR-1', title: 'Other phase', type: 'phase' });
    await agent.create({ parent: 'AUR-2', title: 'Other task', type: 'task' });
    await check();
  });

  test.each([
    ['title', { title: 'Read TSV' }],
    ['description', { description: 'Read all of it.' }],
    ['cleared description', { description: null }],
  ])('an edited %s does, until the text is put back', async (_field, edit) => {
    await agent.update({ id: TASK, ...edit });
    expect(await standing()).toMatchObject({
      changes: [],
      check: { description: 'Read it.', title: 'Read CSV' },
      edited: true,
      state: 'outdated',
    });
    expect((await agent.getNode({ id: TASK })).guidance).toEqual({
      edited: true,
      rules_changed: 0,
      state: 'outdated',
    });
    await agent.update({ description: 'Read it.', id: TASK, title: 'Read CSV' });
    const back = await standing();
    expect(back).toMatchObject({ edited: false, state: 'current' });
    expect(back.check).not.toHaveProperty('title');
  });

  test('no other edit of the task does', async () => {
    const edits: (() => Promise<unknown>)[] = [
      () => agent.update({ id: TASK, priority: 'p0', size: 'small', summary: 'Short' }),
      () => agent.update({ externalRef: 'x/1', id: TASK, upstream: 'AUR-s1' }),
      () => agent.annotate({ content: 'A note', id: TASK }),
      () => agent.tag({ ids: [TASK], tags: ['parser'] }),
      () => agent.itemAdd({ content: 'Step', task: TASK }),
      () => agent.depend({ id: TASK, on: ['AUR-5'] }),
      () => agent.undepend({ id: TASK, on: ['AUR-5'] }),
      () => agent.reorder({ id: TASK, position: 'bottom' }),
      () => agent.groom({ ids: [TASK], state: 'groomed' }),
      () => agent.move({ id: TASK, to: 'AUR-4' }),
      () => agent.update({ description: '  Read it.\n', id: TASK }),
      () => agent.start({ id: TASK, session: 's' }),
      () => agent.block({ id: TASK, reason: 'r' }),
    ];
    for (const edit of edits) {
      await edit();
      expect((await agent.getNode({ id: TASK })).guidance?.state, edit.toString()).toBe('current');
      expect((await standing()).state).toBe('current');
    }
  });
});

describe('net effects', () => {
  test('retiring the last rule leaves nothing to check, whatever the check read', async () => {
    await approve(addingRule('one'));
    await check(['AUR-g1']);
    await approve(retire('AUR-g1'));
    expect(await standing()).toMatchObject({
      changes: [],
      check: { number: 1 },
      rules_in_force: 0,
      state: 'nothing_to_check',
    });
    expect(await errorOf(check())).toMatchObject({
      code: 'validation',
      message: 'AUR has no rule in force, so there is nothing to check',
    });
  });

  test('a rule replaced by one that was in force before is retired, and its successor is not reworded', async () => {
    await approve(addingRule('one'), addingRule('two'));
    await check(['AUR-g1']);
    // Taking over changes none of the four texts.
    await approve(retire('AUR-g1'), {
      action: 'reword',
      base_version: 1,
      replaces: 'AUR-g1',
      rule: 'AUR-g2',
    });
    const { changes } = await standing();
    expect(changes).toMatchObject([
      { change: 'retired', relation: 'relies_on', replaced_by: 'AUR-g2', rule: 'AUR-g1' },
    ]);
  });

  test('a reworded rule gives both versions and the texts that differ', async () => {
    await approve(addingRule('one'));
    await check();
    await approve(reword('AUR-g1', 1, { applies_to: 'All work' }));
    await approve(reword('AUR-g1', 2, { wording: 'Do it last.' }));
    expect((await standing()).changes).toMatchObject([
      {
        before: { applies_to: 'Work on one', version: 1, wording: 'Do one.' },
        fields: ['wording', 'applies_to'],
        now: { applies_to: 'All work', version: 3, wording: 'Do it last.' },
      },
    ]);
  });
});

describe('a check', () => {
  beforeEach(() => approve(addingRule('one'), addingRule('two'), addingRule('three')));

  test('records who made it and what it read, stamps the task, and logs no transition', async () => {
    const before = await agent.getNode({ facets: ['history'], id: TASK });
    const answer = await checkTaskAsRead(agent, TASK, {
      reason: 'Reads whole cells',
      relies_on: ['AUR-g2', 'AUR-g1'],
      session: 's-91',
    });
    expect(answer).toEqual(await standing());
    expect(answer).toMatchObject({
      check: {
        caller: 'device:laptop',
        guidance_number: 1,
        number: 1,
        outcome: 'fits',
        reason: 'Reads whole cells',
        rules: [
          { granted_in: null, relation: 'relies_on', rule: 'AUR-g1', version: 1 },
          { granted_in: null, relation: 'relies_on', rule: 'AUR-g2', version: 1 },
        ],
        session: 's-91',
      },
      checks: 1,
      state: 'current',
    });
    const after = await agent.getNode({ facets: ['history'], id: TASK });
    expect(after.updatedAt).toEqual(answer.check?.at ?? new Date(0));
    expect(after.history).toEqual(before.history);
  });

  test('keeps the rules relied on at their versions in force, unless it lists others', async () => {
    expect(await named(['AUR-g1', 'AUR-g2'])).toEqual(['AUR-g1 v1', 'AUR-g2 v1']);
    await approve(reword('AUR-g1', 1), retire('AUR-g2'));
    expect(await named()).toEqual(['AUR-g1 v2']);
    expect(await named([])).toEqual([]);
    expect(await named()).toEqual([]);
    const { history = [] } = await agent.taskGuidance({ history: true, id: TASK });
    expect(
      history.map(({ guidance_number, number, title }) => [number, guidance_number, title]),
    ).toEqual([
      [4, 2, 'Read CSV'],
      [3, 2, 'Read CSV'],
      [2, 2, 'Read CSV'],
      [1, 1, 'Read CSV'],
    ]);
  });

  test('from the console names no session and gives a reason', async () => {
    const read = await readForCheck(operator, TASK);
    expect(await errorOf(operator.checkTask(read))).toMatchObject({
      code: 'validation',
      message: 'a check from the console must give a reason',
    });
    expect(
      await errorOf(operator.checkTask({ ...read, reason: 'Fits', session: 's' })),
    ).toMatchObject({ message: 'a write from the console names no session' });
    const { check: made } = await operator.checkTask({ ...read, reason: 'Fits' });
    expect(made).toMatchObject({ caller: 'console', session: null });
  });

  test('is taken for an abandoned task, and refused for a finished one or a container', async () => {
    await agent.abandon({ id: TASK, reason: 'Later' });
    expect((await check()).state).toBe('current');
    await agent.create({ parent: 'AUR-2', title: 'Done', type: 'task' });
    await check([], 'AUR-4');
    await agent.start({ id: 'AUR-4', session: 's' });
    await agent.done({ id: 'AUR-4' });
    expect(await errorOf(check([], 'AUR-4'))).toMatchObject({
      code: 'validation',
      message: 'AUR-4 is done, so it takes no check',
    });
    const read = { guidance_number: 1, session: 's', text: 'x' };
    for (const [id, code, message] of [
      ['AUR-2', 'validation', 'AUR-2 is a phase, not a task'],
      ['AUR', 'validation', 'AUR is a project, not a task'],
      ['AUR-g1', 'validation', 'AUR-g1 is a guidance rule, not a task'],
      ['AUR-99', 'not_found', "AUR-99 doesn't exist"],
    ] as const) {
      expect(await errorOf(agent.checkTask({ ...read, id }))).toMatchObject({ code, message });
      expect(await errorOf(agent.taskGuidance({ id }))).toMatchObject({ code, message });
    }
    await agent.archive({ id: 'AUR' });
    expect(await errorOf(agent.taskGuidance({ id: TASK }))).toMatchObject({ code: 'not_found' });
    expect(await errorOf(agent.checkTask({ ...read, id: TASK }))).toMatchObject({
      code: 'not_found',
    });
  });

  test('is refused without a session, for a blank reason, and from an agent run', async () => {
    const read = await readForCheck(agent, TASK);
    const missing = {
      code: 'validation',
      message: 'a task check must name the session that made it',
    };
    expect(await errorOf(agent.checkTask(read))).toMatchObject(missing);
    expect(await errorOf(agent.checkTask({ ...read, session: ' ' }))).toMatchObject(missing);
    expect(await errorOf(agent.checkTask({ ...read, reason: ' ', session: 's' }))).toMatchObject({
      message: 'reason cannot be blank',
    });
    const run = new LocalEngine(fixture.store.withCaller('agent-run'));
    const refused = { code: 'validation', message: 'an agent run records no check of a task' };
    expect(await errorOf(run.checkTask({ ...read, session: 's' }))).toMatchObject(refused);
    expect(
      await errorOf(run.exceptTask({ ...read, departs_from: ['AUR-g1'], reason: 'r' })),
    ).toMatchObject(refused);
    expect((await standing()).checks).toBe(0);
  });

  test('is refused for a rule it cannot name', async () => {
    await approve(retire('AUR-g3'));
    await agent.create({ key: 'OTH', name: 'Other', type: 'project' });
    await agent.guidanceOpen({
      drafts: [addingRule('proposed')],
      project: 'AUR',
      reason: 'r',
      session: 'author',
      title: 't',
    });
    for (const [relies_on, code, message] of [
      [['AUR-g3'], 'validation', 'AUR-g3 is retired, not in force'],
      [['AUR-g4'], 'validation', 'AUR-g4 is proposed, not in force'],
      [['AUR-g9'], 'not_found', "AUR-g9 doesn't exist"],
      [['OTH-g1'], 'not_found', "OTH-g1 doesn't exist"],
      [['AUR-g1', 'AUR-g1'], 'validation', 'AUR-g1 is named twice'],
      [['AUR-3'], 'validation', 'AUR-3 is not a guidance rule'],
      [['AUR-g01'], 'validation', 'AUR-g01 is not a canonical id; use AUR-g1'],
    ] as const) {
      expect(await errorOf(check([...relies_on]))).toMatchObject({ code, message });
    }
    expect(await errorOf(except(['AUR-g1'], { relies_on: ['AUR-g1'] }))).toMatchObject({
      message: 'AUR-g1 is named twice',
    });
    expect(await errorOf(except(['AUR-g3']))).toMatchObject({
      message: 'AUR-g3 is retired, not in force',
    });
  });
});

describe('a write that lands while someone is checking', () => {
  beforeEach(() => approve(addingRule('one'), addingRule('two')));

  test('an approval refuses the check with every change since, a rule it names retired included', async () => {
    const read = await readForCheck(agent, TASK);
    await approve(retire('AUR-g1'), addingRule('three'));
    await approve(reword('AUR-g2', 1));
    // Both values moved. An approval alone changes both, so only the number is named.
    await operator.update({ description: 'Read half.', id: TASK });
    expect(
      await errorOf(agent.checkTask({ ...read, relies_on: ['AUR-g1'], session: 's' })),
    ).toMatchObject({
      code: 'conflict',
      message:
        'AUR-3 is not as this check read it: the guidance number is 3, not 1: AUR-g1 retired, AUR-g2 reworded, AUR-g3 new',
    });
    expect((await standing()).checks).toBe(0);
    // A number the project has not reached, as after a restore of an older board.
    expect(
      await errorOf(agent.checkTask({ ...read, guidance_number: 9, session: 's' })),
    ).toMatchObject({
      code: 'conflict',
      message: 'AUR-3 is not as this check read it: the guidance number is 3, not 9',
    });
  });

  test('an edit refuses the check, and the read after it gives another text', async () => {
    const read = await readForCheck(agent, TASK);
    await operator.update({ description: 'Read half.', id: TASK });
    expect(await errorOf(agent.checkTask({ ...read, session: 's' }))).toMatchObject({
      code: 'conflict',
      hint: 'read how AUR-3 stands again before checking it',
      message:
        'text is not what a read of AUR-3 gives now: it covers the title, the description, the rules in force, and the exceptions that stand',
    });
    const again = await readForCheck(agent, TASK);
    expect(again.text).not.toBe(read.text);
    // A change to anything else does not, on the task, the latest change, or a rule.
    await operator.update({ id: TASK, priority: 'p1' });
    await agent.guidanceFollowUps({ follow_ups: [TASK], id: 'AUR-c1' });
    await agent.guidanceEditRule({ id: 'AUR-g1', kind: 'branding', tag: ['csv'] });
    expect((await agent.checkTask({ ...again, session: 's' })).state).toBe('current');
  });
});

describe('an exception granted while someone is checking', () => {
  beforeEach(async () => {
    await approve(addingRule('one'), addingRule('two'));
    await check(['AUR-g1']);
    await approve(reword('AUR-g1', 1));
  });

  test.each([[['AUR-g1']], [undefined]])(
    'refuses a check read before it, with relies_on %p, and stands',
    async (relies_on) => {
      const read = await readForCheck(agent, TASK);
      await except(['AUR-g1']);
      expect(await errorOf(agent.checkTask({ ...read, relies_on, session: 's' }))).toMatchObject({
        code: 'conflict',
      });
      expect(await standing()).toMatchObject({
        check: { number: 2, outcome: 'exception' },
        exceptions: [{ reason: 'Until the importer moves', rule: 'AUR-g1' }],
      });
      // A reader who saw it can end it.
      expect((await check(['AUR-g1'])).exceptions).toEqual([]);
    },
  );

  test('refuses a check read before it was granted again, joined by another, or ended', async () => {
    await except(['AUR-g1']);
    for (const write of [
      () => except(['AUR-g1'], { reason: 'For good' }),
      // The same rule and reason: only the check that granted it differs.
      () => except(['AUR-g1'], { reason: 'For good' }),
      // The first exception stays as it was read.
      () => except(['AUR-g2'], { reason: 'For good' }),
      () => check(['AUR-g1']),
    ]) {
      const read = await readForCheck(agent, TASK);
      await write();
      expect(await errorOf(agent.checkTask({ ...read, session: 's' }))).toMatchObject({
        code: 'conflict',
      });
    }
  });

  test('leaves the text alone once it is carried, so a write’s answer names the next check', async () => {
    const granted = await except(['AUR-g1']);
    const carried = await agent.checkTask({
      guidance_number: granted.guidance_number,
      id: TASK,
      relies_on: ['AUR-g2'],
      session: 's',
      text: granted.text,
    });
    expect(carried).toMatchObject({ exceptions: granted.exceptions, text: granted.text });
    expect((await standing()).text).toBe(granted.text);
    const { guidance_number, text } = carried;
    const next = await agent.checkTask({ guidance_number, id: TASK, session: 's', text });
    expect(next).toMatchObject({ check: { number: 4 }, exceptions: granted.exceptions });
  });
});

test('a read gives the title and description that its text covers', async () => {
  await approve(addingRule('one'));
  const read = await standing();
  expect(read).toMatchObject({ description: 'Read it.', title: 'Read CSV' });
  await agent.update({ description: null, id: TASK, title: 'Read TSV' });
  expect(await standing()).toMatchObject({ description: null, title: 'Read TSV' });
  // Put back before the check is sent: what the reader compared is what is checked.
  await agent.update({ description: read.description, id: TASK, title: read.title });
  const { guidance_number, text } = read;
  const checked = await agent.checkTask({ guidance_number, id: TASK, session: 's', text });
  expect(checked).toMatchObject({ description: 'Read it.', state: 'current', title: 'Read CSV' });
});

describe('an exception', () => {
  beforeEach(() => approve(addingRule('one'), addingRule('two'), addingRule('three')));

  test('stands past other changes, edits, checks and exceptions, with who granted it', async () => {
    await check(['AUR-g1', 'AUR-g2']);
    const granted = await except(['AUR-g1']);
    expect(granted).toMatchObject({
      check: { number: 2, outcome: 'exception', session: null },
      exceptions: [
        {
          caller: 'console',
          check: 2,
          reason: 'Until the importer moves',
          rule: 'AUR-g1',
          version: 1,
        },
      ],
      state: 'current',
    });
    // The task no longer relies on the rule it departs from.
    expect(granted.check?.rules).toEqual([
      { granted_in: 2, relation: 'departs_from', rule: 'AUR-g1', version: 1 },
      { granted_in: null, relation: 'relies_on', rule: 'AUR-g2', version: 1 },
    ]);

    await approve(addingRule('four'));
    await agent.update({ id: TASK, title: 'Read TSV' });
    expect((await standing()).exceptions).toEqual(granted.exceptions);
    const carried = await check();
    expect(carried).toMatchObject({ check: { number: 3, outcome: 'fits' }, state: 'current' });
    expect(carried.exceptions).toEqual(granted.exceptions);

    const second = await except(['AUR-g3'], { reason: 'Another' });
    expect(second.exceptions.map((each) => [each.rule, each.check, each.reason])).toEqual([
      ['AUR-g1', 2, 'Until the importer moves'],
      ['AUR-g3', 4, 'Another'],
    ]);
  });

  test('lapses when its rule changes, and the change says that the task departed from it', async () => {
    await except(['AUR-g1']);
    await approve(reword('AUR-g1', 1));
    expect(await standing()).toMatchObject({
      changes: [{ change: 'reworded', relation: 'departs_from', rule: 'AUR-g1' }],
      exceptions: [],
      state: 'outdated',
    });
    const { check: next, exceptions } = await check();
    expect([next?.rules, exceptions]).toEqual([[], []]);
  });

  test('stands through a reword that was taken back, at the version in force', async () => {
    await except(['AUR-g1']);
    await approve(reword('AUR-g1', 1));
    await approve(reword('AUR-g1', 2, { wording: 'Do one.' }));
    expect(await standing()).toMatchObject({
      exceptions: [{ check: 1, rule: 'AUR-g1', version: 3 }],
      state: 'current',
    });
    expect((await check()).check?.rules).toEqual([
      { granted_in: 1, relation: 'departs_from', rule: 'AUR-g1', version: 3 },
    ]);
  });

  test('ends when a check relies on its rule', async () => {
    await except(['AUR-g1']);
    const { check: next, exceptions } = await check(['AUR-g1']);
    expect(exceptions).toEqual([]);
    expect(next?.rules).toEqual([
      { granted_in: null, relation: 'relies_on', rule: 'AUR-g1', version: 1 },
    ]);
  });

  test('needs a rule and a reason, and a paired device may leave out its session', async () => {
    expect(await errorOf(except([]))).toMatchObject({ code: 'validation' });
    expect(await errorOf(except(['AUR-g1'], { reason: ' ' }))).toMatchObject({
      message: 'reason cannot be blank',
    });
    const read = { ...(await readForCheck(agent, TASK)), departs_from: ['AUR-g1'], reason: 'r' };
    expect((await agent.exceptTask(read)).check).toMatchObject({
      caller: 'device:laptop',
      session: null,
    });
    // The one just granted is not in what was read before it.
    expect(await errorOf(agent.exceptTask({ ...read, session: 's' }))).toMatchObject({
      code: 'conflict',
    });
    const again = { ...read, ...(await readForCheck(agent, TASK)) };
    expect((await agent.exceptTask({ ...again, session: 's' })).check?.session).toBe('s');
  });
});

describe('the reads of a board', () => {
  test('keep their order with outdated tasks, narrow by standing, and write nothing', async () => {
    await agent.create({ parent: 'AUR-2', title: 'Second', type: 'task' });
    await agent.create({ parent: 'AUR-2', title: 'Third', type: 'task' });
    await agent.create({ parent: 'AUR-2', title: 'Fourth', type: 'task' });
    await approve(addingRule('one'));
    const TASKS = [TASK, 'AUR-4', 'AUR-5', 'AUR-6'];
    for (const id of TASKS) {
      await check([], id);
    }
    const project = 'AUR';
    const order = async () => ({
      list: (await agent.list({ project })).items.map(({ id }) => id),
      next: (await agent.next({ project })).items.map(({ id }) => id),
      overview: (await agent.overview({ project })).next.tasks.map(({ id }) => id),
      tree: JSON.stringify(await agent.tree({ facets: [], id: project }), ['id', 'children']),
    });
    const current = await order();
    expect(current.next).toEqual(TASKS);

    // The first is edited, the last is checked again, and the rest have a changed rule.
    await agent.update({ id: TASK, title: 'Read TSV' });
    await approve(addingRule('two'));
    await check([], 'AUR-6');
    const before = withoutStamp(await fixture.store.export());
    expect(await order()).toEqual(current);
    const only = async (value: string) => {
      const filters = [{ field: 'guidance', op: 'eq' as const, value }];
      const next = await agent.next({ filters, project });
      const list = await agent.list({ filters, project });
      expect(list.items.map(({ id }) => id)).toEqual(next.items.map(({ id }) => id));
      return next.items.map(({ guidance, id }) => [id, guidance?.edited, guidance?.rules_changed]);
    };
    expect(await only('outdated')).toEqual([
      [TASK, true, 1],
      ['AUR-4', false, 1],
      ['AUR-5', false, 1],
    ]);
    expect(await only('current')).toEqual([['AUR-6', false, 0]]);
    expect(await only('never_checked')).toEqual([]);
    expect(
      (await agent.next({ filters: [{ field: 'guidance', op: 'eq', value: 'x' }], project }))
        .warnings,
    ).toHaveLength(1);
    expect(await changed('AUR-4')).toEqual(['AUR-g2 new']);
    expect(withoutStamp(await fixture.store.export())).toEqual(before);
  });
});
