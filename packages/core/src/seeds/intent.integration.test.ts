import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';

import { intentEncoders } from '@mimir/contract';
import type { Kysely } from 'kysely';

import { deriveSet, findNodeInSet } from '../derive';
import { LocalEngine } from '../engine';
import {
  abandonTask,
  archiveProject,
  completeTask,
  createInitiative,
  createPhase,
  createProject,
  createTask,
  unarchiveProject,
} from '../index';
import { resolveProjectKeyInSet } from '../resolve-set';
import type { Store } from '../store';
import type { DB } from '../store-sql/schema';
import { createSqliteTestStore } from '../store-sqlite/testing';
import { documentSource } from '../transfer-source';
import {
  fileSeed,
  getSeed,
  listSeeds,
  parkSeed,
  promoteSeed,
  transitionSeed,
  unparkSeed,
  updateSeed,
} from './intent';
import { seedLane } from './lane';
import { triage } from './triage';

/**
 * The seed verb surface (MMR-245) against a real store — the intent layer + the
 * resolving read seam.
 */
async function rejectMessage(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('expected a rejection, but the call resolved');
}

async function rejectCode(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
  } catch (error) {
    return typeof error === 'object' && error !== null && 'code' in error
      ? String(error.code)
      : 'missing-code';
  }
  throw new Error('expected a rejection, but the call resolved');
}

let db: Kysely<DB>;
let store: Store;
let closeStore: () => Promise<void>;

/**
 * A phase (KEY-seq) under a fresh initiative — a valid `--parent` for promote.
 * Each child resolves its parent by the canonical `KEY-seq` stem.
 */
async function seedbed(key = 'MMR'): Promise<{ phaseRef: string }> {
  await createProject(store, { key, name: key });
  const projectId = await pidOf(key);
  const init = await createInitiative(store, { projectId, title: 'init' });
  const initId = await idOf(`${key}-${String(init.seq)}`);
  const phase = await createPhase(store, { parentId: initId, title: 'phase' });
  return { phaseRef: `${key}-${String(phase.seq)}` };
}

/** Resolve a project's canonical key over a fresh snapshot. */
async function pidOf(key: string): Promise<string> {
  return resolveProjectKeyInSet(deriveSet(await store.loadWorkingSet()), key);
}

beforeEach(async () => {
  ({ close: closeStore, db, store } = await createSqliteTestStore());
});

afterEach(async () => {
  await closeStore();
});

describe('seed verbs (intent)', () => {
  test('fileSeed creates a KEY-sN record; getSeed resolves it with its description', async () => {
    await seedbed();
    const seed = await fileSeed(store, {
      description: 'a rough idea',
      kind: 'bug',
      project: 'MMR',
      requester: null,
      title: 'flaky login',
    });
    expect(seed).toMatchObject({
      description: 'a rough idea',
      id: 'MMR-s1',
      kind: 'bug',
      lifecycle: 'new',
      project: 'MMR',
      readyToResolve: false,
      requester: null,
      spawned: [],
      title: 'flaky login',
    });
    const got = await getSeed(store, 'MMR-s1', { content: true });
    expect(got.title).toBe('flaky login');
    expect(got.description).toBe('a rough idea');
  });

  test('getSeed shows imported lifecycle entries in oldest-first log order', async () => {
    await seedbed();
    const seed = await fileSeed(store, { kind: 'idea', project: 'MMR', title: 'Imported idea' });
    await parkSeed(store, seed.id, 'Wait for planning');
    await unparkSeed(store, seed.id);
    const exported = await store.export();
    const [record] = exported.seeds;
    if (record === undefined) {
      throw new Error('expected one exported seed');
    }
    const seeds: typeof exported.seeds = [
      {
        ...record,
        history: [
          {
            at: '2026-10-01T12:00:00.000Z',
            caller: null,
            from: null,
            kind: 'archive',
            reason: null,
            to: 'archived',
          },
          ...record.history,
        ],
      },
    ];
    const target = await createSqliteTestStore();
    try {
      await target.store.import(documentSource({ ...exported, seeds }), {
        dryRun: false,
        mode: 'fresh',
      });
      expect((await getSeed(target.store, seed.id)).history).toEqual([
        {
          at: expect.any(String),
          caller: null,
          from: 'new',
          reason: 'Wait for planning',
          to: 'parked',
        },
        { at: expect.any(String), caller: null, from: 'parked', reason: null, to: 'new' },
      ]);
      expect((await target.store.export()).seeds).toEqual(seeds);
    } finally {
      await target.close();
    }
  });

  test('getSeed reads a seed whose imported history has empty timestamps', async () => {
    await seedbed();
    const seed = await fileSeed(store, {
      description: 'Read the seed even with a legacy timestamp.',
      kind: 'idea',
      project: 'MMR',
      title: 'Imported idea',
    });
    await parkSeed(store, seed.id, 'Wait for planning');
    const exported = await store.export();
    const seeds = exported.seeds.map((record) => ({
      ...record,
      history: record.history.map((entry) => ({ ...entry, at: '' })),
    }));
    const target = await createSqliteTestStore();
    try {
      await target.store.import(documentSource({ ...exported, seeds }), {
        dryRun: false,
        mode: 'fresh',
      });
      expect((await target.store.export()).seeds).toEqual(seeds);

      const engine = new LocalEngine(target.store);
      const input = { content: true, id: seed.id };
      const detail = await engine.getSeed(input);
      expect(detail).toMatchObject({ description: seed.description, history: [], id: seed.id });

      const loadDetail = spyOn(target.store.seeds, 'loadDetail');
      try {
        const plain = await engine.getSeed({ ...input, history: false });
        expect(intentEncoders.seed.parse(plain)).toEqual(intentEncoders.seed.parse(detail));
        expect(loadDetail).not.toHaveBeenCalled();
      } finally {
        loadDetail.mockRestore();
      }
    } finally {
      await target.close();
    }
  });

  test('fileSeed refuses an unknown target project and an unknown requester', async () => {
    await seedbed();
    expect(
      await rejectMessage(() =>
        fileSeed(store, { kind: 'idea', project: 'NOPE', requester: null, title: 't' }),
      ),
    ).toMatch(/NOPE doesn't exist/);
    expect(
      await rejectMessage(() =>
        fileSeed(store, { kind: 'idea', project: 'MMR', requester: 'NOPE', title: 't' }),
      ),
    ).toMatch(/requester NOPE is not a known project/);
  });

  test('fileSeed coerces an empty requester to null, never storing it or failing the project guard', async () => {
    await seedbed();
    const seed = await fileSeed(store, { kind: 'idea', project: 'MMR', requester: '', title: 'x' });
    expect(seed.requester).toBeNull();
    expect((await getSeed(store, seed.id)).requester).toBeNull();
  });

  test('listSeeds defaults to live oldest-first; --status and --sort reach terminals', async () => {
    await seedbed();
    await fileSeed(store, { kind: 'idea', project: 'MMR', requester: null, title: 'first' });
    await fileSeed(store, { kind: 'bug', project: 'MMR', requester: null, title: 'second' });
    await fileSeed(store, { kind: 'feature', project: 'MMR', requester: null, title: 'third' });
    await transitionSeed(store, 'MMR-s3', 'rejected', 'nope');

    // Default: live only (s3 rejected is dropped), oldest-first.
    const live = await listSeeds(store, { project: 'MMR' });
    expect(live.map((s) => s.id)).toEqual(['MMR-s1', 'MMR-s2']);

    // Terminals reachable, newest-first.
    const all = await listSeeds(store, { project: 'MMR', sort: 'desc', status: 'all' });
    expect(all.map((s) => s.id)).toEqual(['MMR-s3', 'MMR-s2', 'MMR-s1']);
    const rejected = await listSeeds(store, { project: 'MMR', status: 'rejected' });
    expect(rejected.map((s) => s.id)).toEqual(['MMR-s3']);
  });

  test('hidden or missing seed mutations use the same not_found code as get', async () => {
    await seedbed();
    expect(await rejectCode(() => getSeed(store, 'MMR-s99'))).toBe('not_found');
    expect(await rejectCode(() => updateSeed(store, 'MMR-s99', { title: 'x' }))).toBe('not_found');
    expect(await rejectCode(() => transitionSeed(store, 'MMR-s99', 'rejected', 'x'))).toBe(
      'not_found',
    );
  });

  test('listSeeds derives a bounded lede for live seeds in ONE section read (MMR-263)', async () => {
    await seedbed();
    const body = 'first body line\n\nmore prose that forms the lede preview';
    await fileSeed(store, {
      description: body,
      kind: 'idea',
      project: 'MMR',
      requester: null,
      title: 'has body',
    });
    await fileSeed(store, { kind: 'bug', project: 'MMR', requester: null, title: 'no body' });
    await fileSeed(store, { kind: 'feature', project: 'MMR', requester: null, title: 'to settle' });
    await transitionSeed(store, 'MMR-s3', 'rejected', 'nope');

    // Instrument the batched description read: the whole live queue's descriptions
    // must ride ONE `loadDescriptions` call, not a per-seed read.
    const original = store.seeds.loadDescriptions.bind(store.seeds);
    let sectionReads = 0;
    store.seeds.loadDescriptions = (...args) => {
      sectionReads += 1;
      return original(...args);
    };

    const live = await listSeeds(store, { project: 'MMR' });
    store.seeds.loadDescriptions = original;
    expect(sectionReads).toBe(1);
    const byId = new Map(live.map((s) => [s.id, s] as const));
    // The multi-line body flows into one bounded lede (newlines collapsed).
    expect(byId.get('MMR-s1')?.lede).toBe('first body line more prose that forms the lede preview');
    // A live seed with no body carries a null lede (derived, present, empty).
    expect(byId.get('MMR-s2')?.lede).toBeNull();

    // Settled seeds are excluded from the batch — the settled row carries no lede,
    // and the full body stays the detail read.
    const all = await listSeeds(store, { project: 'MMR', status: 'all' });
    expect(all.find((s) => s.id === 'MMR-s3')?.lede).toBeUndefined();
    const detail = await getSeed(store, 'MMR-s1', { content: true });
    expect(detail.description).toBe(body);
  });

  test('a rejected lede batch read degrades to lede-less rows, never aborts (MMR-263)', async () => {
    await seedbed();
    await fileSeed(store, {
      description: 'a body that would lede',
      kind: 'bug',
      project: 'MMR',
      requester: null,
      title: 'survives',
    });

    // Force a TRANSPORT-level failure of the batch section read (per-doc corruption
    // already degrades inside the store) — the queue must not die for a preview.
    const originalLoad = store.seeds.loadDescriptions;
    const originalError = console.error;
    const notes: string[] = [];
    console.error = (...args: unknown[]) => notes.push(args.map(String).join(' '));
    try {
      store.seeds.loadDescriptions = () => Promise.reject(new Error('store transport down'));

      const live = await listSeeds(store, { project: 'MMR' });
      expect(live.map((s) => s.id)).toEqual(['MMR-s1']);
      expect(live[0]?.lede).toBeNull(); // degraded: row survives, preview dropped

      // The degradation is not silent — one stderr note per failed batch.
      expect(notes.some((n) => /seed description read failed/.test(n))).toBe(true);

      // The triage pass (reads through listSeeds) completes on the degraded read.
      const report = await triage(store, { board: 'MMR', dryRun: true });
      expect(report.untriaged.map((s) => s.id)).toEqual(['MMR-s1']);
    } finally {
      store.seeds.loadDescriptions = originalLoad;
      console.error = originalError;
    }
  });

  test('fileSeed splits the capture blob and update --title keeps the title cap (MMR-263)', async () => {
    await seedbed();
    // One blob: first line title, rest body. The split rules live in capture.test.ts.
    const split = await fileSeed(store, {
      kind: 'bug',
      project: 'MMR',
      requester: null,
      title: 'redirect loop on expiry\nrepro: expire the cookie, hit any authed route',
    });
    expect(split.title).toBe('redirect loop on expiry');
    const got = await getSeed(store, split.id, { content: true });
    expect(got.description).toBe('repro: expire the cookie, hit any authed route');

    // Both verbs call the cap; update takes the raw value, so it enforces it too.
    expect(
      await rejectMessage(() =>
        fileSeed(store, { kind: 'idea', project: 'MMR', requester: null, title: 'x'.repeat(121) }),
      ),
    ).toMatch(/first line is the title/);
    expect(
      await rejectMessage(() => updateSeed(store, split.id, { title: 'y'.repeat(121) })),
    ).toMatch(/cap is 120/);
  });

  test('update refuses a blank title like filing one does', async () => {
    await seedbed();
    await fileSeed(store, { kind: 'idea', project: 'MMR', requester: null, title: 'short' });
    expect(await rejectMessage(() => updateSeed(store, 'MMR-s1', { title: '  ' }))).toBe(
      'a seed requires a title',
    );
    expect(await rejectCode(() => updateSeed(store, 'MMR-s1', { title: '' }))).toBe('validation');
  });

  test('promote (create) spawns a task, links it, and moves new → promoted; repeatable', async () => {
    const { phaseRef: parent } = await seedbed();
    await fileSeed(store, { kind: 'feature', project: 'MMR', requester: null, title: 's' });

    const first = await promoteSeed(store, 'MMR-s1', { parent, priority: 'p1' });
    const created1 = first.created ?? '';
    expect(created1).not.toBe('');
    expect(first.seed.lifecycle).toBe('promoted');
    expect(first.seed.spawned).toEqual([created1]);
    // spawnedId (MMR-259) is the composer-facing id — the spawned task, matching
    // `created` in create mode.
    expect(first.spawnedId).toBe(created1);

    // Repeatable while promoted — a second germination appends a second link.
    const second = await promoteSeed(store, 'MMR-s1', { parent });
    const created2 = second.created ?? '';
    expect(second.seed.spawned).toEqual([created1, created2]);
    expect(second.seed.lifecycle).toBe('promoted');
    expect(second.spawnedId).toBe(created2);
    expect(second.spawnedId).not.toBe(first.spawnedId);
  });

  test('promote with a link refuses the fields of a new task, and records nothing', async () => {
    const { phaseRef: parent } = await seedbed();
    const idea = { kind: 'idea', project: 'MMR', requester: null } as const;
    await fileSeed(store, { ...idea, title: 'First' });
    await fileSeed(store, { ...idea, title: 'Second' });
    const { created } = await promoteSeed(store, 'MMR-s1', { parent });
    const link = created ?? '';
    expect(
      await rejectMessage(() =>
        promoteSeed(store, 'MMR-s2', { link, priority: 'p0', title: 'Other' }),
      ),
    ).toContain('promote with a link takes no priority, title');
    expect((await getSeed(store, 'MMR-s2')).lifecycle).toBe('new');
  });

  test('promote --link records existing work without creating; --parent + --link conflict', async () => {
    const { phaseRef: parent } = await seedbed();
    const existing = await createTask(store, {
      parentId: await idOf(parent),
      title: 'existing',
    });
    const existingRef = `MMR-${String(existing.seq)}`;
    await fileSeed(store, { kind: 'bug', project: 'MMR', requester: null, title: 's' });

    const linked = await promoteSeed(store, 'MMR-s1', { link: existingRef });
    expect(linked.created).toBeUndefined();
    expect(linked.seed.spawned).toEqual([existingRef]);
    expect(linked.seed.lifecycle).toBe('promoted');
    // spawnedId (MMR-259) is the linked id in link mode, even though `created`
    // (create-mode-only) stays undefined.
    expect(linked.spawnedId).toBe(existingRef);

    expect(
      await rejectMessage(() => promoteSeed(store, 'MMR-s1', { link: existingRef, parent })),
    ).toMatch(/mutually exclusive|not both/);
  });

  test("ready-to-resolve: derived when a promoted seed's spawned work is all settled", async () => {
    const { phaseRef: parent } = await seedbed();
    await fileSeed(store, { kind: 'feature', project: 'MMR', requester: null, title: 's' });
    const first = await promoteSeed(store, 'MMR-s1', { parent });
    // Two spawned; one settled, one not → not yet ready.
    const second = await promoteSeed(store, 'MMR-s1', { parent });
    await completeTask(store, await idOf(first.created ?? ''));
    let seed = await getSeed(store, 'MMR-s1');
    expect(seed.readyToResolve).toBe(false);
    // Settle the second → all spawned settled → ready to resolve.
    await abandonTask(store, await idOf(second.created ?? ''), 'dropped');
    seed = await getSeed(store, 'MMR-s1');
    expect(seed.readyToResolve).toBe(true);
  });

  test('reject/resolve are terminal, reason required, and freeze the seed', async () => {
    await seedbed();
    await fileSeed(store, { kind: 'idea', project: 'MMR', requester: null, title: 's' });
    expect(await rejectMessage(() => transitionSeed(store, 'MMR-s1', 'resolved', '   '))).toMatch(
      /requires a reason/,
    );
    const resolved = await transitionSeed(store, 'MMR-s1', 'resolved', 'already fixed');
    expect(resolved.lifecycle).toBe('resolved');
    // Terminal → frozen: no further transition, no patch.
    expect(await rejectMessage(() => transitionSeed(store, 'MMR-s1', 'rejected', 'x'))).toMatch(
      /cannot move/,
    );
    expect(await rejectMessage(() => updateSeed(store, 'MMR-s1', { title: 'x' }))).toMatch(
      /frozen/,
    );
  });

  test('updateSeed patches a live seed title/kind/description', async () => {
    await seedbed();
    await fileSeed(store, {
      description: 'old',
      kind: 'idea',
      project: 'MMR',
      requester: null,
      title: 'x',
    });
    const patched = await updateSeed(store, 'MMR-s1', {
      description: 'new prose',
      kind: 'bug',
      title: 'renamed',
    });
    expect(patched).toMatchObject({ description: 'new prose', kind: 'bug', title: 'renamed' });
  });

  test('an archived board refuses seed mutations — nothing written, no task created (B1a)', async () => {
    const { phaseRef: parent } = await seedbed();
    await fileSeed(store, { kind: 'feature', project: 'MMR', requester: null, title: 's' });
    const before = deriveSet(await store.loadWorkingSet());
    const tasksBefore = before.ws.nodes.filter((n) => n.type === 'task').length;
    await archiveProject(store, await pidOf('MMR'), 'shelved');

    expect(await rejectMessage(() => transitionSeed(store, 'MMR-s1', 'rejected', 'x'))).toMatch(
      /archived/,
    );
    expect(await rejectMessage(() => updateSeed(store, 'MMR-s1', { title: 'x' }))).toMatch(
      /archived/,
    );
    expect(await rejectMessage(() => promoteSeed(store, 'MMR-s1', { parent }))).toMatch(/archived/);

    // Nothing written: the seed record is untouched, and no orphan task was created.
    const rec = await store.seeds.load('MMR', 1);
    expect(rec?.lifecycle).toBe('new');
    expect(rec?.spawned).toEqual([]);
    const after = deriveSet(await store.loadWorkingSet());
    expect(after.ws.nodes.filter((n) => n.type === 'task').length).toBe(tasksBefore);
  });

  test('spawned in a since-archived board is hidden but settled for readiness (B1b/c)', async () => {
    await seedbed('MMR');
    const { phaseRef: othParent } = await seedbed('OTH');
    await fileSeed(store, { kind: 'feature', project: 'MMR', requester: null, title: 's' });
    // Spawn the work into OTH — a DIFFERENT board than the seed's own (MMR).
    const promoted = await promoteSeed(store, 'MMR-s1', { parent: othParent });
    const spawnedId = promoted.created ?? '';
    expect(spawnedId).not.toBe('');
    let seed = await getSeed(store, 'MMR-s1');
    expect(seed.spawned).toEqual([spawnedId]);
    expect(seed.readyToResolve).toBe(false); // live spawned work → not ready

    // Archive OTH: the spawned ref reads as absent (hidden from the facet), but
    // counts settled — so readyToResolve flips true, the attention signal surviving.
    await archiveProject(store, await pidOf('OTH'), 'shelved');
    seed = await getSeed(store, 'MMR-s1');
    expect(seed.spawned).toEqual([]); // (c) archived-board ref hidden from display
    expect(seed.readyToResolve).toBe(true); // (b) archived spawned is settled

    // Reverts on unarchive.
    await unarchiveProject(store, await pidOf('OTH'));
    seed = await getSeed(store, 'MMR-s1');
    expect(seed.spawned).toEqual([spawnedId]);
    expect(seed.readyToResolve).toBe(false);
  });

  test('promote is idempotent — a repeated --link is a no-op (B2)', async () => {
    const { phaseRef: parent } = await seedbed();
    const existing = await createTask(store, { parentId: await idOf(parent), title: 'existing' });
    const existingRef = `MMR-${String(existing.seq)}`;
    await fileSeed(store, { kind: 'bug', project: 'MMR', requester: null, title: 's' });
    const first = await promoteSeed(store, 'MMR-s1', { link: existingRef });
    expect(first.seed.spawned).toEqual([existingRef]);
    expect(first.seed.lifecycle).toBe('promoted');
    // Re-run the same link: no duplicate ref, still one spawned, still promoted.
    const again = await promoteSeed(store, 'MMR-s1', { link: existingRef });
    expect(again.seed.spawned).toEqual([existingRef]);
    expect(again.seed.lifecycle).toBe('promoted');
  });

  test('queue tiebreak on equal created_at orders by numeric seq, not lexical id (B6)', async () => {
    await seedbed();
    // Ten seeds sharing one `created_at`: lexical id order would put s10 before s2.
    for (let i = 0; i < 10; i += 1) {
      await fileSeed(store, {
        kind: 'idea',
        project: 'MMR',
        requester: null,
        title: `s${String(i)}`,
      });
    }
    await db.updateTable('seed').set({ created_at: '2026-07-08T00:00:00.000Z' }).execute();
    const live = await listSeeds(store, { project: 'MMR' });
    expect(live.map((s) => s.id)).toEqual(
      Array.from({ length: 10 }, (_, i) => `MMR-s${String(i + 1)}`),
    );
  });

  test('an archived requester is nulled on read (B1d)', async () => {
    await seedbed('MMR');
    await seedbed('REQ');
    await fileSeed(store, { kind: 'bug', project: 'MMR', requester: 'REQ', title: 's' });
    let seed = await getSeed(store, 'MMR-s1');
    expect(seed.requester).toBe('REQ');

    await archiveProject(store, await pidOf('REQ'), 'shelved');
    seed = await getSeed(store, 'MMR-s1');
    expect(seed.requester).toBeNull(); // active-only visibility: archived → nulled on read
  });

  test('the create echo normalizes description to the read-back semantics (MMR-251)', async () => {
    await seedbed();
    // A padded/blank-framed description: the echo must equal what a subsequent load
    // returns (parseDescriptionSection trims + blanks → null), not the raw input.
    const filed = await fileSeed(store, {
      description: '  padded \n',
      kind: 'idea',
      project: 'MMR',
      requester: null,
      title: 'has description',
    });
    const loaded = await getSeed(store, filed.id, { content: true });
    expect(filed.description).toBe('padded');
    expect(filed.description).toBe(loaded.description);

    // A blank-after-trim description normalizes to null on the echo, matching the load.
    const blank = await fileSeed(store, {
      description: '   \n',
      kind: 'idea',
      project: 'MMR',
      requester: null,
      title: 'blank description',
    });
    const blankLoaded = await getSeed(store, blank.id, { content: true });
    expect(blank.description).toBeNull();
    expect(blank.description).toBe(blankLoaded.description);
  });
});

describe('parking a seed (MMR-473)', () => {
  test('park moves an untriaged seed to parked; unpark returns it to untriaged', async () => {
    await seedbed();
    await fileSeed(store, { kind: 'idea', project: 'MMR', requester: null, title: 'someday' });

    const parked = await parkSeed(store, 'MMR-s1', 'not now');
    expect(parked.lifecycle).toBe('parked');
    expect(seedLane(parked)).toBe('parked');

    const unparked = await unparkSeed(store, 'MMR-s1');
    expect(unparked.lifecycle).toBe('new');
    expect(seedLane(unparked)).toBe('untriaged');
  });

  test('the park reason is optional and recorded in the seed history', async () => {
    await seedbed();
    await fileSeed(store, { kind: 'idea', project: 'MMR', requester: null, title: 'a' });
    await fileSeed(store, { kind: 'idea', project: 'MMR', requester: null, title: 'b' });
    await parkSeed(store, 'MMR-s1', 'after the console rebuild');
    await parkSeed(store, 'MMR-s2');

    const history = await store.seeds.loadHistory('MMR', 1);
    expect(history?.at(-1)).toMatchObject({
      from: 'new',
      reason: 'after the console rebuild',
      to: 'parked',
    });
    expect((await store.seeds.loadHistory('MMR', 2))?.at(-1)).toMatchObject({
      reason: null,
      to: 'parked',
    });
  });

  test('a parked seed leaves the default queue but is listed by --status parked', async () => {
    await seedbed();
    await fileSeed(store, { kind: 'idea', project: 'MMR', requester: null, title: 'kept' });
    await fileSeed(store, {
      description: 'come back after v1',
      kind: 'bug',
      project: 'MMR',
      requester: null,
      title: 'later',
    });
    await parkSeed(store, 'MMR-s2');

    expect((await listSeeds(store, { project: 'MMR' })).map((s) => s.id)).toEqual(['MMR-s1']);
    const parked = await listSeeds(store, { project: 'MMR', status: 'parked' });
    expect(parked.map((s) => s.id)).toEqual(['MMR-s2']);
    // A parked seed is still a live record: it carries its lede like any queued seed.
    expect(parked[0]?.lede).toBe('come back after v1');
    const all = await listSeeds(store, { project: 'MMR', status: 'all' });
    expect(all.map((s) => s.id)).toEqual(['MMR-s1', 'MMR-s2']);
  });

  test('a parked seed can be promoted, resolved, or rejected without unparking', async () => {
    const { phaseRef: parent } = await seedbed();
    for (const title of ['promote me', 'resolve me', 'reject me']) {
      await fileSeed(store, { kind: 'idea', project: 'MMR', requester: null, title });
    }
    for (const id of ['MMR-s1', 'MMR-s2', 'MMR-s3']) {
      await parkSeed(store, id);
    }

    const promoted = await promoteSeed(store, 'MMR-s1', { parent });
    expect(promoted.seed.lifecycle).toBe('promoted');
    expect((await store.seeds.loadHistory('MMR', 1))?.at(-1)).toMatchObject({
      from: 'parked',
      to: 'promoted',
    });
    expect((await transitionSeed(store, 'MMR-s2', 'resolved', 'done already')).lifecycle).toBe(
      'resolved',
    );
    expect((await transitionSeed(store, 'MMR-s3', 'rejected', 'no')).lifecycle).toBe('rejected');
  });

  test('only an untriaged seed parks, and only a parked seed unparks', async () => {
    const { phaseRef: parent } = await seedbed();
    await fileSeed(store, { kind: 'idea', project: 'MMR', requester: null, title: 'promoted' });
    await fileSeed(store, { kind: 'idea', project: 'MMR', requester: null, title: 'resolved' });
    await fileSeed(store, { kind: 'idea', project: 'MMR', requester: null, title: 'new' });
    await promoteSeed(store, 'MMR-s1', { parent });
    await transitionSeed(store, 'MMR-s2', 'resolved', 'fixed');
    await parkSeed(store, 'MMR-s3');

    expect(await rejectMessage(() => parkSeed(store, 'MMR-s1'))).toMatch(/cannot move promoted/);
    expect(await rejectMessage(() => parkSeed(store, 'MMR-s2'))).toMatch(/cannot move resolved/);
    expect(await rejectMessage(() => parkSeed(store, 'MMR-s3'))).toMatch(/cannot move parked/);
    expect(await rejectMessage(() => unparkSeed(store, 'MMR-s1'))).toMatch(/not parked/);
  });

  test('a parked seed can still be edited', async () => {
    await seedbed();
    await fileSeed(store, { kind: 'idea', project: 'MMR', requester: null, title: 'rough' });
    await parkSeed(store, 'MMR-s1');
    const updated = await updateSeed(store, 'MMR-s1', { title: 'sharper' });
    expect(updated.title).toBe('sharper');
    expect(updated.lifecycle).toBe('parked');
  });

  test('an archived board refuses park and unpark', async () => {
    await seedbed();
    await fileSeed(store, { kind: 'idea', project: 'MMR', requester: null, title: 's' });
    await archiveProject(store, await pidOf('MMR'));
    const archived = await rejectCode(() => transitionSeed(store, 'MMR-s1', 'rejected', 'x'));
    expect(await rejectCode(() => parkSeed(store, 'MMR-s1'))).toBe(archived);
    // The board refusal comes first: an archived board never reveals a seed's state.
    expect(await rejectCode(() => unparkSeed(store, 'MMR-s1'))).toBe(archived);
    expect(await rejectMessage(() => unparkSeed(store, 'MMR-s1'))).toMatch(/archived/);
  });
});

/** Resolve a node's canonical stem from its rendered `KEY-seq` over the module store. */
async function idOf(ref: string): Promise<string> {
  const node = findNodeInSet(deriveSet(await store.loadWorkingSet()), ref);
  if (node === undefined) {
    throw new Error(`no node ${ref}`);
  }
  return node.id;
}
