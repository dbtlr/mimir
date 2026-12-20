import { afterAll, beforeAll, expect, test } from 'bun:test';

import { createProject } from '../create';
import type { InboxEntry } from '../inbox/store';
import { createPgliteTestStore, bootPglite } from '../store-postgres/testing';
import { createSqliteTestStore } from '../store-sqlite/testing';

beforeAll(bootPglite);

/**
 * The one rule of inbox entries that rests on a SQL constraint: at most one
 * entry is open for a subject and kind, and a second open writes nothing. It
 * runs on both backends because each enforces it with its own partial unique
 * index. Every other entry rule is a store case on SQLite
 * (intent/inbox-check.conformance.test.ts).
 */

const backends = [
  { make: createPgliteTestStore, name: 'postgres' },
  { make: createSqliteTestStore, name: 'sqlite' },
];

const AT = '2026-12-20T09:00:00.000Z';
const LATER = '2026-12-20T10:00:00.000Z';

const closers: (() => Promise<void>)[] = [];
afterAll(async () => {
  for (const close of closers) {
    await close();
  }
});

test.each(backends)(
  'a second open for one subject and kind writes nothing until the first ends ($name)',
  async ({ make }) => {
    const { close, store } = await make();
    closers.push(close);
    await createProject(store, { key: 'TST', name: 'Test' });
    const input = { at: AT, kind: 'blocked', project: 'TST', subject: 'TST-1' } as const;
    const first = await store.inbox.open(input);
    expect(await store.inbox.open({ ...input, at: LATER })).toBeUndefined();
    expect(await store.inbox.listOpen()).toEqual([first as InboxEntry]);
    // Another kind for the same subject is a different key.
    const heavier = await store.inbox.open({ ...input, kind: 'blocked_holding' });
    await store.inbox.end(first?.id ?? 0, LATER);
    const reopened = await store.inbox.open({ ...input, at: LATER });
    // Ids only ascend: Postgres spends one on the skipped insert, so the gap is not asserted.
    expect(heavier?.id).toBeGreaterThan(first?.id ?? 0);
    expect(reopened?.id).toBeGreaterThan(heavier?.id ?? 0);
    expect(await store.inbox.listOpen()).toEqual([heavier, reopened] as InboxEntry[]);
  },
);
