import { Database } from 'bun:sqlite';
import { beforeAll, expect, test } from 'bun:test';

import { Kysely, sql } from 'kysely';

import { postgresDialect } from '../store-postgres/dialect';
import { createPgliteDialect } from '../store-postgres/pglite';
import { bootEmptyPglite, createEmptyPglite } from '../store-postgres/testing';
import { sqliteDialect } from '../store-sqlite/dialect';
import { createBunSqliteDialect } from '../store-sqlite/driver';
import { MIGRATIONS } from './migrations';
import { upgradeSchema } from './migrator';
import type { DB } from './schema';

/**
 * The rewrite of stored push mutes is SQL text replacement, so it runs on both
 * dialects.
 */

beforeAll(bootEmptyPglite);

/** A stored `muted_kinds` before the upgrade, and what it holds after. */
const CASES: readonly (readonly [before: string, after: string])[] = [
  ['["task_blocked"]', '["blocked_holding","blocked"]'],
  ['["decisions"]', '["decisions_milestone","decisions"]'],
  ['["task_needs_answers"]', '["needs_answers"]'],
  ['["briefs"]', '["brief"]'],
  ['["delivery_stopped"]', '["delivery_stopped"]'],
  ['[]', '[]'],
  [
    '["delivery_stopped","decisions","task_blocked","task_needs_answers","briefs"]',
    '["delivery_stopped","decisions_milestone","decisions","blocked_holding","blocked","needs_answers","brief"]',
  ],
  // A value that is not JSON must not stop the upgrade.
  ['not json', 'not json'],
];

test.each([
  { dialect: sqliteDialect, name: 'sqlite' },
  { dialect: postgresDialect, name: 'postgres' },
])('0034 rewrites stored push mutes to inbox kinds ($name)', async ({ dialect }) => {
  const db = new Kysely<DB>({
    dialect:
      dialect === sqliteDialect
        ? createBunSqliteDialect(new Database(':memory:'))
        : createPgliteDialect(await createEmptyPglite()),
  });
  try {
    for (const migration of MIGRATIONS.filter((m) => m.version <= 33)) {
      for (const statement of dialect.migrations[migration.name]) {
        await sql.raw(statement).execute(db);
      }
      await db
        .insertInto('schema_version')
        .values({ applied_at: 't', version: migration.version })
        .execute();
    }
    for (const [index, [before]] of CASES.entries()) {
      await db
        .insertInto('push_subscriptions')
        .values({
          auth: 'a',
          created_at: 't',
          endpoint: `https://push.example/${String(index)}`,
          label: 'Phone',
          muted_kinds: before,
          p256dh: 'p',
          server_key: 'k',
        })
        .execute();
    }
    await upgradeSchema(db, dialect);
    const rows = await db
      .selectFrom('push_subscriptions')
      .select('muted_kinds')
      .orderBy('endpoint')
      .execute();
    expect(rows.map((row) => row.muted_kinds)).toEqual(CASES.map(([, after]) => after));
  } finally {
    await db.destroy();
  }
});
