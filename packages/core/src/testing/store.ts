import type { Kysely } from 'kysely';

import { createAccessGrantStore } from '../access-grants';
import type { AccessGrantStore } from '../access-grants';
import type { ArtifactStore } from '../artifacts/store';
import type { DoctorBackend } from '../doctor/contract';
import { createSqlDoctorBackend } from '../doctor/sql/backend';
import type { Store } from '../index';
import { deriveSet, findNodeInSet, resolveProjectKeyInSet } from '../index';
import type { SeedStore } from '../seeds/store';
import type { NodePatch } from '../store';
import type { DB } from '../store-sql/schema';
import { sqliteDialect } from '../store-sqlite/index';
import { createSqliteTestStore } from '../store-sqlite/testing';
import { now } from '../time';
import { createTokenStore } from '../tokens';
import type { TokenStore } from '../tokens';

/**
 * The test substrate: a fresh, migrated SQLite {@link Store} in memory, with the seed and artifact facets and the doctor over the same handle.
 * Mirrors `BuiltStore` — `close()` releases the database. In-process and
 * binary-free, so no suite skips for want of a store.
 */
export type TestStore = {
  store: Store;
  /** The database behind the store, for a fixture that writes what no verb can. */
  db: Kysely<DB>;
  /** The store's seed facet — seed-mutation fixtures drive it directly. */
  seeds: SeedStore;
  /** The store's artifact facet — artifact-mutation fixtures drive it directly. */
  artifacts: ArtifactStore;
  /** The SQL doctor over this store. */
  doctor: DoctorBackend;
  tokens: TokenStore;
  accessGrants: AccessGrantStore;
  /** The database's bytes as they stand, which a later `createTestStore` copies. */
  image: () => Uint8Array;
  close: () => Promise<void>;
};

/** A fresh store, or with `image` a copy of the store whose `image` it is. */
export async function createTestStore(image?: Uint8Array): Promise<TestStore> {
  const test_ = await createSqliteTestStore(image);
  return {
    accessGrants: createAccessGrantStore({ db: test_.db, dialect: sqliteDialect }),
    artifacts: test_.store.artifacts,
    close: test_.close,
    db: test_.db,
    doctor: createSqlDoctorBackend(test_.db, sqliteDialect),
    image: test_.image,
    seeds: test_.store.seeds,
    store: test_.store,
    tokens: createTokenStore({ db: test_.db, dialect: sqliteDialect }),
  };
}

/** Pair a device through request, approval, and poll, and answer its device token. */
export async function pairTestDevice(tokens: TokenStore, device: string): Promise<string> {
  const request = await tokens.request(device);
  if ((await tokens.approve(request.user_code)) === null) {
    throw new Error('fixture pairing approval matched no request');
  }
  const answer = await tokens.poll(request.poll_secret);
  if (answer.status !== 'approved') {
    throw new Error(`fixture pairing poll answered ${answer.status}`);
  }
  return answer.token;
}

/**
 * Resolve a project's canonical key from a fresh working set.
 */
export async function projectIdOf(store: Store, key: string): Promise<string> {
  return resolveProjectKeyInSet(deriveSet(await store.loadWorkingSet()), key);
}

/** Resolve a node's canonical `KEY-seq` stem from a fresh working set. */
export async function nodeIdOf(store: Store, ref: string): Promise<string> {
  const node = findNodeInSet(deriveSet(await store.loadWorkingSet()), ref);
  if (node === undefined) {
    throw new Error(`no node ${ref}`);
  }
  return node.id;
}

/**
 * Raw node patch behind the verbs — for fixtures that force a lifecycle/hold/
 * open_ended state the verbs would gate. Co-writes the `updated_at` stamp the
 * write path's co-write invariant requires (MMR-303): a raw patch of a
 * default-omitted field is an unguarded add on its own, and the writer refuses
 * a guard-less plan. Caller fields win, so an explicit `updated_at` (e.g. a
 * stale-test backdate) overrides the stamp.
 */
export async function rawPatchNode(store: Store, id: string, fields: NodePatch): Promise<void> {
  await store.transact((w) => w.updateNode(id, { updated_at: now(), ...fields }));
}

/**
 * Raw dependency edge behind the verbs — no cycle guard, so corruption and
 * legacy-data fixtures can write shapes `depend` refuses. Stamps the dependent
 * node exactly as the real verb does (MMR-303): a first edge is an unguarded
 * `depends_on` add on its own.
 */
export async function rawDep(store: Store, nodeId: string, dependsOnId: string): Promise<void> {
  await store.transact(async (w) => {
    await w.insertDependency({ depends_on_node_id: dependsOnId, node_id: nodeId });
    await w.updateNode(nodeId, { updated_at: now() });
  });
}

/**
 * A {@link Store} that must never be called (MMR-271): every property read
 * throws. For a suite whose routes never touch storage (asset serving, the
 * port hunt's non-request paths) — a real store must open a database just to
 * construct the fixture; this needs nothing, so those tests run cheaply.
 * A read that *does* reach it fails loudly rather than silently misbehaving,
 * so an accidental new store call surfaces as a clear assertion failure
 * instead of a green test over the wrong data.
 */
export function inertStore(): Store {
  // The Proxy target is never actually read — every trap throws before the
  // empty object underneath is consulted — so asserting it to the full
  // interface here is safe despite looking narrower than `{}`.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return new Proxy<Store>({} as unknown as Store, {
    get(_target, prop) {
      // Symbol reads (e.g. util.inspect's custom hook, `then`) are
      // introspection, not a store call — stay silent so a failing
      // assertion's own error formatting never gets clobbered by this one.
      if (typeof prop === 'symbol') {
        return undefined;
      }
      throw new Error(`inert test store: unexpected read of store.${prop}`);
    },
  });
}
