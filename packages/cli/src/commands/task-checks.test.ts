import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import type { EngineInput } from '@mimir/contract';
import { LocalEngine } from '@mimir/core';
import {
  approveGuidanceChange,
  createTestStore,
  enableWorkflowForTest,
  readForCheck,
} from '@mimir/core/testing';
import type { TestStore } from '@mimir/core/testing';

import { createApp } from '../app';
import { runArgv } from '../testing/run';
import { engineWork } from '../testing/work';

/*
 * A task against the rules from the CLI: what `get --col guidance`, `check` and `except`
 * reach, the values they must be given, and what a list shows. The Engine's refusals are
 * in core's task-checks.conformance.test.ts, and the text in render's task-guidance.test.ts.
 */

/** An Engine that another client writes to once, just after one read has its answer. */
class InterruptedEngine extends LocalEngine {
  after: { method: 'getNode' | 'taskGuidance'; write: () => Promise<unknown> } | undefined;

  override async getNode(input: EngineInput<'getNode'>) {
    return this.interrupted('getNode', await super.getNode(input));
  }

  override async taskGuidance(input: EngineInput<'taskGuidance'>) {
    return this.interrupted('taskGuidance', await super.taskGuidance(input));
  }

  private async interrupted<T>(method: 'getNode' | 'taskGuidance', answer: T): Promise<T> {
    const { after } = this;
    if (after?.method === method) {
      this.after = undefined;
      await after.write();
    }
    return answer;
  }
}

let image: Uint8Array;
let fixture: TestStore;
let engine: InterruptedEngine;
let app: ReturnType<typeof createApp>;
let read: string[];

const adding = (title: string) => ({
  action: 'add' as const,
  applies_to: 'All',
  kind: 'principle' as const,
  title,
  why: 'w',
  wording: 'Do it.',
});

// MMR-g1 and MMR-g2 are in force, and MMR-3 has never been checked.
beforeAll(async () => {
  fixture = await createTestStore();
  const seeded = new LocalEngine(fixture.store);
  await seeded.create({ key: 'MMR', name: 'm', type: 'project' });
  await seeded.create({ parent: 'MMR', title: 'Plan', type: 'initiative' });
  await seeded.create({ parent: 'MMR-1', title: 'Phase', type: 'phase' });
  await seeded.create({ parent: 'MMR-2', title: 'Task', type: 'task' });
  await seeded.guidanceOpen({
    drafts: [adding('One'), adding('Two')],
    project: 'MMR',
    reason: 'r',
    session: 'author',
    title: 'First',
  });
  await approveGuidanceChange(fixture, 'MMR-c1');
  image = fixture.image();
});
/** Serve the board a copied image holds, from here on. */
async function serve(from: Uint8Array): Promise<void> {
  await fixture.close();
  fixture = await createTestStore(from);
  engine = new InterruptedEngine(fixture.store.withCaller('device:laptop'));
  app = createApp({
    git: {
      originUrl: () => Promise.resolve(undefined),
      readConfig: () => Promise.resolve('MMR'),
      writeConfig: () => Promise.resolve(false),
    },
    work: engineWork(() => Promise.resolve(engine)),
  });
}
beforeEach(async () => {
  await serve(image);
  const { guidance_number, text } = await readForCheck(engine, 'MMR-3');
  read = ['--guidance', String(guidance_number), '--text', text];
});
afterAll(() => fixture.close());

const run = (...argv: string[]) => runArgv(app, argv);
const json = async (...argv: string[]): Promise<unknown> => {
  const { exitCode, stderr, stdout } = await run(...argv, '-f', 'json');
  expect({ exitCode, stderr }).toEqual({ exitCode: 0, stderr: '' });
  return JSON.parse(stdout);
};

test('the read prints the check to run, and running it makes the task current', async () => {
  const { stdout } = await run('get', 'MMR-3', '--col', 'guidance');
  const command = /^mimir (check MMR-3 --guidance 1 --text \S+)$/m.exec(stdout)?.[1] ?? '';
  const checked = await run(...command.split(' '), 'It', 'fits', '--session', 's-1');
  expect(checked.stdout).toStartWith('MMR-3 · current\n');
  expect((await engine.taskGuidance({ id: 'MMR-3' })).check).toMatchObject({
    caller: 'device:laptop',
    outcome: 'fits',
    reason: 'It fits',
    session: 's-1',
  });
  expect((await run('get', 'MMR-3')).stdout).toMatch(/^ {2}guidance +current$/m);
});

/** Check the task with these flags, and return the rules the check names. */
const named = async (...flags: string[]) => {
  await run('check', 'MMR-3', ...read, '--session', 's-1', ...flags);
  const { check } = await engine.taskGuidance({ id: 'MMR-3' });
  return check?.rules.map(({ rule }) => rule);
};

describe.each(['records', 'table', 'json'])('get --col guidance -f %s', (format) => {
  const TEXT = { description: 'Restored requirements', title: 'Read CSV' };
  const EDITED = { description: 'Unread requirements', title: 'Read TSV' };

  test.each(['getNode', 'taskGuidance'] as const)(
    'shows the words that its text covers, when an edit lands after %s and is taken back',
    async (method) => {
      await engine.update({ id: 'MMR-3', ...TEXT });
      engine.after = { method, write: () => engine.update({ id: 'MMR-3', ...EDITED }) };
      const { stdout } = await run('get', 'MMR-3', '--col', 'guidance', '-f', format);
      const text = /(?:text: |"text": ")([0-9a-f]{16})/u.exec(stdout)?.[1] ?? '';
      await engine.update({ id: 'MMR-3', ...TEXT });
      await run('check', 'MMR-3', '--guidance', '1', '--text', text, '--session', 's-1');
      const { check } = await engine.taskGuidance({ id: 'MMR-3' });
      // Checked only when the answer showed these words, and never the others.
      const shown = check === null ? EDITED : TEXT;
      const other = check === null ? TEXT : EDITED;
      for (const field of ['description', 'title'] as const) {
        expect(stdout).toContain(shown[field]);
        expect(stdout).not.toContain(other[field]);
      }
    },
  );
});

describe.each(['getNode', 'taskGuidance'] as const)('a write that lands after %s', (method) => {
  test('leaves no check to run of text the answer did not show', async () => {
    engine.after = { method, write: () => engine.update({ id: 'MMR-3', title: 'Edited' }) };
    const { stdout } = await run('get', 'MMR-3', '--col', 'guidance');
    const command = /^mimir (check .+)$/m.exec(stdout)?.[1] ?? '';
    await run(...command.split(' '), '--session', 's-1');
    const { history = [] } = await engine.taskGuidance({ history: true, id: 'MMR-3' });
    const shown = /^ {2}title +(.+)$/m.exec(stdout)?.[1];
    expect(history.filter(({ title }) => title !== shown)).toEqual([]);
  });

  test('leaves one standing in the answer, in text and in JSON', async () => {
    await run('check', 'MMR-3', ...read, '--session', 's-1');
    const approve = async (title: string) => {
      const drafts = [adding(title)];
      const opening = { drafts, project: 'MMR', reason: 'r', session: 'author', title };
      await approveGuidanceChange(fixture, (await engine.guidanceOpen(opening)).id);
    };
    engine.after = { method, write: () => approve('Three') };
    const { stdout } = await run('get', 'MMR-3', '--col', 'guidance');
    const compact = /^ {2}guidance +(.+)$/m.exec(stdout)?.[1];
    expect(stdout).toContain(`\nMMR-3 · ${String(compact)}\n`);
    engine.after = { method, write: () => approve('Four') };
    const { guidance } = (await json('get', 'MMR-3', '--col', 'guidance')) as {
      guidance: { changes: unknown[]; rules_changed: number };
    };
    expect(guidance.rules_changed).toBe(guidance.changes.length);
  });
});

test('--relies-on names rules, keeps them when left out, and none names none', async () => {
  expect(await named('--relies-on', 'MMR-g1,MMR-g2')).toEqual(['MMR-g1', 'MMR-g2']);
  expect(await named('--relies-on', 'MMR-g2')).toEqual(['MMR-g2']);
  expect(await named()).toEqual(['MMR-g2']);
  expect(await named('--relies-on', 'none')).toEqual([]);
});

test('a check takes the session of the shell it runs in', async () => {
  const env = { CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'cc-7' };
  await runArgv(app, ['check', 'MMR-3', ...read], { env });
  expect((await engine.taskGuidance({ id: 'MMR-3' })).check?.session).toBe('cc-7');
});

test('except records the departure and its reason, and get reads both with --history', async () => {
  const granted = await json('except', 'MMR-3', 'Until', 'MMR-9', '--from', 'MMR-g1', ...read);
  const exceptions = [{ check: 1, reason: 'Until MMR-9', rule: 'MMR-g1' }];
  expect(granted).toMatchObject({ exceptions, state: 'current', task: 'MMR-3' });
  expect(await json('get', 'MMR-3', '--col', 'guidance', '--history')).toMatchObject({
    guidance: { exceptions, history: [{ number: 1, title: 'Task' }], rules_changed: 0 },
    id: 'MMR-3',
  });
});

test('a check of a task that was edited is refused, and exits 1', async () => {
  await engine.update({ id: 'MMR-3', title: 'Renamed' });
  const { exitCode, stderr } = await run('check', 'MMR-3', ...read, '--session', 's-1');
  expect(exitCode).toBe(1);
  expect(stderr).toContain('text is not what a read of MMR-3 gives now');
});

test('start of a task that needs a check says why and what to do, and exits 1', async () => {
  const { exitCode, stderr } = await run('start', 'MMR-3');
  expect({ exitCode, stderr }).toEqual({
    exitCode: 1,
    stderr: expect.stringContaining(
      'MMR-3 needs a check against the rules before start: never checked',
    ),
  });
  expect(stderr).toContain(
    'read how MMR-3 stands with get (column or view guidance), compare the title and description it gives',
  );
  expect((await engine.getNode({ id: 'MMR-3' })).lifecycle).toBe('todo');
});

const held = (verb: string) =>
  `MMR-3 needs a check against the rules before ${verb}: rules changed since its check: MMR-g3 new`;

async function addRule(title: string) {
  const change = { drafts: [adding(title)], project: 'MMR', reason: 'r', title };
  await approveGuidanceChange(fixture, (await engine.guidanceOpen({ ...change, session: 's' })).id);
}

test('stage and done are refused by a rule that changed, and a staged done says what it left', async () => {
  const checked = async () => {
    const { guidance_number, text } = await readForCheck(engine, 'MMR-3');
    const values = ['--guidance', String(guidance_number), '--text', text];
    await run('check', 'MMR-3', ...values, '--session', 's-1');
  };
  await checked();
  await run('start', 'MMR-3');
  await addRule('Three');
  const done = await run('done', 'MMR-3');
  expect([done.exitCode, done.stderr]).toEqual([1, expect.stringContaining(held('done'))]);
  await run('submit', 'MMR-3');
  const stage = await run('stage', 'MMR-3');
  expect([stage.exitCode, stage.stderr]).toEqual([1, expect.stringContaining(held('stage'))]);
  await checked();
  expect(await json('stage', 'MMR-3')).not.toHaveProperty('rule_changes');
  await addRule('Four');
  const before = fixture.image();
  const finished = await run('done', 'MMR-3');
  expect(finished.exitCode).toBe(0);
  expect(finished.stdout).toEndWith('\nRules no check covered\nMMR-3: MMR-g4 new\n');

  await serve(before);
  expect(await json('done', 'MMR-3')).toMatchObject({
    lifecycle: 'done',
    rule_changes: [
      { rules: [{ change: 'new', rule: 'MMR-g4' }], state: 'outdated', task: 'MMR-3' },
    ],
  });
});

async function approveTask(delivery?: string) {
  const id = 'MMR-3';
  const { version } = await engine.agreement({ id });
  await engine.recordAgreement({
    action: 'approve',
    authorize: [id],
    delivery,
    members: [{ id, version }],
    method: 'squash',
    reply: 'Yes, begin.',
    target: 'main',
    terms: 'Run the tests.',
  });
}

test('start explains a missing approval and done reports a late edit alongside guidance', async () => {
  const id = 'MMR-3';
  await enableWorkflowForTest(fixture.db, 'MMR');
  await json('check', id, ...read, '--session', 's-1');
  const stopped = await run('start', id);
  expect(stopped.exitCode).toBe(1);
  expect(stopped.stderr).toContain('MMR-3 cannot start: missing approval');
  expect(stopped.stderr).toContain('read the agreement for MMR-3');

  await approveTask();
  await engine.start({ id });
  await engine.submit({ id });
  await engine.stage({ id });
  await engine.update({ id, title: 'Changed after staging' });
  await addRule('Three');

  const before = fixture.image();
  const finished = await run('done', id, '-f', 'table');
  expect(finished.stdout).toContain('[warn] agreement mismatch at closeout · MMR-3');
  expect(finished.stdout).toContain('mimir agreement MMR-3');
  expect(finished.stdout).toContain('Rules no check covered');
  await serve(before);
  expect(await json('done', id)).toMatchObject({
    agreement_changes: [id],
    lifecycle: 'done',
    rule_changes: [{ task: id }],
  });
});

test('get and land print uncovered rules, and land names the changed terms too', async () => {
  await engine.guidanceOpen({
    drafts: [{ action: 'reword', base_version: 1, rule: 'MMR-g1', wording: 'Do it now.' }],
    project: 'MMR',
    reason: 'r',
    session: 's',
    title: 'Later',
  });
  await enableWorkflowForTest(fixture.db, 'MMR');
  await run('create', 'delivery', 'Run', '--phase', 'MMR-2', '--agreement', 'Run the tests.');
  await approveTask('MMR-d1');
  await run('start', 'MMR-d1');
  await run('check', 'MMR-3', ...read, '--session', 's-1');
  for (const verb of ['start', 'submit', 'stage']) {
    await run(verb, 'MMR-3');
  }
  await run('submit', 'MMR-d1');
  await engine.deliveryUpdate({ agreement: 'Run the smoke test.', id: 'MMR-d1' });
  await approveGuidanceChange(fixture, 'MMR-c2');
  const shown = '\nRules no check covered\nMMR-3: MMR-g1 reworded\n';
  const rule_changes = [
    { rules: [{ change: 'reworded', rule: 'MMR-g1' }], state: 'outdated', task: 'MMR-3' },
  ];
  const before = fixture.image();
  expect((await run('get', 'MMR-d1')).stdout).toContain(shown);
  expect(await json('get', 'MMR-d1')).toMatchObject({ rule_changes });
  const landed = (await run('land', 'MMR-d1')).stdout;
  expect(landed).toContain('[warn] agreement mismatch at closeout · terms');
  expect(landed).toContain('mimir agreement MMR-d1');
  expect(landed).toContain(shown);
  expect(landed).toContain('milestone -> landed by device:laptop - rules no check covered: MMR-3');
  await serve(before);
  expect(await json('land', 'MMR-d1')).toMatchObject({
    agreement_changes: ['terms'],
    lifecycle: 'landed',
    rule_changes,
  });
});

test('list says which tasks are not checked, and filters by it', async () => {
  expect((await run('list')).stdout).toMatch(/MMR-3 .* Task · not checked$/m);
  expect(await json('list', '--eq', 'guidance:never_checked')).toMatchObject({
    tasks: [{ id: 'MMR-3' }],
    total: 1,
  });
  expect(await json('next', '--eq', 'guidance:outdated')).toMatchObject({ total: 0 });
});

describe('a usage error, which writes nothing', () => {
  test.each([
    [['check', 'MMR-3', '--text', 'x'], 'check requires --guidance'],
    [['check', 'MMR-3', '--guidance', '1'], 'check requires --text'],
    [['check', 'MMR-3', '--guidance', '1x', '--text', 'x'], 'invalid --guidance: 1x'],
    [['except', 'MMR-3', 'why', '--guidance', '1', '--text', 'x'], 'except requires --from'],
    [['except', 'MMR-3', '--from', 'MMR-g1'], 'except requires a reason'],
    [['check', 'MMR-3', '--relies-on', 'none,MMR-g1'], '--relies-on none names no rule'],
    [['get', 'MMR-3', '--history'], 'it takes --col guidance'],
    [['list', '--col', 'guidance'], "'guidance' is always shown"],
  ])('%j', async (argv, message) => {
    const { exitCode, stderr } = await run(...argv);
    expect({ exitCode, stderr }).toEqual({
      exitCode: 2,
      stderr: expect.stringContaining(message),
    });
    expect((await engine.taskGuidance({ id: 'MMR-3' })).checks).toBe(0);
  });
});
