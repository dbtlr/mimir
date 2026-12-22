import { afterEach, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';

import { createAccessGrantStore } from './access-grants';
import { createProject } from './create';
import { createHostSecretStore } from './host-secrets';
import { createKindSettingStore } from './kind-settings';
import { createPushSubscriptionStore } from './push-subscriptions';
import { createRunStore } from './runs';
import type { AdmitRun } from './runs';
import { sqliteDialect } from './store-sqlite/dialect';
import { createSqliteTestStore } from './store-sqlite/testing';
import type { SqliteTestStore } from './store-sqlite/testing';
import { pairTestDevice } from './testing/store';
import { createTokenStore } from './tokens';
import { documentSource } from './transfer-source';

/**
 * Host state never travels. Device tokens, access grants, pairing requests, host
 * secrets, and runs belong to the host that holds them: an export carries none of them, and
 * an import leaves the target's own untouched even when the document carries
 * rows for them. Runs on SQLite alone: the export and import are shared SQL.
 */

const open: SqliteTestStore[] = [];
afterEach(async () => {
  for (const handle of open.splice(0)) {
    await handle.close();
  }
});

const clock = () => '2026-11-01T12:00:00.000Z';
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

const admission = (id: string, runner: string): AdmitRun => ({
  budget: {
    dailyTokens: Number.MAX_SAFE_INTEGER,
    since: '2026-11-01T00:00:00.000Z',
  },
  id,
  kind: 'groom',
  model: 'opus',
  project: 'MMR',
  reservedTokens: 1000,
  runner,
  staleAfterMs: 60_000,
  task: 'MMR-1',
  trigger: 'console',
});

/** A store (with a project only when asked, so a fresh import can land) seeded with one device, one pending pairing, one secret, one kind setting, and one run, all named by `label`. */
async function host(label: string, seedProject: boolean) {
  const handle = await createSqliteTestStore();
  open.push(handle);
  const { db, store } = handle;
  const tokens = createTokenStore({ clock, db, dialect: sqliteDialect });
  const secrets = createHostSecretStore({ clock, db, dialect: sqliteDialect });
  const runs = createRunStore({ clock, db, dialect: sqliteDialect });
  const pushSubscriptions = createPushSubscriptionStore({
    clock,
    db,
    dialect: sqliteDialect,
  });
  const kindSettings = createKindSettingStore({ db, dialect: sqliteDialect });
  const accessGrants = createAccessGrantStore({ clock, db, dialect: sqliteDialect });
  if (seedProject) {
    await createProject(store, { key: 'MMR', name: 'Mimir' });
    await accessGrants.create({ access: 'read', name: `${label}-grant`, projects: ['MMR'] });
  }
  const token = await pairTestDevice(tokens, `${label}-device`);
  const pending = await tokens.request(`${label}-pending`);
  await secrets.write(`${label}.oauth`, `v1.${label}-sealed`);
  // Each host changes a different kind, so a setting that travelled would show.
  await kindSettings.set(label === 'source' ? 'brief' : 'blocked', 'push', true);
  await runs.admit(admission(`${label}-run`, `${label}-runner`));
  await pushSubscriptions.subscribe(
    {
      auth: 'a',
      endpoint: `https://push.example/${label}`,
      label,
      p256dh: 'p',
      serverKey: 'k',
    },
    5,
  );
  return {
    accessGrants,
    db,
    kindSettings,
    pending,
    pushSubscriptions,
    runs,
    secrets,
    store,
    token,
    tokens,
  };
}

test('tokens, access grants, host secrets, kind settings, and runs stay out of the transfer document, and an import leaves the target’s own intact', async () => {
  const source = await host('source', true);
  const document = await source.store.export();

  const exported = JSON.stringify(document);
  // Tokens: the secret, its stored hash, the device name, the pairing request.
  expect(exported).not.toContain(source.token);
  expect(exported).not.toContain(hash(source.token));
  expect(exported).not.toContain('source-device');
  expect(exported).not.toContain('source-pending');
  expect(exported).not.toContain(hash(source.pending.poll_secret));
  // Access grants: the name.
  expect(exported).not.toContain('source-grant');
  // Host secrets: the name and the sealed text.
  expect(exported).not.toContain('source.oauth');
  expect(exported).not.toContain('v1.source-sealed');
  // Runs: the id and the runner.
  expect(exported).not.toContain('source-run');
  // Push subscriptions: the endpoint.
  expect(exported).not.toContain('push.example/source');
  expect(exported).not.toContain('source-runner');
  // Kind settings: the table has no section in the document.
  expect(exported).not.toContain('inbox_kind_setting');

  const target = await host('target', false);
  const before = await target.tokens.list({ all: true });
  // A document that does carry the source's host rows, as an older or hand-built one could.
  const enriched = {
    ...document,
    access_grant: await source.db.selectFrom('access_grant').selectAll().execute(),
    device_tokens: await source.db.selectFrom('device_tokens').selectAll().execute(),
    host_secrets: await source.db.selectFrom('host_secrets').selectAll().execute(),
    inbox_kind_setting: await source.db.selectFrom('inbox_kind_setting').selectAll().execute(),
    pairing_requests: await source.db.selectFrom('pairing_requests').selectAll().execute(),
    push_subscriptions: await source.db.selectFrom('push_subscriptions').selectAll().execute(),
    runs: await source.db.selectFrom('runs').selectAll().execute(),
  };
  await target.store.import(documentSource(enriched), { dryRun: true, mode: 'fresh' });
  await target.store.import(documentSource(enriched), { dryRun: false, mode: 'fresh' });
  await target.store.import(documentSource(enriched), { dryRun: false, mode: 'resume' });

  expect(await target.tokens.list({ all: true })).toEqual(before);
  expect(await target.tokens.verify(source.token)).toBeNull();
  expect(await target.tokens.verify(target.token)).toBe('target-device');
  expect(await target.tokens.approve(target.pending.user_code)).toMatchObject({
    device: 'target-pending',
  });
  expect(await target.accessGrants.list({ all: true })).toEqual([]);
  expect(await target.secrets.read('target.oauth')).toBe('v1.target-sealed');
  expect(await target.secrets.read('source.oauth')).toBeUndefined();
  expect(await target.kindSettings.list()).toEqual([{ kind: 'blocked', push: true }]);
  expect((await target.runs.running())?.id).toBe('target-run');
  expect(await target.runs.get('source-run')).toBeUndefined();
  expect((await target.pushSubscriptions.list()).map((r) => r.endpoint)).toEqual([
    'https://push.example/target',
  ]);
});
