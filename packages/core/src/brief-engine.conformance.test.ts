import { beforeAll, describe, expect, test } from 'bun:test';

import type { BriefPiece } from '@mimir/contract';

import { createInitiative, createProject, createTask } from './create';
import { LocalEngine } from './engine';
import { archiveProject, updateProject } from './mutations';
import { bootPglite } from './store-postgres/testing';
import { backends, errorOf } from './testing/conformance';

beforeAll(bootPglite);

const PAGE_READ_AT = new Date('2020-03-01T08:00:00.000Z');

function piece(task: string, overrides: Partial<BriefPiece> = {}): BriefPiece {
  return {
    action_prompt: null,
    action_statement: null,
    brief: 'The work moved.',
    related_records: [task],
    theme: 'momentum',
    title: 'Momentum',
    ...overrides,
  };
}

describe.each(backends)('brief engine ($name)', (backend) => {
  async function fixture() {
    const f = await backend.make();
    const engine = new LocalEngine(f.store);
    await createProject(f.store, { key: 'AAA', name: 'Alpha' });
    await updateProject(f.store, 'AAA', { briefed: true });
    await createProject(f.store, { key: 'OFF', name: 'Switched off' });
    const initiative = await createInitiative(f.store, { projectId: 'AAA', title: 'Plan' });
    const task = await createTask(f.store, { parentId: initiative.id, title: 'Build' });
    const save = (project: string, brief: { project: string; pieces: BriefPiece[] }) =>
      engine.saveBrief({ brief, model: 'writer-1', page_read_at: PAGE_READ_AT, project });
    return { engine, f, save, task: task.id };
  }

  test('a valid save reads back by id and as the latest, then marks read through the inbox', async () => {
    const { engine, f, save, task } = await fixture();
    try {
      expect(await engine.latestBrief({ project: 'AAA' })).toBeNull();
      const saved = await save('AAA', { pieces: [piece(task)], project: 'AAA' });
      expect(saved.id).toBe('AAA-b1');
      expect(saved.page_read_at).toEqual(PAGE_READ_AT);
      expect(saved.read_at).toBeNull();
      expect(await engine.getBrief({ id: 'AAA-b1' })).toEqual(saved);
      expect(await engine.latestBrief({ project: 'AAA' })).toEqual(saved);
      expect(await engine.console.briefInbox({})).toEqual([saved]);
      const read = await engine.markBriefRead({ id: 'AAA-b1' });
      expect(read.read_at).toBeInstanceOf(Date);
      expect(await engine.console.briefInbox({})).toEqual([]);
    } finally {
      await f.close();
    }
  });

  test('reads refuse what is absent: a malformed id, a missing brief, an unknown or archived project', async () => {
    const { engine, f, save, task } = await fixture();
    try {
      await save('AAA', { pieces: [piece(task)], project: 'AAA' });
      expect((await errorOf(engine.getBrief({ id: 'AAA-7' }))).code).toBe('validation');
      expect(await errorOf(engine.getBrief({ id: 'AAA-b9' }))).toMatchObject({
        code: 'not_found',
        message: "AAA-b9 doesn't exist",
      });
      expect((await errorOf(engine.latestBrief({ project: 'NOPE' }))).code).toBe('not_found');
      await archiveProject(f.store, 'AAA');
      expect((await errorOf(engine.getBrief({ id: 'AAA-b1' }))).code).toBe('not_found');
      expect((await errorOf(engine.latestBrief({ project: 'AAA' }))).code).toBe('not_found');
    } finally {
      await f.close();
    }
  });

  test('a save refuses in order: unknown, archived, switched off, then content', async () => {
    const { engine, f, save, task } = await fixture();
    try {
      const bad = { pieces: [piece(task, { title: '' })], project: 'AAA' };
      expect((await errorOf(save('NOPE', bad))).code).toBe('not_found');
      expect((await errorOf(save('OFF', bad))).code).toBe('conflict');
      await archiveProject(f.store, 'AAA');
      expect((await errorOf(save('AAA', bad))).code).toBe('conflict');
      expect(await engine.console.briefInbox({})).toEqual([]);
    } finally {
      await f.close();
    }
  });

  test('a bad theme is refused by the refusal order, not before it', async () => {
    const { engine, f, save, task } = await fixture();
    try {
      const badTheme = { pieces: [piece(task, { theme: 'mood' as never })], project: 'AAA' };
      expect((await errorOf(save('NOPE', badTheme))).code).toBe('not_found');
      expect((await errorOf(save('OFF', badTheme))).code).toBe('conflict');
      const error = await errorOf(save('AAA', badTheme));
      expect(error.code).toBe('validation');
      expect(error.message).toContain('(theme_unknown)');
      await archiveProject(f.store, 'AAA');
      expect((await errorOf(save('AAA', badTheme))).code).toBe('conflict');
      expect(await engine.console.briefInbox({})).toEqual([]);
    } finally {
      await f.close();
    }
  });

  test('one validation refusal lists a future page time, a blank model, and the content failures', async () => {
    const { engine, f, task } = await fixture();
    try {
      const error = await errorOf(
        engine.saveBrief({
          brief: { pieces: [piece(task, { title: '' })], project: 'AAA' },
          model: '  ',
          page_read_at: new Date('2999-01-01T00:00:00.000Z'),
          project: 'AAA',
        }),
      );
      expect(error.code).toBe('validation');
      expect(error.message).toContain('model');
      expect(error.message).toContain('page time');
      expect(error.message).toContain('(title_blank)');
      expect(await engine.latestBrief({ project: 'AAA' })).toBeNull();
      // A page time the store would also refuse is still listed beside the content failures.
      const outOfRange = await errorOf(
        engine.saveBrief({
          brief: { pieces: [piece(task, { title: '' })], project: 'AAA' },
          model: 'writer',
          page_read_at: new Date('+010000-01-01T00:00:00.000Z'),
          project: 'AAA',
        }),
      );
      expect(outOfRange.code).toBe('validation');
      expect(outOfRange.message).toContain('page time');
      expect(outOfRange.message).toContain('(title_blank)');
    } finally {
      await f.close();
    }
  });

  test('a brief refusal echoes the id as given', async () => {
    const { engine, f } = await fixture();
    try {
      const id = 'AAA-b99999999999999999999999';
      expect((await errorOf(engine.markBriefRead({ id }))).message).toBe(`${id} doesn't exist`);
      expect((await errorOf(engine.getBrief({ id }))).message).toBe(`${id} doesn't exist`);
    } finally {
      await f.close();
    }
  });

  test('a save lists every failure in one validation refusal, project_mismatch included', async () => {
    const { f, save, task } = await fixture();
    try {
      const error = await errorOf(
        save('AAA', {
          pieces: [
            piece(task, { title: '' }),
            piece(task, { brief: '', related_records: ['AAA-b1'] }),
          ],
          project: 'OFF',
        }),
      );
      expect(error.code).toBe('validation');
      for (const code of [
        'project_mismatch',
        'title_blank',
        'brief_blank',
        'related_record_not_citable',
      ]) {
        expect(error.message).toContain(`(${code})`);
      }
      expect(error.message).toContain('piece 2:');
    } finally {
      await f.close();
    }
  });

  test('a verb that cannot act on a brief refuses its id as a behavioral error', async () => {
    const { engine, f, save, task } = await fixture();
    try {
      await save('AAA', { pieces: [piece(task)], project: 'AAA' });
      const error = await errorOf(engine.done({ id: 'AAA-b1' }));
      expect(error.code).toBe('validation');
      expect(error.message).toBe('AAA-b1 is a brief');
    } finally {
      await f.close();
    }
  });

  test('a page time after the save is a validation refusal that saves nothing', async () => {
    const { engine, f, task } = await fixture();
    try {
      const error = await errorOf(
        engine.saveBrief({
          brief: { pieces: [piece(task)], project: 'AAA' },
          model: 'writer-1',
          page_read_at: new Date('2999-01-01T00:00:00.000Z'),
          project: 'AAA',
        }),
      );
      expect(error.code).toBe('validation');
      expect(await engine.latestBrief({ project: 'AAA' })).toBeNull();
    } finally {
      await f.close();
    }
  });
});
