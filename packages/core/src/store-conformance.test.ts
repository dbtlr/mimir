import { afterEach, beforeAll, expect, test } from 'bun:test';

import { sql } from 'kysely';

import { createProject, createTask } from './create';
import { LocalEngine } from './engine';
import type { StoreExport } from './export';
import { canonicalJson } from './export';
import { postgresDialect } from './store-postgres/dialect';
import { bootPglite, createPgliteTestStore } from './store-postgres/testing';
import type { Backend, Instance, SharedStore } from './testing/conformance';
import {
  backends,
  errorOf,
  observe,
  refusalOf,
  seedWorkingSet,
  sharedSeededStore,
  sqliteInstance,
  withoutStamp,
} from './testing/conformance';
import { documentSource, textSource } from './transfer-source';

/**
 * The `Store`-seam conformance oracle — the contract suite
 * every backend must satisfy, starting with export/import (Decision 4). It is
 * the thing that holds two backends behaviorally identical, so it is written
 * against the seam alone: the harness (backend table, fixture, observation)
 * lives in `testing/conformance.ts`, and MMR-379 adds the `postgres` arm by
 * adding one row there.
 */

beforeAll(bootPglite);

/**
 * Each backend's seeded source, shared by every case that imports from it: the
 * cases only export and observe the source, and import into a target of their
 * own.
 */
const sources = new Map<string, SharedStore>();

// One describe-free loop per backend.
// oxlint-disable-next-line vitest/prefer-each
for (const backend of backends) {
  const source = sharedSeededStore(backend, seedWorkingSet);
  sources.set(backend.name, source);
  const instances: Instance[] = [];
  const fresh = async (): Promise<Instance> => {
    const instance = await backend.make();
    instances.push(instance);
    return instance;
  };
  afterEach(async () => {
    while (instances.length > 0) {
      await instances.pop()?.close();
    }
  });

  test(`${backend.name}: export → import into a fresh store round-trips every collection`, async () => {
    const { document } = source;

    const target = await fresh();
    const report = await target.store.import(documentSource(document), {
      dryRun: false,
      mode: 'fresh',
    });
    expect(report.applied).toBe(true);
    expect(report.mode).toBe('fresh');
    expect(report.skipped).toBe(0);
    expect(report.created).toBeGreaterThan(0);

    expect(await observe(target.store)).toEqual(await observe(source.store));

    // A re-export of the target is the same document but for its stamp.
    const second = await target.store.export();
    expect(withoutStamp(second)).toEqual(withoutStamp(document));
    expect(second.exported_at).not.toBe('');

    // The counters state the allocation high-water mark per kind.
    const mmr = document.projects.find((project) => project.key === 'MMR');
    expect(mmr?.counters).toEqual({
      artifact: 2,
      brief: 3,
      decision: 0,
      delivery: 0,
      guidance_change: 0,
      guidance_rule: 0,
      node: 4,
      seed: 1,
    });
  });

  test(`${backend.name}: a create after an import never collides with an imported identity`, async () => {
    const { document } = source;
    const target = await fresh();
    await target.store.import(documentSource(document), { dryRun: false, mode: 'fresh' });

    const importedNodes = new Set(document.nodes.map((node) => node.id));
    const importedArtifacts = new Set(
      document.artifacts.map((artifact) => `${artifact.key}-a${String(artifact.seq)}`),
    );
    const importedSeeds = new Set(document.seeds.map((seed) => `${seed.key}-s${String(seed.seq)}`));

    const phase = document.nodes.find((node) => node.type === 'phase');
    expect(phase).toBeDefined();
    const task = await createTask(target.store, {
      parentId: phase?.id ?? '',
      title: 'after the import',
    });
    const artifact = await target.store.artifacts.create({
      content: 'later',
      key: 'MMR',
      links: [],
      tags: [],
      title: 'Later',
    });
    const seed = await target.store.seeds.create({
      description: null,
      key: 'MMR',
      kind: 'idea',
      requester: null,
      title: 'Later seed',
    });

    expect(importedNodes.has(task.id)).toBe(false);
    expect(importedArtifacts.has(`${artifact.key}-a${String(artifact.seq)}`)).toBe(false);
    expect(importedSeeds.has(`${seed.key}-s${String(seed.seq)}`)).toBe(false);
    // Not merely distinct — past the imported high-water mark of each kind.
    expect(task.seq).toBeGreaterThan(document.projects[0]?.counters.node ?? 0);
  });

  test(`${backend.name}: a create after an import clears the sequences even when the document's counters lag`, async () => {
    // A hand-edited or foreign-backend document can carry a counter BELOW the
    // highest sequence it also carries. A backend that stored the counter
    // verbatim would then re-hand an identity the same import just wrote, and
    // the next create would collide (MMR-379).
    const { document } = source;
    const lowered: StoreExport = {
      ...document,
      projects: document.projects.map((project) => ({
        ...project,
        counters: {
          artifact: 0,
          brief: 0,
          decision: 0,
          delivery: 0,
          guidance_change: 0,
          guidance_rule: 0,
          node: 0,
          seed: 0,
        },
      })),
    };

    const target = await fresh();
    await target.store.import(documentSource(lowered), { dryRun: false, mode: 'fresh' });

    const phase = document.nodes.find((node) => node.type === 'phase');
    const task = await createTask(target.store, {
      parentId: phase?.id ?? '',
      title: 'after the lowered import',
    });
    const artifact = await target.store.artifacts.create({
      content: 'later',
      key: 'MMR',
      links: [],
      tags: [],
      title: 'Later',
    });
    const seed = await target.store.seeds.create({
      description: null,
      key: 'MMR',
      kind: 'idea',
      requester: null,
      title: 'Later seed',
    });

    const mmr = document.projects.find((project) => project.key === 'MMR');
    expect(task.seq).toBeGreaterThan(mmr?.counters.node ?? 0);
    expect(artifact.seq).toBeGreaterThan(mmr?.counters.artifact ?? 0);
    expect(seed.seq).toBeGreaterThan(mmr?.counters.seed ?? 0);
    // And nothing was lost to the collision the stored counter would have
    // made: the new task took an identity no imported node holds, so every
    // imported node is still addressable beside it.
    const stems = new Set((await target.store.loadWorkingSet()).nodes.map((node) => node.id));
    expect(document.nodes.filter((node) => !stems.has(node.id))).toEqual([]);
    expect(stems.has(task.id)).toBe(true);
    expect(stems.size).toBe(document.nodes.length + 1);
  });

  test(`${backend.name}: a fresh import refuses when an imported project already exists`, async () => {
    const { document } = source;

    const target = await fresh();
    await createProject(target.store, { description: null, key: 'MMR', name: 'Occupied' });
    const before = await observe(target.store);

    expect(
      await refusalOf(
        target.store.import(documentSource(document), { dryRun: false, mode: 'fresh' }),
      ),
    ).toContain('MMR');
    // Refused BEFORE writing anything.
    expect(await observe(target.store)).toEqual(before);
  });

  // PostgreSQL text and jsonb cannot store a NUL and SQLite can (MMR-831): the
  // shared stored-text rule refuses it as a validation error on both, rather
  // than a raw database error on this one, and writes nothing.
  test(`${backend.name}: a write holding a NUL is refused as validation and writes nothing`, async () => {
    const target = await fresh();
    const engine = new LocalEngine(target.store);
    await engine.create({ key: 'NUL', name: 'Nul', type: 'project' });
    const before = await observe(target.store);

    const named = await errorOf(engine.create({ key: 'ZZZ', name: 'a\u0000b', type: 'project' }));
    const described = await errorOf(engine.updateProject({ description: 'a\u0000b', id: 'NUL' }));

    expect([named.code, described.code]).toEqual(['validation', 'validation']);
    expect(named.message).toContain('name contains a NUL character');
    expect(described.message).toContain('description contains a NUL character');
    expect(await observe(target.store)).toEqual(before);
  });

  test(`${backend.name}: a document holding a NUL is refused before any write, naming the record and field`, async () => {
    const { document } = source;
    const task = document.nodes.find((node) => node.type === 'task');
    if (task === undefined) {
      throw new Error('the fixture must export a task');
    }
    const poisoned: StoreExport = structuredClone(document);
    for (const node of poisoned.nodes) {
      if (node.id === task.id) {
        Object.assign(node, { title: 'a\u0000b' });
      }
    }

    const target = await fresh();
    const before = await observe(target.store);
    const refusal = await errorOf(
      target.store.import(documentSource(poisoned), { dryRun: false, mode: 'fresh' }),
    );

    expect(refusal.code).toBe('validation');
    expect(refusal.message).toContain(`nodes ${task.id} title contains a NUL character`);
    expect(await observe(target.store)).toEqual(before);
  });

  // A file carries a NUL as the JSON escape \u0000, and an artifact body is
  // streamed out of the document before it is validated.
  test(`${backend.name}: a JSON file holding an escaped NUL is refused, in a record and in an artifact body`, async () => {
    const { document } = source;
    const task = document.nodes.find((node) => node.type === 'task');
    const artifact = document.artifacts.at(0);
    if (task === undefined || artifact === undefined) {
      throw new Error('the fixture must export a task and an artifact');
    }
    // JSON.stringify writes the NUL as the escape \\u0000, as a file carries it.
    const titledDocument = structuredClone(document);
    for (const node of titledDocument.nodes) {
      if (node.id === task.id) {
        Object.assign(node, { title: 'a\u0000b' });
      }
    }
    const bodiedDocument = structuredClone(document);
    Object.assign(bodiedDocument.artifacts[0] ?? {}, { content: 'a\u0000b' });
    const titled = JSON.stringify(titledDocument);
    const bodied = JSON.stringify(bodiedDocument);
    expect(titled).toContain(String.raw`\u0000`);
    expect(bodied).toContain(String.raw`\u0000`);

    const target = await fresh();
    const before = await observe(target.store);
    const record = await errorOf(
      target.store.import(textSource(titled), { dryRun: false, mode: 'fresh' }),
    );
    const body = await errorOf(
      target.store.import(textSource(bodied), { dryRun: false, mode: 'fresh' }),
    );

    expect([record.code, body.code]).toEqual(['validation', 'validation']);
    expect(record.message).toContain(`nodes ${task.id} title contains a NUL character`);
    expect(body.message).toContain(
      `artifacts ${artifact.key}-a${String(artifact.seq)} content contains a NUL character`,
    );
    expect(await observe(target.store)).toEqual(before);
  });

  // The parse refuses this document before a record is written (transfer-validate.test.ts
  // owns the rule). It stays here, on each backend, as the store-level case that a
  // refused import leaves the target untouched.
  test(`${backend.name}: an import refuses a document claiming one identity twice`, async () => {
    const { document } = source;
    const first = document.artifacts.at(0);
    if (first === undefined) {
      throw new Error('the fixture must export at least one artifact');
    }
    const doubled: StoreExport = {
      ...document,
      artifacts: [...document.artifacts, { ...first, title: 'Impostor' }],
    };

    const target = await fresh();
    const before = await observe(target.store);
    expect(
      await refusalOf(
        target.store.import(documentSource(doubled), { dryRun: false, mode: 'fresh' }),
      ),
    ).toContain('MMR-a1');
    // Refused BEFORE writing anything — the alternative is a half-written
    // target for a fault that was visible in the document all along.
    expect(await observe(target.store)).toEqual(before);
  });

  test(`${backend.name}: resume skips identical documents and refuses a differing one`, async () => {
    const { document } = source;

    const target = await fresh();
    const first = await target.store.import(documentSource(document), {
      dryRun: false,
      mode: 'fresh',
    });

    const resumed = await target.store.import(documentSource(document), {
      dryRun: false,
      mode: 'resume',
    });
    expect(resumed).toEqual({
      applied: true,
      created: 0,
      mode: 'resume',
      skipped: first.created,
    });
    expect(await observe(target.store)).toEqual(await observe(source.store));

    // A record the target holds differently is a conflict, never a skip.
    const differing: StoreExport = {
      ...document,
      nodes: document.nodes.map((node) =>
        node.id === 'MMR-4' ? Object.assign(structuredClone(node), { title: 'Imported' }) : node,
      ),
    };
    expect(
      await refusalOf(
        target.store.import(documentSource(differing), { dryRun: false, mode: 'resume' }),
      ),
    ).toContain('MMR-4');
  });

  // A resume compares artifact bodies in SQL, staged against stored (MMR-953),
  // so the comparison rests on each engine's text equality.
  test(`${backend.name}: resume skips an identical artifact and refuses one whose body differs`, async () => {
    const { document } = source;
    const target = await fresh();
    const rewritten: StoreExport = {
      ...document,
      artifacts: document.artifacts.map((artifact) =>
        artifact.seq === 2 ? { ...artifact, content: `${artifact.content} rewritten` } : artifact,
      ),
    };
    await target.store.import(documentSource(rewritten), { dryRun: false, mode: 'fresh' });
    const before = await observe(target.store);

    expect(
      await refusalOf(
        target.store.import(documentSource(document), { dryRun: false, mode: 'resume' }),
      ),
    ).toContain('MMR-a2 already exists and differs from the transfer document');
    expect(await observe(target.store)).toEqual(before);
    // MMR-a1's body is the stored one, so the resume skips it and everything else.
    const resumed = await target.store.import(documentSource(rewritten), {
      dryRun: false,
      mode: 'resume',
    });
    expect(resumed.created).toBe(0);
    expect(withoutStamp(await target.store.export())).toEqual(withoutStamp(rewritten));
  });

  test(`${backend.name}: a dry-run fresh import previews the apply and writes nothing`, async () => {
    const { document } = source;

    const target = await fresh();
    const empty = await observe(target.store);
    const preview = await target.store.import(documentSource(document), {
      dryRun: true,
      mode: 'fresh',
    });
    expect(preview.applied).toBe(false);
    expect(preview.created).toBeGreaterThan(0);
    expect(preview.skipped).toBe(0);
    // Nothing written, so the target is still the empty store a `fresh`
    // import owns — the very same call runs next, and cannot collide.
    expect(await observe(target.store)).toEqual(empty);

    const applied = await target.store.import(documentSource(document), {
      dryRun: false,
      mode: 'fresh',
    });
    expect(applied).toEqual({ ...preview, applied: true });
    // The stored facts, compared as the transfer document rather than through
    // `observe`: a rolled-back preview still consumes a backend's internal row
    // sequence (a PostgreSQL sequence is not transactional), and the resume
    // cursor `observe` reads echoes that row id. The FACTS are identical.
    expect(withoutStamp(await target.store.export())).toEqual(withoutStamp(document));
  });

  test(`${backend.name}: a dry-run resume previews the resume that finishes a half-written target`, async () => {
    const { document } = source;

    // The half-written target a failed import leaves, staged
    // through the seam rather than through one backend's substrate: the
    // projects and nodes landed and the artifacts, seeds, and pads did not.
    const target = await fresh();
    await target.store.import(
      documentSource({ ...document, artifacts: [], scratchpads: [], seeds: [] }),
      { dryRun: false, mode: 'fresh' },
    );
    const half = await observe(target.store);

    const preview = await target.store.import(documentSource(document), {
      dryRun: true,
      mode: 'resume',
    });
    expect(preview.applied).toBe(false);
    expect(preview.created).toBeGreaterThan(0);
    expect(preview.skipped).toBeGreaterThan(0);
    expect(await observe(target.store)).toEqual(half);

    const applied = await target.store.import(documentSource(document), {
      dryRun: false,
      mode: 'resume',
    });
    expect(applied).toEqual({ ...preview, applied: true });
    expect(await observe(target.store)).toEqual(await observe(source.store));
  });

  test(`${backend.name}: a dry run refuses exactly what the apply refuses`, async () => {
    const { document } = source;

    // The fresh fence: a project the target already holds.
    const occupied = await fresh();
    await createProject(occupied.store, { description: null, key: 'MMR', name: 'Occupied' });
    const before = await observe(occupied.store);
    const fenced = await refusalOf(
      occupied.store.import(documentSource(document), { dryRun: true, mode: 'fresh' }),
    );
    expect(fenced).toContain('MMR');
    expect(fenced).toBe(
      await refusalOf(
        occupied.store.import(documentSource(document), { dryRun: false, mode: 'fresh' }),
      ),
    );
    expect(await observe(occupied.store)).toEqual(before);

    // The resume fence: a record present under an imported identity whose
    // content is not the one the document brings.
    const drifted = await fresh();
    await drifted.store.import(
      documentSource({
        ...document,
        artifacts: document.artifacts.map((artifact) =>
          artifact.seq === 1 ? { ...artifact, title: 'Impostor' } : artifact,
        ),
      }),
      { dryRun: false, mode: 'fresh' },
    );
    const staged = await observe(drifted.store);
    const differing = await refusalOf(
      drifted.store.import(documentSource(document), { dryRun: true, mode: 'resume' }),
    );
    expect(differing).toContain('MMR-a1');
    expect(differing).toBe(
      await refusalOf(
        drifted.store.import(documentSource(document), { dryRun: false, mode: 'resume' }),
      ),
    );
    expect(await observe(drifted.store)).toEqual(staged);
  });
}

// ── Across backends ─────────────────────────────────────────────────────────
//
// The per-backend cases above prove each backend round-trips ITSELF. The
// migration crosses backends, and a collection order or
// a set order one backend emits and the other does not is invisible to a
// self round trip: it surfaced only on a real vault imported into Postgres
// (MMR-380), where the re-export differed and a resume then refused on a
// record that was the same set in a different order. So every ordered pair of
// backends must emit the same document for the same facts.
for (const source of backends) {
  for (const target of backends) {
    if (source.name === target.name) {
      continue;
    }
    crossBackendCase(source, target);
  }
}

function crossBackendCase(source: Backend, target: Backend): void {
  test(`${source.name} → ${target.name}: the import re-exports the source's document, and a resume of it is a no-op`, async () => {
    const from = sources.get(source.name);
    if (from === undefined) {
      throw new Error(`no shared source for ${source.name}`);
    }
    const { document } = from;
    const to = await target.make();
    try {
      await to.store.import(documentSource(document), { dryRun: false, mode: 'fresh' });
      const reexported = await to.store.export();
      expect(withoutStamp(reexported)).toEqual(withoutStamp(document));
      // Equal as values AND as bytes: each backend builds its records its own
      // way, so the two documents carry their keys in different orders, and
      // the file writer's `canonicalJson` is what makes a `diff` of two
      // backups of the same board read as no change at all.
      expect(canonicalJson(withoutStamp(reexported))).toBe(canonicalJson(withoutStamp(document)));

      // The document the target now holds IS the one imported, so a resume
      // finds every record present and identical — nothing to refuse.
      const resumed = await to.store.import(documentSource(document), {
        dryRun: false,
        mode: 'resume',
      });
      expect(resumed).toEqual({
        applied: true,
        created: 0,
        mode: 'resume',
        skipped: resumed.skipped,
      });
      expect(resumed.skipped).toBeGreaterThan(0);
    } finally {
      await to.close();
    }
  });
}

test('postgres: databaseInstant reads statement time inside a transaction', async () => {
  const { close, db } = await createPgliteTestStore();
  try {
    const [first, second] = await postgresDialect.write(db, async (tx) => {
      const read = async () =>
        (await sql<{ at: string }>`select ${postgresDialect.databaseInstant()} as at`.execute(tx))
          .rows[0]?.at ?? '';
      const before = await read();
      await sql`select pg_sleep(0.05)`.execute(tx);
      return [before, await read()];
    });
    expect(Date.parse(second)).toBeGreaterThan(Date.parse(first));
  } finally {
    await close();
  }
});

test('postgres: dialect.instant filters zone-offset session timestamps by instant', async () => {
  const source = await sqliteInstance();
  const target = await createPgliteTestStore();
  try {
    await createProject(source.store, { key: 'BRD', name: 'Board' });
    for (let i = 0; i < 8; i++) {
      await source.store.artifacts.create({
        content: 'Session',
        key: 'BRD',
        links: [],
        tags: ['session_summary'],
        title: `Session ${i}`,
      });
    }
    const document = structuredClone(await source.store.export());
    const stamps = [
      // Six inside the window (fills the 6-session fallback floor).
      ...Array.from({ length: 6 }, (_, i) => `2026-11-15T0${i}:00:00.000Z`),
      // 01:00Z, before the 05:00Z window opens, though its text sorts after.
      '2026-11-14T06:00:00.000+05:00',
      // 22:00Z, before the 2026-11-21T00:00:00Z window closes, though its text sorts after.
      '2026-11-21T03:00:00.000+05:00',
    ];
    for (const artifact of document.artifacts) {
      artifact.created_at = stamps[artifact.seq - 1] ?? artifact.created_at;
    }
    await target.store.import(documentSource(document), { dryRun: false, mode: 'fresh' });
    await target.store.packedPage.read('BRD', async (_workingSet, queries) => {
      const sessions = await queries.sessions({
        from: '2026-11-14T05:00:00.000Z',
        until: '2026-11-21T00:00:00.000Z',
      });
      expect(sessions.rows.map((row) => row.id).toSorted()).toEqual([
        'BRD-a1',
        'BRD-a2',
        'BRD-a3',
        'BRD-a4',
        'BRD-a5',
        'BRD-a6',
        'BRD-a8',
      ]);
    });
  } finally {
    await source.close();
    await target.close();
  }
});
