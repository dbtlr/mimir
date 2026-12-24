import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import { LocalEngine } from '@mimir/core';
import { checkGuidanceChange, createTestStore } from '@mimir/core/testing';
import type { TestStore } from '@mimir/core/testing';

import { createApp } from '../app';
import { runArgv } from '../testing/run';
import { engineWork } from '../testing/work';

/*
 * The operator's rulings from the CLI: which Engine method each verb reaches, the
 * numbers it must be given, and what `return` and `decline` still do elsewhere.
 * The Engine's own refusals are in core's guidance-rulings.conformance.test.ts.
 */

let image: Uint8Array;
let fixture: TestStore;
let engine: LocalEngine;
let app: ReturnType<typeof createApp>;

// MMR-c1 adds MMR-g1 and awaits the operator at revision 1, with one finished check.
beforeAll(async () => {
  fixture = await createTestStore();
  const seeded = new LocalEngine(fixture.store);
  await seeded.create({ key: 'MMR', name: 'm', type: 'project' });
  await seeded.create({ parent: 'MMR', title: 'Plan', type: 'initiative' });
  await seeded.create({ parent: 'MMR-1', title: 'Phase', type: 'phase' });
  await seeded.create({ parent: 'MMR-2', title: 'Task', type: 'task' });
  await seeded.deliveryCreate({ phase: 'MMR-2', title: 'Attempt' });
  await seeded.guidanceOpen({
    drafts: [
      {
        action: 'add',
        applies_to: 'All',
        kind: 'principle',
        title: 'One',
        why: 'w',
        wording: 'Do it.',
      },
    ],
    project: 'MMR',
    reason: 'r',
    session: 'author',
    title: 'First',
  });
  await checkGuidanceChange(fixture, 'MMR-c1');
  image = fixture.image();
});
beforeEach(async () => {
  await fixture.close();
  fixture = await createTestStore(image);
  engine = new LocalEngine(fixture.store.withCaller('device:laptop'));
  app = createApp({
    git: {
      originUrl: () => Promise.resolve(undefined),
      readConfig: () => Promise.resolve('MMR'),
      writeConfig: () => Promise.resolve(false),
    },
    work: engineWork(() => Promise.resolve(engine)),
  });
});
afterAll(() => fixture.close());

const run = (...argv: string[]) => runArgv(app, argv);
const change = () => engine.getGuidanceChange({ history: true, id: 'MMR-c1' });

test('approve puts the change in force, with the words as its note', async () => {
  const { exitCode, stdout } = await run(
    'approve',
    'MMR-c1',
    'Good',
    'work',
    '--revision',
    '1',
    '--checks',
    '1',
  );
  expect(exitCode).toBe(0);
  expect(stdout).toStartWith('MMR-c1 · approved · revision 1\n');
  expect((await change()).history?.at(-1)).toMatchObject({
    caller: 'device:laptop',
    reason: 'Good work',
    to_value: 'approved',
  });
  expect((await run('get', 'MMR-g1')).stdout).toStartWith('MMR-g1 v1 · in force · principle\n');
});

test('return sends the change back, and decline ends it, each with a reason', async () => {
  const sent = await run('return', 'MMR-c1', 'Say', 'which', '--revision', '1', '-f', 'json');
  expect(JSON.parse(sent.stdout)).toMatchObject({
    id: 'MMR-c1',
    sent_back: { check: 1, reason: 'Say which' },
    state: 'needs_check',
  });
  const declined = await run('decline', 'MMR-c1', 'Too', 'broad', '--revision', '1');
  expect(declined.stdout).toStartWith('MMR-c1 · declined · revision 1\n');
  expect((await change()).outcome_reason).toBe('Too broad');
});

test('a ruling on an older revision prints what changed, and exits 1', async () => {
  await engine.guidanceEditChange({ id: 'MMR-c1', revision: 1, session: 'author', title: 'Else' });
  const { exitCode, stderr } = await run('approve', 'MMR-c1', '--revision', '1', '--checks', '1');
  expect(exitCode).toBe(1);
  expect(stderr).toContain('MMR-c1 is at revision 2, not 1: title edited');
  expect(stderr).toContain('read MMR-c1 again before ruling on it');
});

describe('a usage error, which points at the read', () => {
  test.each([
    [['approve', 'MMR-c1', '--checks', '1'], 'approve on a guidance change requires --revision'],
    [['approve', 'MMR-c1', '--revision', '1'], 'approve on a guidance change requires --checks'],
    [['approve', 'MMR-c1', '--revision', '1x', '--checks', '1'], 'invalid --revision: 1x'],
    [['return', 'MMR-c1', 'why'], 'return on a guidance change requires --revision'],
    [['decline', 'MMR-c1', 'why'], 'decline on a guidance change requires --revision'],
  ])('%j', async (argv, message) => {
    const before = await change();
    const { exitCode, stderr } = await run(...argv);
    expect({ exitCode, stderr }).toEqual({
      exitCode: 2,
      stderr: expect.stringContaining(message),
    });
    expect(stderr).toContain("'mimir get MMR-c1' prints it");
    expect(await change()).toEqual(before);
  });
});

test('approve takes only a change, and a change takes no --reason', async () => {
  const task = await run('approve', 'MMR-3');
  expect([task.exitCode, task.stderr]).toEqual([
    1,
    expect.stringContaining('MMR-3 is not a guidance change'),
  ]);
  const flagged = await run('decline', 'MMR-c1', 'x', '--reason', 'y', '--revision', '1');
  expect([flagged.exitCode, flagged.stderr]).toEqual([
    2,
    expect.stringContaining('--reason applies only to a delivery'),
  ]);
});

test('return and decline keep what they do on a task and a delivery, and take no revision there', async () => {
  for (const argv of [
    ['return', 'MMR-3', 'why', '--revision', '1'],
    ['decline', 'MMR-d1', 'finding', 'why', '--revision', '1'],
  ]) {
    const refused = await run(...argv);
    expect([refused.exitCode, refused.stderr]).toEqual([
      2,
      expect.stringContaining('--revision applies only to a guidance change'),
    ]);
  }
  await engine.start({ id: 'MMR-3' });
  await engine.submit({ id: 'MMR-3' });
  expect((await run('return', 'MMR-3', 'needs tests')).stdout).toContain('returned MMR-3');
  const { stdout } = await run('decline', 'MMR-d1', 'Retry it', 'Filed', '-f', 'json');
  expect(JSON.parse(stdout)).toMatchObject({
    declined: [{ finding: 'Retry it', reason: 'Filed' }],
  });
});
