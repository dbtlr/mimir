/* oxlint-disable no-map-spread -- each fixture is an independent copy of valid data. */
import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import type { BriefPiece } from '@mimir/contract';

import { createProject } from './create';
import type { StoreExport } from './export';
import { archiveProject, unarchiveProject, updateProject } from './mutations';
import { bootPglite } from './store-postgres/testing';
import { backends, errorOf, withoutStamp } from './testing/conformance';
import type { Instance } from './testing/conformance';
import { documentSource } from './transfer-source';

beforeAll(bootPglite);

const PAGE_READ_AT = '2026-03-01T08:00:00.000Z';
const SAVED_AT = '2026-03-01T08:05:00.000Z';

function piece(title = 'Momentum', overrides: Partial<BriefPiece> = {}): BriefPiece {
  return {
    action_prompt: null,
    action_statement: null,
    brief: 'The work moved.',
    related_records: [],
    theme: 'momentum',
    title,
    ...overrides,
  };
}

describe.each(backends)('brief store ($name)', (backend) => {
  let instance: Instance;

  beforeEach(async () => {
    instance = await backend.make();
  });
  afterEach(async () => {
    await instance.close();
  });

  async function briefed(key: string): Promise<void> {
    await createProject(instance.store, { description: null, key, name: key });
    await updateProject(instance.store, key, { briefed: true });
  }

  function save(project: string, pieces: BriefPiece[], savedAt = SAVED_AT) {
    return instance.store.briefs.save({
      model: 'writer-1',
      pageReadAt: PAGE_READ_AT,
      pieces,
      project,
      savedAt,
    });
  }

  test('save, load, and latest return the brief in its serialized shape', async () => {
    await briefed('AAA');
    const saved = await save('AAA', [piece()]);
    expect(saved).toEqual({
      id: 'AAA-b1',
      model: 'writer-1',
      page_read_at: PAGE_READ_AT,
      pieces: [piece()],
      project_key: 'AAA',
      read_at: null,
      saved_at: SAVED_AT,
      seq: 1,
    });
    expect(await instance.store.briefs.load('AAA-b1')).toEqual(saved);
    expect(await instance.store.briefs.latest('AAA')).toEqual(saved);
    expect(await instance.store.briefs.load('AAA-b2')).toBeNull();
    expect(await instance.store.briefs.latest('NOPE')).toBeNull();
  });

  test('ids count per project and latest is the highest seq', async () => {
    await briefed('AAA');
    await briefed('BBB');
    expect((await save('AAA', [piece()])).id).toBe('AAA-b1');
    expect((await save('AAA', [piece('Two')])).id).toBe('AAA-b2');
    expect((await save('BBB', [piece()])).id).toBe('BBB-b1');
    expect((await instance.store.briefs.latest('AAA'))?.id).toBe('AAA-b2');
  });

  test('a save stamps its own instant when none is given', async () => {
    await briefed('AAA');
    const before = new Date().toISOString();
    const saved = await instance.store.briefs.save({
      model: 'writer-1',
      pageReadAt: '2000-01-01T00:00:00.000Z',
      pieces: [piece()],
      project: 'AAA',
    });
    expect(saved.saved_at >= before).toBe(true);
  });

  test('a brief with no pieces is saved already read', async () => {
    await briefed('AAA');
    const saved = await save('AAA', []);
    expect(saved.pieces).toEqual([]);
    expect(saved.read_at).toBe(SAVED_AT);
  });

  test('a save refuses in order: unknown, archived, switch off, page time, exhausted counter', async () => {
    const missing = await errorOf(save('NOPE', [piece()]));
    expect(missing.code).toBe('not_found');

    await createProject(instance.store, { description: null, key: 'OFF', name: 'Off' });
    const off = await errorOf(save('OFF', [piece()]));
    expect(off.code).toBe('conflict');
    expect(off.message).toContain('brief');

    // Archived wins over the switch being off.
    await archiveProject(instance.store, 'OFF');
    const archived = await errorOf(save('OFF', [piece()]));
    expect(archived.code).toBe('conflict');
    expect(archived.message).toContain('archived');

    // A page time after the save wins over nothing else here, and is a validation.
    await briefed('AAA');
    const future = await errorOf(
      instance.store.briefs.save({
        model: 'writer-1',
        pageReadAt: '2026-03-01T08:06:00.000Z',
        pieces: [piece()],
        project: 'AAA',
        savedAt: SAVED_AT,
      }),
    );
    expect(future.code).toBe('validation');
    // The unsaved attempts leave no trace: the first id is still b1.
    expect((await save('AAA', [piece()])).id).toBe('AAA-b1');
  });

  test('an exhausted counter is a validation refusal and the page-time check comes first', async () => {
    await briefed('AAA');
    await instance.store.import(
      documentSource({
        ...(await instance.store.export()),
        projects: (await instance.store.export()).projects.map((p) => ({
          ...p,
          counters: { ...p.counters, brief: 2147483647 },
        })),
      }),
      { dryRun: false, mode: 'resume' },
    );
    const exhausted = await errorOf(save('AAA', [piece()]));
    expect(exhausted.code).toBe('validation');
    expect(exhausted.message).toContain('exhausted');
    const both = await errorOf(
      instance.store.briefs.save({
        model: 'writer-1',
        pageReadAt: '2026-03-01T08:06:00.000Z',
        pieces: [piece()],
        project: 'AAA',
        savedAt: SAVED_AT,
      }),
    );
    expect(both.message).not.toContain('exhausted');
  });

  test('the inbox holds each project latest brief with pieces, while unread', async () => {
    await briefed('AAA');
    await save('AAA', [piece('Old')], '2026-03-01T08:00:01.000Z');
    await save('AAA', [piece('New')], '2026-03-01T08:00:02.000Z');
    const inbox = await instance.store.briefs.inbox();
    expect(inbox.map((b) => b.id)).toEqual(['AAA-b2']);
  });

  test('an empty brief does not displace an unread one', async () => {
    await briefed('AAA');
    await save('AAA', [piece('Unread')], '2026-03-01T08:00:01.000Z');
    await save('AAA', [], '2026-03-01T08:00:02.000Z');
    expect((await instance.store.briefs.latest('AAA'))?.id).toBe('AAA-b2');
    expect((await instance.store.briefs.inbox()).map((b) => b.id)).toEqual(['AAA-b1']);
  });

  test('a read latest brief hides the project, even when an older one is unread', async () => {
    await briefed('AAA');
    await save('AAA', [piece('Old')], '2026-03-01T08:00:01.000Z');
    await save('AAA', [piece('New')], '2026-03-01T08:00:02.000Z');
    await instance.store.briefs.markRead('AAA-b2');
    expect(await instance.store.briefs.inbox()).toEqual([]);
  });

  test('the inbox lists newest saved first across projects, ties by id', async () => {
    await briefed('AAA');
    await briefed('BBB');
    await briefed('CCC');
    await save('AAA', [piece()], '2026-03-01T08:00:01.000Z');
    await save('BBB', [piece()], '2026-03-01T08:00:03.000Z');
    await save('CCC', [piece()], '2026-03-01T08:00:03.000Z');
    expect((await instance.store.briefs.inbox()).map((b) => b.id)).toEqual([
      'BBB-b1',
      'CCC-b1',
      'AAA-b1',
    ]);
  });

  test('an archived project leaves the inbox and returns with unarchive', async () => {
    await briefed('AAA');
    await save('AAA', [piece()]);
    await archiveProject(instance.store, 'AAA');
    expect(await instance.store.briefs.inbox()).toEqual([]);
    await unarchiveProject(instance.store, 'AAA');
    expect((await instance.store.briefs.inbox()).map((b) => b.id)).toEqual(['AAA-b1']);
  });

  test('turning the switch off keeps an unread brief in the inbox', async () => {
    await briefed('AAA');
    await save('AAA', [piece()]);
    await updateProject(instance.store, 'AAA', { briefed: false });
    expect((await instance.store.briefs.inbox()).map((b) => b.id)).toEqual(['AAA-b1']);
  });

  test('markRead sets the mark once and a second call changes nothing', async () => {
    await briefed('AAA');
    await save('AAA', [piece()]);
    const first = await instance.store.briefs.markRead('AAA-b1', '2026-03-02T00:00:00.000Z');
    expect(first.read_at).toBe('2026-03-02T00:00:00.000Z');
    const second = await instance.store.briefs.markRead('AAA-b1', '2026-03-03T00:00:00.000Z');
    expect(second).toEqual(first);
    expect(await instance.store.briefs.load('AAA-b1')).toEqual(first);
    expect(await instance.store.briefs.inbox()).toEqual([]);
  });

  test('markRead on an empty brief changes nothing, and an unknown id is not found', async () => {
    await briefed('AAA');
    const empty = await save('AAA', []);
    expect(await instance.store.briefs.markRead(empty.id, '2026-03-09T00:00:00.000Z')).toEqual(
      empty,
    );
    expect((await errorOf(instance.store.briefs.markRead('AAA-b9'))).code).toBe('not_found');
  });

  test('markRead refuses while the project is archived, read or not', async () => {
    await briefed('AAA');
    await save('AAA', [piece()]);
    await save('AAA', []);
    await archiveProject(instance.store, 'AAA');
    expect((await errorOf(instance.store.briefs.markRead('AAA-b1'))).code).toBe('conflict');
    expect((await errorOf(instance.store.briefs.markRead('AAA-b2'))).code).toBe('conflict');
  });

  test('saving and reading a brief leave last activity and updated_at alone', async () => {
    await briefed('AAA');
    const before = {
      activity: await instance.store.loadProjectActivity(['AAA']),
      project: await instance.store.transact((w) => w.loadProject('AAA')),
    };
    await Bun.sleep(5);
    await save('AAA', [piece()], new Date().toISOString());
    await instance.store.briefs.markRead('AAA-b1');
    expect(await instance.store.loadProjectActivity(['AAA'])).toEqual(before.activity);
    expect(await instance.store.transact((w) => w.loadProject('AAA'))).toEqual(before.project);
  });

  async function seeded(): Promise<StoreExport> {
    await briefed('BBB');
    await briefed('AAA');
    await save('BBB', [piece('B one')], '2026-03-01T08:00:01.000Z');
    await save('AAA', [piece('A one', { action_prompt: 'Do it', action_statement: 'Do' })]);
    await save('AAA', []);
    await instance.store.briefs.markRead('AAA-b1', '2026-03-02T00:00:00.000Z');
    return instance.store.export();
  }

  test('export carries briefs in project then seq order and the counter', async () => {
    const document = await seeded();
    expect(document.schema_version).toBe(17);
    expect(document.briefs.map((b) => b.id)).toEqual(['AAA-b1', 'AAA-b2', 'BBB-b1']);
    expect(document.projects.map((p) => [p.key, p.counters.brief])).toEqual([
      ['AAA', 2],
      ['BBB', 1],
    ]);
  });

  test('a round trip preserves briefs and the allocator', async () => {
    const document = await seeded();
    const target = await backend.make();
    try {
      await target.store.import(documentSource(document), { dryRun: false, mode: 'fresh' });
      expect(withoutStamp(await target.store.export())).toEqual(withoutStamp(document));
      const next = await target.store.briefs.save({
        model: 'writer-1',
        pageReadAt: PAGE_READ_AT,
        pieces: [piece()],
        project: 'AAA',
        savedAt: SAVED_AT,
      });
      expect(next.id).toBe('AAA-b3');
      // Importing again changes nothing.
      const again = await target.store.import(documentSource(document), {
        dryRun: false,
        mode: 'resume',
      });
      expect(again.created).toBe(0);
    } finally {
      await target.close();
    }
  });

  test('a version-16 document imports with no briefs and a zero counter', async () => {
    const document = await seeded();
    const { briefs: _briefs, ...rest } = document;
    const old = {
      ...rest,
      projects: document.projects.map(({ counters: { brief: _b, ...counters }, ...p }) => ({
        ...p,
        counters,
      })),
      schema_version: 16,
    };
    const target = await backend.make();
    try {
      await target.store.import(documentSource(old), { dryRun: false, mode: 'fresh' });
      const after = await target.store.export();
      expect(after.briefs).toEqual([]);
      expect(after.projects.every((p) => p.counters.brief === 0)).toBe(true);
    } finally {
      await target.close();
    }
  });

  const faulty: [string, (b: StoreExport['briefs'][number]) => unknown][] = [
    ['an unknown theme', (b) => ({ ...b, pieces: [{ ...b.pieces[0], theme: 'mood' }] })],
    [
      'more than four pieces',
      (b) => ({ ...b, pieces: Array.from({ length: 5 }, () => b.pieces[0]) }),
    ],
    ['one action field set', (b) => ({ ...b, pieces: [{ ...b.pieces[0], action_prompt: 'x' }] })],
    ['a read mark on no pieces', (b) => ({ ...b, pieces: [], read_at: null })],
    ['a missing project', (b) => ({ ...b, id: 'ZZZ-b1', project_key: 'ZZZ' })],
    ['a wrong field type', (b) => ({ ...b, seq: '1' })],
    ['an identity that disagrees with its seq', (b) => ({ ...b, id: 'BBB-b2' })],
    ['an identity that disagrees with its project', (b) => ({ ...b, id: 'AAA-b1' })],
    ['a blank model', (b) => ({ ...b, model: ' ' })],
    ['a page time of yesterday', (b) => ({ ...b, page_read_at: 'yesterday' })],
    [
      'a page time with an offset',
      (b) => ({ ...b, page_read_at: '2026-03-01T08:00:00.000+02:00' }),
    ],
    ['a saved time that is not canonical', (b) => ({ ...b, saved_at: '2026-03-01 08:05:00' })],
    ['an empty read mark', (b) => ({ ...b, read_at: '' })],
    ['a page time after its save', (b) => ({ ...b, page_read_at: '2999-01-01T00:00:00.000Z' })],
  ];
  test.each(faulty)('import refuses %s', async (_name, break_) => {
    const document = await seeded();
    const first = document.briefs.find((b) => b.id === 'BBB-b1');
    if (first === undefined) {
      throw new Error('fixture');
    }
    const target = await backend.make();
    try {
      const bad = { ...document, briefs: [break_(first)] };
      const error = await errorOf(
        target.store.import(documentSource(bad), { dryRun: false, mode: 'fresh' }),
      );
      expect(error.code).toBe('validation');
    } finally {
      await target.close();
    }
  });

  test('import refuses a duplicate brief id', async () => {
    const document = await seeded();
    const target = await backend.make();
    try {
      const error = await errorOf(
        target.store.import(
          documentSource({
            ...document,
            briefs: [...document.briefs, ...document.briefs.slice(0, 1)],
          }),
          { dryRun: false, mode: 'fresh' },
        ),
      );
      expect(error.code).toBe('validation');
    } finally {
      await target.close();
    }
  });

  test('a counter below the highest carried brief still allocates after that brief', async () => {
    const document = await seeded();
    const behind = {
      ...document,
      projects: document.projects.map((p) => ({ ...p, counters: { ...p.counters, brief: 0 } })),
    };
    const target = await backend.make();
    try {
      await target.store.import(documentSource(behind), { dryRun: false, mode: 'fresh' });
      const next = await target.store.briefs.save({
        model: 'writer-1',
        pageReadAt: PAGE_READ_AT,
        pieces: [piece()],
        project: 'AAA',
        savedAt: SAVED_AT,
      });
      expect(next.id).toBe('AAA-b3');
    } finally {
      await target.close();
    }
  });

  test('the inbox breaks a saved-time tie by id, whatever order the briefs were saved in', async () => {
    await briefed('CCC');
    await briefed('BBB');
    await save('CCC', [piece()], SAVED_AT);
    await save('BBB', [piece()], SAVED_AT);
    expect((await instance.store.briefs.inbox()).map((b) => b.id)).toEqual(['BBB-b1', 'CCC-b1']);
  });

  test('a page time equal to the save instant is accepted, and one that is not canonical is refused', async () => {
    await briefed('AAA');
    const equal = await instance.store.briefs.save({
      model: 'writer-1',
      pageReadAt: SAVED_AT,
      pieces: [piece()],
      project: 'AAA',
      savedAt: SAVED_AT,
    });
    expect(equal.page_read_at).toBe(SAVED_AT);
    const extended = await errorOf(
      instance.store.briefs.save({
        model: 'writer-1',
        pageReadAt: '+010000-01-01T00:00:00.000Z',
        pieces: [piece()],
        project: 'AAA',
        savedAt: '+020000-01-01T00:00:00.000Z',
      }),
    );
    expect(extended.code).toBe('validation');
  });
});
