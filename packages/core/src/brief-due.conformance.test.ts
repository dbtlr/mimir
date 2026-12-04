import { afterEach, beforeAll, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';

import { createInitiative, createPhase, createProject, createTask } from './create';
import { LocalEngine } from './engine';
import { archiveProject, updateProject } from './mutations';
import { bootPglite } from './store-postgres/testing';
import { backends } from './testing/conformance';
import type { Instance } from './testing/conformance';

beforeAll(bootPglite);

/*
 * `BriefStore.due` (MMR-871): the projects the morning's schedule writes a
 * brief for. A project is due when its switch is on, it is not archived, and
 * it has no brief or activity the brief would see after the latest brief's
 * page time. The comparison is SQL over stored instants, so each case runs on
 * both backends, with the clock stepped so every write has its own instant.
 */

const SETUP = new Date('2026-03-01T06:00:00.000Z');
const PAGE_READ = new Date('2026-03-01T07:00:00.000Z');
const LATER = new Date('2026-03-01T09:00:00.000Z');

describe.each(backends)('briefs due ($name)', (backend) => {
  let instance: Instance;
  let engine: LocalEngine;

  beforeEach(async () => {
    setSystemTime(SETUP);
    instance = await backend.make();
    engine = new LocalEngine(instance.store);
  });
  afterEach(async () => {
    setSystemTime();
    await instance.close();
  });

  async function briefedProject(key: string) {
    await createProject(instance.store, { description: null, key, name: key });
    await updateProject(instance.store, key, { briefed: true });
    const initiative = await createInitiative(instance.store, { projectId: key, title: 'Plan' });
    const phase = await createPhase(instance.store, { parentId: initiative.id, title: 'Phase' });
    return { phase: phase.id };
  }

  /** Save a brief whose page was read at PAGE_READ, then step the clock past it. */
  async function brief(key: string) {
    setSystemTime(PAGE_READ);
    const saved = await instance.store.briefs.save({
      model: 'writer-1',
      pageReadAt: PAGE_READ.toISOString(),
      pieces: [],
      project: key,
    });
    setSystemTime(LATER);
    return saved;
  }

  test('a briefed project with no brief is due; switched off or archived, it is not', async () => {
    await briefedProject('AAA');
    await briefedProject('BBB');
    await briefedProject('CCC');
    await createProject(instance.store, { description: null, key: 'OFF', name: 'Off' });
    await archiveProject(instance.store, 'CCC');
    expect(await instance.store.briefs.due()).toEqual(['AAA', 'BBB']);
    await updateProject(instance.store, 'BBB', { briefed: false });
    expect(await instance.store.briefs.due()).toEqual(['AAA']);
  });

  test("the brief's own save and its read mark are not activity", async () => {
    await briefedProject('AAA');
    const saved = await brief('AAA');
    await instance.store.briefs.markRead(saved.id);
    expect(await instance.store.briefs.due()).toEqual([]);
  });

  test('a write to the project row is not activity, even one that repeats a setting', async () => {
    await briefedProject('AAA');
    await brief('AAA');
    await updateProject(instance.store, 'AAA', { briefed: true });
    await updateProject(instance.store, 'AAA', { name: 'Renamed' });
    expect(await instance.store.briefs.due()).toEqual([]);
  });

  test('a work-tree write after the page time makes the project due', async () => {
    const { phase } = await briefedProject('AAA');
    await brief('AAA');
    await createTask(instance.store, { parentId: phase, title: 'New work' });
    expect(await instance.store.briefs.due()).toEqual(['AAA']);
  });

  test('a write stamped in the same millisecond as the page time makes the project due', async () => {
    // The writer may have read the page before the write landed: a redundant run, never a missed one.
    const { phase } = await briefedProject('AAA');
    setSystemTime(PAGE_READ);
    await createTask(instance.store, { parentId: phase, title: 'New work' });
    await brief('AAA');
    expect(await instance.store.briefs.due()).toEqual(['AAA']);
  });

  test('a decision after the page time makes the project due', async () => {
    await briefedProject('AAA');
    await brief('AAA');
    await engine.decide({
      class: 'architecture',
      options: ['Here', 'There'],
      project: 'AAA',
      question: 'Where?',
      recommended: 1,
    });
    expect(await instance.store.briefs.due()).toEqual(['AAA']);
  });

  test('a delivery event after the page time makes the project due', async () => {
    const { phase } = await briefedProject('AAA');
    const delivery = await engine.deliveryCreate({ phase, title: 'Attempt' });
    await brief('AAA');
    expect(await instance.store.briefs.due()).toEqual([]);
    await engine.deliveryLimitation({ id: delivery.id, text: 'No offline mode yet' });
    expect(await instance.store.briefs.due()).toEqual(['AAA']);
  });

  test('a follow-up linked to a delivery after the page time makes the project due', async () => {
    const { phase } = await briefedProject('AAA');
    const delivery = await engine.deliveryCreate({ phase, title: 'Attempt' });
    const seed = await engine.seedCreate({ kind: 'idea', project: 'AAA', title: 'Ask' });
    await brief('AAA');
    await engine.deliveryUpdate({ follow_ups: [seed.id], id: delivery.id });
    expect(await instance.store.briefs.due()).toEqual(['AAA']);
  });

  test('activity is judged against the latest brief only', async () => {
    const { phase } = await briefedProject('AAA');
    await brief('AAA');
    await createTask(instance.store, { parentId: phase, title: 'New work' });
    const next = new Date('2026-03-01T10:00:00.000Z');
    setSystemTime(next);
    await instance.store.briefs.save({
      model: 'writer-1',
      pageReadAt: next.toISOString(),
      pieces: [],
      project: 'AAA',
    });
    expect(await instance.store.briefs.due()).toEqual([]);
  });
});
