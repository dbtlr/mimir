import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import { inapplicableUpdateFields } from '@mimir/core';

import { proseOrClear } from '../node-input';
import { parityBoard } from '../testing/fixture';
import type { ParityBoard } from '../testing/fixture';
import { runArgv } from '../testing/run';
import { foreignFields } from './update';

/** The flags core's update fields are spelled as; the rest derive as `--<kebab-key>`. */
const FLAG_OVERRIDES: Readonly<Record<string, readonly string[]>> = {
  description: ['desc', 'clear-desc'],
  externalRef: ['ref'],
  next: ['direction', 'clear-direction'],
  openEnded: ['open-ended', 'not-open-ended'],
};

const flagsOf = (field: string): readonly string[] =>
  FLAG_OVERRIDES[field] ?? [field.replaceAll(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)];

// A field core adds to the update vocabulary has no flag here until update owns or refuses it.
test.each(['artifact', 'project', 'seed'] as const)(
  'update refuses exactly the fields core says do not apply to a %s',
  (kind) => {
    const expected: string[] = inapplicableUpdateFields(kind).flatMap(flagsOf);
    const refused: string[] = foreignFields(kind);
    expect(refused).toEqual(expected);
  },
);

// Clearing long prose is its own flag; blank text is refused (ADR 0034 refinement).
describe('update clears direction and description explicitly', () => {
  let board: ParityBoard;
  let phase: string;
  beforeAll(async () => {
    board = await parityBoard();
  });
  beforeEach(async () => {
    phase = (await board.engine.create({ parent: 'MMR-1', title: 'Clearing', type: 'phase' })).id;
    await board.engine.update({ description: 'Phase prose.', id: phase, next: 'Hold this.' });
    await board.engine.updateProject({ description: 'About.', id: 'MMR', next: 'Project course.' });
    await board.engine.seedUpdate({ description: 'Seed prose.', id: 'MMR-s1' });
  });

  afterAll(async () => {
    await board.close();
  });
  const update = (...argv: string[]) => runArgv(board.app('MMR'), ['update', ...argv]);
  const nodeProse = async (id: string) =>
    board.engine.getNode({ facets: ['description', 'next'], id });

  test('--clear-direction and --clear-desc clear a container', async () => {
    expect((await update(phase, '--clear-direction', '--clear-desc')).exitCode).toBe(0);
    const read = await nodeProse(phase);
    expect(read.next).toBeUndefined();
    expect(read.description).toBeNull();
  });

  test('--clear-direction and --clear-desc clear a project', async () => {
    expect((await update('MMR', '--clear-direction', '--clear-desc')).exitCode).toBe(0);
    const read = await nodeProse('MMR');
    expect(read.next).toBeUndefined();
    expect(read.description).toBeNull();
  });

  test('--clear-desc clears a task and a seed', async () => {
    expect((await update('MMR-3', '--clear-desc')).exitCode).toBe(0);
    expect((await nodeProse('MMR-3')).description).toBeNull();
    expect((await update('MMR-s1', '--clear-desc')).exitCode).toBe(0);
    expect((await board.engine.getSeed({ content: true, id: 'MMR-s1' })).description).toBeNull();
  });

  test.each([
    ['--direction', 'x', '--clear-direction'],
    ['--desc', 'x', '--clear-desc'],
  ])('%s with its clear flag is a usage error', async (textFlag, text, clearFlag) => {
    const run = await update(phase, textFlag, text, clearFlag);
    expect(run.exitCode).toBe(2);
    expect(run.stderr).toContain(`at most one of ${textFlag} | ${clearFlag}`);
    const read = await nodeProse(phase);
    expect(read.next).toBe('Hold this.');
    expect(read.description).toBe('Phase prose.');
  });

  test.each([
    ['--direction', '--clear-direction'],
    ['--desc', '--clear-desc'],
  ])('blank %s is refused with a hint naming %s', async (textFlag, clearFlag) => {
    for (const blank of ['', '   ']) {
      for (const id of [phase, 'MMR']) {
        const run = await update(id, textFlag, blank);
        expect(run.exitCode).toBe(1);
        expect(run.stderr).toContain('cannot be blank');
        expect(run.stderr).toContain(clearFlag);
      }
    }
    expect((await update('MMR-s1', '--desc', '  ')).stderr).toContain('--clear-desc');
    const read = await nodeProse(phase);
    expect(read.next).toBe('Hold this.');
    expect(read.description).toBe('Phase prose.');
    expect((await nodeProse('MMR')).next).toBe('Project course.');
  });

  test('--clear-direction on a task is refused as --direction is', async () => {
    const clear = await update('MMR-3', '--clear-direction');
    const text = await update('MMR-3', '--direction', 'x');
    expect(clear.exitCode).toBe(text.exitCode);
    expect(clear.stderr).toContain('next applies only to phases and initiatives');
  });

  test('a blank --direction on a task gets the applicability error, not the blank refusal', async () => {
    const blank = await update('MMR-3', '--direction', '');
    expect(blank.stderr).toContain('next applies only to phases and initiatives');
    expect(blank.stderr).not.toContain('cannot be blank');
  });

  test('--clear-direction on a seed or an artifact is refused as --direction is', async () => {
    const seed = await update('MMR-s1', '--clear-direction');
    expect(seed.exitCode).toBe((await update('MMR-s1', '--direction', 'x')).exitCode);
    expect(seed.stderr).toContain("--clear-direction doesn't apply to a seed");
    const artifact = await update('MMR-a1', '--clear-desc');
    expect(artifact.exitCode).toBe((await update('MMR-a1', '--desc', 'x')).exitCode);
    expect(artifact.stderr).toContain("--clear-desc doesn't apply to an artifact");
  });
});

test('a clear flag sent false (an MCP caller) is not given', () => {
  expect(proseOrClear('New.', false, 'usage')).toBe('New.');
  expect(proseOrClear(undefined, false, 'usage')).toBeUndefined();
  expect(proseOrClear(undefined, true, 'usage')).toBeNull();
  expect(() => proseOrClear('New.', true, 'usage')).toThrow('usage');
});

// A flag not given leaves its field alone; only its own flag or its `--not-` pair changes it.
describe("update keeps a project's pin and brief switch unless a flag names them", () => {
  let board: ParityBoard;
  beforeAll(async () => {
    board = await parityBoard();
  });
  beforeEach(async () => {
    await board.engine.updateProject({ briefed: true, id: 'MMR', pinned: true });
  });
  afterAll(async () => {
    await board.close();
  });
  const update = (...argv: string[]) => runArgv(board.app('MMR'), ['update', 'MMR', ...argv]);
  const flags = async () => {
    const project = await board.engine.getNode({ id: 'MMR' });
    return { briefed: project.briefed, pinned: project.pinned };
  };
  const read = async (id: string) =>
    (await runArgv(board.app('MMR'), ['get', id, '-f', 'json'])).stdout;

  test.each([
    ['--name', 'Renamed'],
    ['--remote', 'git@example.com:mimir.git'],
    ['--direction', 'A new course.'],
    ['--desc', 'New prose.'],
  ])('%s keeps both on', async (flag, value) => {
    expect((await update(flag, value)).exitCode).toBe(0);
    expect(await flags()).toEqual({ briefed: true, pinned: true });
  });

  test.each([true, false])('--briefed leaves pinned %p as it was', async (pinned) => {
    await board.engine.updateProject({ briefed: false, id: 'MMR', pinned });
    expect((await update('--briefed')).exitCode).toBe(0);
    expect(await flags()).toEqual({ briefed: true, pinned });
  });

  test.each([true, false])('--pinned leaves briefed %p as it was', async (briefed) => {
    await board.engine.updateProject({ briefed, id: 'MMR', pinned: false });
    expect((await update('--pinned')).exitCode).toBe(0);
    expect(await flags()).toEqual({ briefed, pinned: true });
  });

  test.each([
    ['--pinned', '--not-pinned'],
    ['--briefed', '--not-briefed'],
  ])('%s with %s is a usage error', async (on, off) => {
    expect((await update(on, off)).exitCode).toBe(2);
    expect(await flags()).toEqual({ briefed: true, pinned: true });
  });

  // The `--no-` spelling names the flag as much as `--not-` does, so a task refuses it too.
  test.each(['--no-pinned', '--no-briefed'])('%s on a task is refused', async (flag) => {
    const run = await runArgv(board.app('MMR'), ['update', 'MMR-3', flag]);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${flag} doesn't apply to a task or container`);
  });

  describe('on a delivery or a decision', () => {
    beforeAll(async () => {
      await board.engine.deliveryCreate({ phase: 'MMR-2', title: 'Attempt' });
      await board.engine.decide({
        class: 'other',
        options: ['Here', 'There'],
        project: 'MMR',
        question: 'Where?',
        recommended: 1,
      });
    });
    test.each(['--no-pinned', '--no-briefed'])('%s refuses the whole update', async (flag) => {
      const delivery = await runArgv(board.app('MMR'), [
        'update',
        'MMR-d1',
        '--title',
        'Changed',
        flag,
      ]);
      expect(delivery.exitCode).toBe(2);
      expect(delivery.stderr).toContain(`${flag} doesn't apply to a delivery`);
      expect(await read('MMR-d1')).not.toContain('Changed');

      const decision = await runArgv(board.app('MMR'), [
        'update',
        'MMR-q1',
        '--task',
        'MMR-4',
        flag,
      ]);
      expect(decision.exitCode).toBe(1);
      expect(decision.stderr).toContain(`${flag} doesn't apply to a decision`);
      expect(await read('MMR-q1')).not.toContain('MMR-4');
    });
  });
});
