import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import type { BriefPiece } from '@mimir/contract';

import { createInitiative, createPhase, createProject, createTask } from '../create';
import { LocalEngine } from '../engine';
import { renderId } from '../ids';
import { archiveProject } from '../mutations/archive';
import type { Store } from '../store';
import { createTestStore } from '../testing/store';
import { checkDailyBrief } from './check';
import type { BriefFailureCode } from './validate';

let store: Store;
let close: () => Promise<void>;
let ids: {
  archived: string;
  artifact: string;
  decision: string;
  delivery: string;
  seed: string;
  task: string;
};

beforeAll(async () => {
  ({ close, store } = await createTestStore());
  const e = new LocalEngine(store);
  await createProject(store, { key: 'AUR', name: 'Aurora' });
  await createProject(store, { key: 'OTH', name: 'Other' });
  await createProject(store, { key: 'OLD', name: 'Old' });
  const initiative = await createInitiative(store, { projectId: 'OTH', title: 'Initiative' });
  const phase = await createPhase(store, { parentId: initiative.id, title: 'Phase' });
  const task = await createTask(store, { parentId: phase.id, title: 'A task' });
  const old = await createInitiative(store, { projectId: 'OLD', title: 'Old initiative' });
  const delivery = await e.deliveryCreate({ phase: phase.id, title: 'A delivery' });
  const decision = await e.decide({
    class: 'other',
    options: ['Here', 'There'],
    project: 'AUR',
    question: 'Where?',
    recommended: 1,
  });
  const seed = await e.seedCreate({ kind: 'idea', project: 'AUR', title: 'A seed' });
  const artifact = await store.artifacts.create({
    content: 'Body',
    key: 'AUR',
    links: [],
    tags: [],
    title: 'An artifact',
  });
  await archiveProject(store, 'OLD');
  ids = {
    archived: renderId({ key: 'OLD', seq: old.seq }),
    artifact: `AUR-a${String(artifact.seq)}`,
    decision: decision.id,
    delivery: delivery.id,
    seed: seed.id,
    task: renderId({ key: 'OTH', seq: task.seq }),
  };
});
afterAll(() => close());

const piece = (related: string[], prompt = 'Start work.'): BriefPiece => ({
  action_prompt: prompt,
  action_statement: 'Start it',
  brief: 'The work is ready.',
  related_records: related,
  theme: 'momentum',
  title: 'Something is ready.',
});

const codes = async (related: string[], prompt?: string) => {
  const result = await checkDailyBrief(
    store,
    { pieces: [piece(related, prompt)], project: 'AUR' },
    'AUR',
  );
  return result.ok ? [] : result.failures.map((failure) => failure.code);
};

describe('checkDailyBrief', () => {
  test('a record in another active project passes', async () => {
    expect(await codes([ids.task])).toEqual([]);
  });

  test('a delivery, a decision, a seed, and an artifact pass', async () => {
    expect(await codes([ids.delivery, ids.decision, ids.seed, ids.artifact])).toEqual([]);
  });

  test('a record in an archived project fails', async () => {
    expect(await codes([ids.archived])).toEqual(['related_record_unresolved']);
  });

  test('an id that does not exist fails, and so does one named in the prompt', async () => {
    expect(await codes(['AUR-999', 'AUR-s99', 'AUR-a99', 'AUR-d99', 'AUR-q99'])).toHaveLength(5);
    expect(await codes([ids.task], 'Start AUR-999.')).toEqual(['action_prompt_id_unresolved']);
  });

  test('an id named in the prompt resolves like a cited one', async () => {
    expect(await codes([ids.task], `Start ${ids.task}.`)).toEqual([]);
  });
});

const archivedCodes = async (overrides: Partial<BriefPiece>) => {
  const result = await checkDailyBrief(
    store,
    { pieces: [{ ...piece([ids.task]), ...overrides }], project: 'AUR' },
    'AUR',
  );
  return result.ok ? [] : result.failures.map((failure) => failure.code);
};

// OLD is archived: its key still makes a record id, and none of its records resolve.
describe('an id whose key names an archived project', () => {
  const cases: [name: string, overrides: Partial<BriefPiece>, code: BriefFailureCode][] = [
    ['a title', { title: 'Revive OLD-1.' }, 'id_in_title'],
    ['a brief', { brief: 'OLD-1 was left behind.' }, 'id_in_brief'],
    ['an action statement', { action_statement: 'Revive OLD-1' }, 'id_in_action_statement'],
    ['an action prompt', { action_prompt: 'Revive OLD-1.' }, 'action_prompt_id_unresolved'],
    [
      'an action prompt, as a brief id',
      { action_prompt: 'Read OLD-b1.' },
      'action_prompt_id_not_citable',
    ],
    [
      'related_records, as a brief id',
      { related_records: ['OLD-b1'] },
      'related_record_not_citable',
    ],
  ];
  test.each(cases)('is a record id in %s', async (_name, overrides, code) => {
    expect(await archivedCodes(overrides)).toEqual([code]);
  });
});

/** The store, with each method called on it or on one of its slices recorded by name. */
function watched(target: Store): { reads: string[]; store: Store } {
  const reads: string[] = [];
  const wrap = <T extends object>(object: T, prefix: string): T =>
    new Proxy(object, {
      get(held, name, receiver) {
        const value: unknown = Reflect.get(held, name, receiver);
        const label = `${prefix}${String(name)}`;
        if (typeof value === 'function') {
          return (...args: unknown[]) => {
            reads.push(label);
            return Reflect.apply(value, held, args);
          };
        }
        return value !== null && typeof value === 'object' ? wrap(value, `${label}.`) : value;
      },
    });
  return { reads, store: wrap(target, '') };
}

describe('the store reads a check makes', () => {
  test('a check reads only what the brief cites, never the whole store', async () => {
    const probe = watched(store);
    const value = {
      pieces: [piece([ids.task, ids.delivery, ids.decision, ids.seed, ids.artifact])],
      project: 'AUR',
    };
    expect((await checkDailyBrief(probe.store, value, 'AUR')).ok).toBe(true);
    expect(probe.reads).not.toContain('loadWorkingSet');
    expect(probe.reads).not.toContain('seeds.listAll');
  });

  test('a brief with no pieces reads no record', async () => {
    const probe = watched(store);
    expect((await checkDailyBrief(probe.store, { pieces: [], project: 'AUR' }, 'AUR')).ok).toBe(
      true,
    );
    expect(probe.reads).toEqual([]);
  });

  test('a brief of the wrong shape is reported without reading records', async () => {
    const probe = watched(store);
    const result = await checkDailyBrief(probe.store, { project: 'AUR' }, 'AUR');
    expect(result.ok ? [] : result.failures.map((failure) => failure.code)).toEqual([
      'shape_invalid',
    ]);
    expect(probe.reads).toEqual([]);
  });

  test('an action prompt over its limit is refused on length, and its ids are not looked up', async () => {
    const probe = watched(store);
    const ids_ = Array.from({ length: 500_000 }, (_, i) => `AUR-a${String(i + 1)}`);
    const prompt = ids_.join(' ');
    expect(prompt.length).toBeGreaterThan(5_000_000);
    const result = await checkDailyBrief(
      probe.store,
      { pieces: [piece([ids.task], prompt)], project: 'AUR' },
      'AUR',
    );
    expect(result.ok ? [] : result.failures.map((failure) => failure.code)).toEqual([
      'action_prompt_too_long',
    ]);
    expect(probe.reads.filter((read) => read.startsWith('artifacts.'))).toEqual([]);
  });
});
