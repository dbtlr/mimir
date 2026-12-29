import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import type { WorkflowProgressRecord } from '@mimir/contract';

import { createAccessGrantStore } from '../access-grants';
import { LocalEngine } from '../engine';
import type { StoreExport } from '../export';
import type { Store } from '../store';
import { bootPglite } from '../store-postgres/testing';
import { sqliteDialect } from '../store-sqlite/dialect';
import { backends, errorOf, refusalOf, sqliteInstance, withoutStamp } from '../testing/conformance';
import type { Instance } from '../testing/conformance';
import { saveWorkflowAsRead, workflowDraft } from '../testing/workflow';
import { enableWorkflowForTest } from '../testing/workflow-activation';
import { documentSource } from '../transfer-source';
import { parseTransferDocument } from '../transfer-validate';

/*
 * The progress of a task and a delivery where the database decides: each backend's columns,
 * keys and references, and the same rows through export and import.
 */

beforeAll(bootPglite);

const fresh = { dryRun: false, mode: 'fresh' } as const;
const resume = { dryRun: false, mode: 'resume' } as const;

type Entry = Omit<WorkflowProgressRecord, 'caller'>;

/** An entry with a value in every field, holding text a store must not tidy. */
const entry = (more: Partial<Entry> = {}): Entry => ({
  at: '2026-12-29T09:00:00.000Z',
  attempt: 'thread 7',
  id: 'PRG-3',
  instructions: '  Check the phone.\n\n— “quoted”, 日本 🙂\n',
  model: 'claude-opus-5-6',
  next: 'Read the findings.\n',
  number: 1,
  project: 'PRG',
  provider: 'claudeAgent',
  reason: '',
  request_digest: 'sha256:1',
  request_id: 'request 1',
  result: 'PRG-a1',
  role: 'reviewer',
  settings_revision: 1,
  skill: 'acme:review',
  state: 'started',
  step: 'review',
  work_revision: 'c249c2ca6',
  ...more,
});

/** An entry with nothing in any field that may be null. */
const bare = (more: Partial<Entry> = {}): Entry =>
  entry({
    attempt: null,
    instructions: null,
    model: null,
    provider: null,
    reason: null,
    result: null,
    role: null,
    settings_revision: 0,
    skill: null,
    ...more,
  });

/** PRG-3 and PRG-4 in PRG-d1, with two revisions of the settings, and a second project. */
async function seed(store: Store): Promise<void> {
  const engine = new LocalEngine(store.withCaller('console'));
  await engine.create({ key: 'PRG', name: 'Progress', type: 'project' });
  await engine.create({ key: 'OTH', name: 'Other', type: 'project' });
  await engine.create({ parent: 'PRG', title: 'Plan', type: 'initiative' });
  await engine.create({ parent: 'PRG-1', title: 'Phase', type: 'phase' });
  await engine.create({ parent: 'PRG-2', title: 'A', type: 'task' });
  await engine.create({ parent: 'PRG-2', title: 'B', type: 'task' });
  await engine.deliveryCreate({ phase: 'PRG-2', tasks: ['PRG-3', 'PRG-4'], title: 'Both' });
  await saveWorkflowAsRead(engine, 'PRG');
  const second = workflowDraft();
  second.steps.review.skill = null;
  await saveWorkflowAsRead(engine, 'PRG', second);
}

const record = (store: Store, input: Entry) => store.transact((w) => w.insertProgress(input));
const history = (store: Store, id: string) => store.readAgreements((r) => r.progressHistory(id));

describe.each(backends)('workflow progress ($name)', ({ make }) => {
  let board: Instance;
  beforeAll(async () => {
    board = await make();
    await seed(board.store);
  });
  afterAll(() => board.close());

  test('each task and delivery keeps its own entries, oldest first, exactly as recorded', async () => {
    const phone = board.store.withCaller('device:phone');
    const remote = board.store.withCaller('grant:remote');
    const first = await record(phone, entry());
    expect(first).toEqual({ ...entry(), caller: 'device:phone' });
    const second = await record(remote, bare({ number: 2, request_id: 'request 2' }));
    // Its own numbers and its own request names.
    // A caller in the input is not taken: only the host's own word names one.
    const forged = { ...bare({ id: 'PRG-4' }), caller: 'console' };
    const other = await record(phone, forged);
    expect(other).toEqual({ ...forged, caller: 'device:phone' });
    const shared = await record(phone, entry({ id: 'PRG-d1', role: 'judge' }));
    expect(second).toEqual({
      ...bare({ number: 2, request_id: 'request 2' }),
      caller: 'grant:remote',
    });
    expect(await history(board.store, 'PRG-3')).toEqual([first, second]);
    expect(await history(board.store, 'PRG-4')).toEqual([other]);
    expect(await history(board.store, 'PRG-d1')).toEqual([shared]);
    expect(await history(board.store, 'PRG-2')).toEqual([]);
  });

  test('a write over progress that moved on is refused, and what its transaction wrote goes with it', async () => {
    const own = await make();
    try {
      await seed(own.store);
      const phone = own.store.withCaller('device:phone');
      const first = await record(phone, entry());
      const pair = (last: Entry) =>
        phone.transact(async (w) => {
          await w.insertProgress(bare({ number: 2, request_id: 'request 2' }));
          return w.insertProgress(last);
        });
      expect(await errorOf(pair(bare({ number: 2, request_id: 'request 3' })))).toMatchObject({
        code: 'conflict',
        message: 'PRG-3 has 2 progress entries, so the next is 3, not 2',
      });
      // The same request again is not a second entry, whatever number it states.
      expect(await errorOf(pair(bare({ number: 3 })))).toMatchObject({
        code: 'conflict',
        message: 'PRG-3 already has a progress entry for the request request 1',
      });
      expect(await history(own.store, 'PRG-3')).toEqual([first]);
      // The keys hold without the checks above them.
      for (const more of [{ request_id: 'request 4' }, { number: 4 }]) {
        const { id: task, ...row } = { ...entry(more), caller: 'console' };
        const inserted = own.db
          .insertInto('workflow_progress')
          .values({ ...row, delivery: null, task })
          .execute();
        const refused = await inserted.catch((error: unknown) => error);
        expect(String(refused).toLowerCase()).toContain('unique constraint');
      }
    } finally {
      await own.close();
    }
  });

  test('progress and the settings a step uses are read in one snapshot, by revision', async () => {
    const read = (project: string, revision?: number) =>
      board.store.readAgreements((r) => r.progressWorkflow(project, revision));
    expect(await read('PRG')).toMatchObject({ enabled: false, latest: 2, shown: { revision: 2 } });
    expect(await read('PRG', 1)).toMatchObject({
      latest: 2,
      shown: { revision: 1, settings: workflowDraft() },
    });
    expect(await read('PRG', 0)).toMatchObject({ latest: 2, shown: undefined });
    // Inside a write, as that transaction leaves it.
    await board.store.withCaller('console').transact(async (w) => {
      expect((await w.progressWorkflow('PRG', 1)).shown?.revision).toBe(1);
      expect(await w.progressHistory('PRG-2')).toEqual([]);
    });
  });
});

describe.each(backends)('workflow progress in a transfer ($name)', ({ make }) => {
  let from: Instance;
  let onto: Instance;
  beforeAll(async () => {
    from = await make();
    onto = await make();
    await seed(from.store);
    await enableWorkflowForTest(from.db, 'PRG');
    const phone = from.store.withCaller('device:phone');
    // Ten entries and more, so an order by number as text would differ.
    for (let number = 1; number <= 11; number += 1) {
      await record(phone, entry({ number, request_id: `request ${String(number)}` }));
    }
    await record(from.store.withCaller('agent-run'), bare({ id: 'PRG-d1' }));
    await record(from.store.withCaller('console'), bare({ id: 'PRG-4' }));
  });
  afterAll(async () => {
    await from.close();
    await onto.close();
  });

  test('every entry survives export and import, a resume finds them there, and the next follows them', async () => {
    const document = await from.store.export();
    expect(document.workflow_progress.map((row) => [row.id, row.number])).toEqual([
      ...Array.from({ length: 11 }, (_, index) => ['PRG-3', index + 1]),
      ['PRG-4', 1],
      ['PRG-d1', 1],
    ]);
    const preview = { dryRun: true, mode: 'fresh' } as const;
    expect(await onto.store.import(documentSource(document), preview)).toMatchObject({
      applied: false,
    });
    expect((await onto.store.export()).workflow_progress).toEqual([]);

    await onto.store.import(documentSource(document), fresh);
    expect(withoutStamp(await onto.store.export())).toEqual(withoutStamp(document));
    for (const id of ['PRG-3', 'PRG-4', 'PRG-d1']) {
      expect(await history(onto.store, id)).toEqual(await history(from.store, id));
    }
    // The workflow was on where the document came from.
    const settings = await onto.store.readAgreements((r) => r.progressWorkflow('PRG'));
    expect(settings).toMatchObject({ enabled: false, latest: 2 });

    const shuffled = { ...document, workflow_progress: document.workflow_progress.toReversed() };
    expect(await onto.store.import(documentSource(shuffled), resume)).toMatchObject({ created: 0 });
    expect((await history(onto.store, 'PRG-3')).length).toBe(11);

    const laptop = onto.store.withCaller('device:laptop');
    const again = await errorOf(record(laptop, entry({ number: 12, request_id: 'request 11' })));
    expect(again.code).toBe('conflict');
    const next = await record(laptop, entry({ number: 12, request_id: 'request 12' }));
    expect((await history(onto.store, 'PRG-3')).at(-1)).toEqual(next);
    // The target has moved on, so the same document no longer resumes onto it.
    expect(await refusalOf(onto.store.import(documentSource(document), resume))).toContain(
      'PRG already exists and differs',
    );
  });
});

/* What an import reads and refuses is JavaScript's; its faults are rows of workflow/progress.test.ts. */
describe('an import of progress', () => {
  let from: Instance;
  let document: StoreExport;
  beforeAll(async () => {
    from = await sqliteInstance();
    await seed(from.store);
    await record(from.store.withCaller('grant:remote'), entry());
    document = await from.store.export();
  });
  afterAll(() => from.close());

  test('of version 27 or older leaves every task and delivery with none', async () => {
    const { workflow_progress: _progress, ...older } = document;
    for (const schema_version of [26, 27]) {
      // Whatever a document of that version holds under the name is not read.
      for (const stated of [older, { ...older, workflow_progress: 'x' }]) {
        const parsed = parseTransferDocument({ ...stated, schema_version });
        expect(parsed).toEqual({ ...document, workflow_progress: [] });
      }
    }
    expect(() => parseTransferDocument(older)).toThrow('workflow_progress');
    const onto = await sqliteInstance();
    try {
      await onto.store.import(documentSource({ ...older, schema_version: 27 }), fresh);
      expect(await history(onto.store, 'PRG-3')).toEqual([]);
      // Nor does a resume add them to a project it finds without them.
      expect(await refusalOf(onto.store.import(documentSource(document), resume))).toContain(
        'PRG already exists and differs',
      );
    } finally {
      await onto.close();
    }
  });

  test('refuses an entry of another shape, and progress that breaks its rules', () => {
    const [row] = document.workflow_progress;
    const { next: _next, ...short } = { ...row };
    for (const [more, message] of [
      [short, 'workflow_progress.0.next'],
      [{ ...row, state: 'done' }, 'workflow_progress.0.state'],
      [{ ...row, extra: 1 }, 'workflow_progress.0'],
      [{ ...row, id: 'PRG-9' }, 'PRG-9 progress 1 PRG-9 is not a task or a delivery in PRG'],
      [{ ...row, next: 'cut \ud83d' }, 'workflow_progress PRG-3 next contains half a character'],
    ] as const) {
      expect(() => parseTransferDocument({ ...document, workflow_progress: [more] })).toThrow(
        message,
      );
    }
  });

  test('refuses progress a grant recorded when this host has a grant of that name', async () => {
    const onto = await sqliteInstance();
    try {
      const own = new LocalEngine(onto.store);
      await own.create({ key: 'OWN', name: 'Own', type: 'project' });
      await createAccessGrantStore({ db: onto.db, dialect: sqliteDialect }).create({
        access: 'read',
        name: 'remote',
        projects: ['OWN'],
      });
      expect(await refusalOf(onto.store.import(documentSource(document), fresh))).toContain(
        'a grant whose name this host already holds: remote',
      );
    } finally {
      await onto.close();
    }
  });
});

/* Who may write and what an entry may name is JavaScript's, so one backend proves it. */
describe('a progress write', () => {
  let board: Instance;
  beforeAll(async () => {
    board = await sqliteInstance();
    await seed(board.store);
    const engine = new LocalEngine(board.store.withCaller('console'));
    await engine.create({ key: 'OLD', name: 'Closed', type: 'project' });
    await engine.create({ parent: 'OLD', title: 'Plan', type: 'initiative' });
    await engine.create({ parent: 'OLD-1', title: 'A', type: 'task' });
    await engine.archive({ id: 'OLD' });
  });
  afterAll(() => board.close());

  test('without a caller is refused', async () => {
    expect(await errorOf(record(board.store, entry()))).toMatchObject({
      code: 'validation',
      message: 'only a client the host has named can record progress',
    });
    expect(await history(board.store, 'PRG-3')).toEqual([]);
  });

  test.each<[string, Partial<Entry>, string]>([
    ['a gap in the numbers', { number: 2 }, 'the next is 1, not 2'],
    ['a phase', { id: 'PRG-2' }, 'PRG-2 is not a task or a delivery in PRG'],
    ['a missing task', { id: 'PRG-9' }, 'PRG-9 is not a task or a delivery in PRG'],
    ['a missing delivery', { id: 'PRG-d9' }, 'PRG-d9 is not a task or a delivery in PRG'],
    ['another project’s task', { project: 'OTH' }, 'PRG-3 is not a task or a delivery in OTH'],
    ['another kind of record', { id: 'PRG-s1' }, 'progress belongs to a task or a delivery'],
    ['settings never saved', { settings_revision: 3 }, 'PRG has no revision 3'],
    ['a loose instant', { at: '2026-12-29T09:00:00Z' }, 'at'],
    ['a blank request', { request_id: ' ' }, 'request_id is blank'],
    ['a blank digest', { request_digest: '' }, 'request_digest is blank'],
    ['an unknown project', { project: 'NONE' }, 'NONE'],
    ['an archived project', { id: 'OLD-2', project: 'OLD' }, 'archived'],
  ])('for %s is refused', async (_what, more, message) => {
    const refused = await errorOf(record(board.store.withCaller('device:phone'), entry(more)));
    expect(refused.message).toContain(message);
    expect((await board.db.selectFrom('workflow_progress').selectAll().execute()).length).toBe(0);
  });
});
