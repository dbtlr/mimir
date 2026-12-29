import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { emptyWorkflowSettings } from '@mimir/contract';

import { LocalEngine } from './engine';
import type { StoreExport } from './export';
import { bootPglite } from './store-postgres/testing';
import { backends, refusalOf, sqliteInstance, withoutStamp } from './testing/conformance';
import type { Instance } from './testing/conformance';
import { saveWorkflowAsRead, workflowDraft } from './testing/workflow';
import { documentSource } from './transfer-source';
import { parseTransferDocument } from './transfer-validate';

/*
 * Workflow settings where the database decides: the JSON column of each backend, the key that
 * one of two saves loses, and both through export and import.
 */

beforeAll(bootPglite);

const fresh = { dryRun: false, mode: 'fresh' } as const;
const resume = { dryRun: false, mode: 'resume' } as const;

async function seed({ store }: Instance): Promise<LocalEngine> {
  const engine = new LocalEngine(store.withCaller('console'));
  await engine.create({ key: 'WRK', name: 'Work', type: 'project' });
  await engine.create({ key: 'OTH', name: 'Other', type: 'project' });
  const first = workflowDraft();
  await saveWorkflowAsRead(engine, 'WRK', first);
  first.fields.merge_owner = null;
  await saveWorkflowAsRead(engine, 'WRK', first);
  return engine;
}

describe.each(backends)('$name', ({ make }) => {
  let from: Instance;
  let onto: Instance;
  let engine: LocalEngine;
  beforeAll(async () => {
    from = await make();
    onto = await make();
    engine = await seed(from);
  });
  afterAll(async () => {
    await from.close();
    await onto.close();
  });

  test('every revision survives export and import, with the workflow still off', async () => {
    const document = await from.store.export();
    expect(document.workflow_revisions.map((row) => [row.project_key, row.revision])).toEqual([
      ['WRK', 1],
      ['WRK', 2],
    ]);
    await onto.store.import(documentSource(document), fresh);
    expect(withoutStamp(await onto.store.export())).toEqual(withoutStamp(document));
    const restored = new LocalEngine(onto.store);
    for (const revision of [1, 2]) {
      const asked = { history: true, project: 'WRK', revision };
      const view = await restored.workflow(asked);
      expect(view).toEqual(await engine.workflow(asked));
      expect(view.enabled).toBe(false);
    }
    const shuffled: StoreExport = {
      ...document,
      workflow_revisions: document.workflow_revisions.toReversed(),
    };
    expect(await onto.store.import(documentSource(shuffled), resume)).toMatchObject({ created: 0 });
  });

  // Two servers' transactions race only in the real-Postgres lane, so here the key is lost by hand.
  test('a save that loses its revision number to another runs again, over what the other left', async () => {
    const settings = workflowDraft();
    await saveWorkflowAsRead(engine, 'OTH', settings);
    const { workflow } = from.store;
    const saw: number[] = [];
    await workflow.write('OTH', async (w) => {
      const { latest } = await w.read();
      saw.push(latest);
      const revision = saw.length === 1 ? 1 : latest + 1;
      await w.insert({ revision, saved_at: '2026-12-28T09:00:00.000Z', settings });
    });
    expect(saw).toEqual([1, 1]);
    const { history } = await engine.workflow({ history: true, project: 'OTH' });
    expect(history?.map(({ revision }) => revision)).toEqual([2, 1]);
  });
});

/* What an import reads and refuses is JavaScript's, so one backend proves it. */
describe('an import', () => {
  let from: Instance;
  let onto: Instance;
  beforeAll(async () => {
    from = await sqliteInstance();
    onto = await sqliteInstance();
    await seed(from);
  });
  afterAll(async () => {
    await from.close();
    await onto.close();
  });

  test('of a version 25 document leaves each project at the defaults, off', async () => {
    const { workflow_revisions: _saved, ...older } = await from.store.export();
    // Whatever a document of that version holds under the name is not read.
    for (const document of [older, { ...older, workflow_revisions: 'x' }]) {
      const parsed = parseTransferDocument({ ...document, schema_version: 25 });
      expect(parsed.workflow_revisions).toEqual([]);
    }
    expect(() => parseTransferDocument(older)).toThrow('workflow_revisions');
    await onto.store.import(documentSource({ ...older, schema_version: 25 }), fresh);
    expect(await new LocalEngine(onto.store).workflow({ project: 'WRK' })).toMatchObject({
      enabled: false,
      latest_revision: 0,
      settings: emptyWorkflowSettings(),
    });
  });

  test('refuses a resume onto other settings, and a gap in the revisions', async () => {
    const document = await from.store.export();
    expect(await refusalOf(onto.store.import(documentSource(document), resume))).toContain(
      'WRK already exists and differs',
    );
    const gap = { ...document, workflow_revisions: document.workflow_revisions.slice(1) };
    expect(() => parseTransferDocument(gap)).toThrow(
      'WRK workflow revisions do not count up from 1 without a gap',
    );
  });
});
