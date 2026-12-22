import { afterEach, expect, test } from 'bun:test';

import { INBOX_KIND_VALUES } from '@mimir/contract';
import { createKindSettingStore, sqliteDialect } from '@mimir/core';
import { createSqliteTestStore } from '@mimir/core/testing';

import { parseKindSettingChange, resolveKindSettings } from './kind-settings';

const closes: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closes.splice(0)) {
    await close();
  }
});

test('every kind reads its default until set, keeps a set value, and returns to the default on reset', async () => {
  const handle = await createSqliteTestStore();
  closes.push(handle.close);
  const store = createKindSettingStore({ db: handle.db, dialect: sqliteDialect });
  const blocked = async () =>
    (await resolveKindSettings(store)).find((row) => row.kind === 'blocked');
  const unset = {
    badge: true,
    badgeIsDefault: true,
    clearing: 'read' as const,
    kind: 'blocked' as const,
    push: false,
    pushIsDefault: true,
  };

  expect((await resolveKindSettings(store)).map((row) => row.kind)).toEqual([...INBOX_KIND_VALUES]);
  expect(await blocked()).toEqual(unset);

  await store.set('blocked', 'push', true);
  expect(await blocked()).toEqual({ ...unset, push: true, pushIsDefault: false });
  // The second setting of a kind leaves the first one stored.
  await store.set('blocked', 'badge', false);
  expect(await blocked()).toEqual({
    ...unset,
    badge: false,
    badgeIsDefault: false,
    push: true,
    pushIsDefault: false,
  });

  await store.reset('blocked');
  expect(await blocked()).toEqual(unset);
});

test.each([
  { kind: 'nope', name: 'badge', value: true },
  { kind: 'brief', name: 'sound', value: true },
  { kind: 'brief', name: 'push', value: 'on' },
])('a console save of $kind $name $value is refused', (input) => {
  expect(() => parseKindSettingChange(input)).toThrow();
});
