import { beforeAll, expect, test } from 'bun:test';

import { Kysely, sql } from 'kysely';

import { MimirError } from '../errors';
import { MIGRATIONS } from '../store-sql/migrations';
import { postgresDialect } from './dialect';
import { assertSchemaCurrent, readSchemaVersion, SCHEMA_VERSION, upgradeSchema } from './index';
import type { DB } from './index';
import { statements as initStatements } from './migrations/0001-init';
import { createPgliteDialect } from './pglite';
import { bootPglite, createEmptyPglite, createPgliteTestStore } from './testing';

// The migrated snapshot's boot readies the empty one too, from one `initdb`.
beforeAll(bootPglite);

async function freshDb(): Promise<Kysely<DB>> {
  return new Kysely<DB>({ dialect: createPgliteDialect(await createEmptyPglite()) });
}

async function refusalOf(action: Promise<unknown>): Promise<MimirError> {
  const error = await action
    .then(() => new Error('expected a refusal'))
    .catch((reason: unknown) => reason);
  if (!(error instanceof MimirError)) {
    throw error instanceof Error ? error : new Error(String(error));
  }
  return error;
}

test('a fresh database carries no schema version and refuses every read', async () => {
  const db = await freshDb();
  try {
    expect(await readSchemaVersion(db)).toBeNull();
    const refusal = await refusalOf(assertSchemaCurrent(db));
    expect(refusal.message).toBe('the Postgres store has no schema');
    expect(refusal.hint).toBe('start the host once; it creates the store when it starts');
  } finally {
    await db.destroy();
  }
});

test('an upgrade names the migrations it applied and lands the current version', async () => {
  const db = await freshDb();
  try {
    expect(await upgradeSchema(db)).toEqual({
      applied: [
        '0001_init',
        '0002_grooming',
        '0003_block_owner',
        '0004_seed_parked',
        '0005_project_pinned',
        '0006_project_remote',
        '0007_task_queued',
        '0008_main_worker',
        '0009_device_tokens',
        '0010_pairing_requests',
        '0011_terminal_hold',
        '0012_host_secrets',
        '0013_runs',
        '0014_task_staged',
        '0015_delivery',
        '0016_delivery_membership',
        '0017_decision',
        '0018_checklist_item',
        '0019_delivery_finding',
        '0020_delivery_since_indexes',
        '0021_delivery_follow_up',
        '0022_decision_option_details',
        '0023_push_subscriptions',
        '0024_push_subscription_muted_kinds',
        '0025_brief_foundation',
        '0026_brief_store',
        '0027_brief_schedule',
        '0028_split_comma_tags',
        '0029_canonical_upstream',
        '0030_rankable_rank',
        '0031_delivery_block_owner',
        '0032_inbox_entry',
        '0033_inbox_kind_setting',
        '0034_push_muted_inbox_kinds',
        '0035_history_caller',
        '0036_access_grant',
        '0037_discarded_scratchpad',
        '0038_manage_grant',
        '0039_guidance',
        '0040_guidance_check',
        '0041_guidance_follow_up',
        '0042_task_check',
        '0043_agreement',
        '0044_workflow_settings',
        '0045_workflow_activation',
        '0046_agreement_member_only',
        '0047_workflow_progress',
        '0048_delivery_approval',
        '0049_delivery_closeout',
      ],
      from: 0,
      to: SCHEMA_VERSION,
    });
    expect(await readSchemaVersion(db)).toBe(SCHEMA_VERSION);
    await assertSchemaCurrent(db);
    // Idempotent: a second upgrade of a current store applies nothing.
    expect(await upgradeSchema(db)).toEqual({
      applied: [],
      from: SCHEMA_VERSION,
      to: SCHEMA_VERSION,
    });
  } finally {
    await db.destroy();
  }
});

test('a schema newer than the binary is refused, and never downgraded', async () => {
  const { close, db } = await createPgliteTestStore({ fresh: true });
  try {
    await db
      .insertInto('schema_version')
      .values({ applied_at: '2026-09-01T00:00:00.000Z', version: SCHEMA_VERSION + 1 })
      .execute();
    expect((await refusalOf(assertSchemaCurrent(db))).message).toContain(
      `is version ${String(SCHEMA_VERSION + 1)}`,
    );
    expect((await refusalOf(upgradeSchema(db))).hint).toBe(
      'upgrade the binary; a newer schema is never downgraded',
    );
  } finally {
    await close();
  }
});

test('a schema older than the binary is refused, and points at the explicit upgrade', async () => {
  const { close, db } = await createPgliteTestStore({ fresh: true });
  try {
    await db.deleteFrom('schema_version').execute();
    await db
      .insertInto('schema_version')
      .values({ applied_at: '2026-09-01T00:00:00.000Z', version: SCHEMA_VERSION - 1 })
      .execute();
    const refusal = await refusalOf(assertSchemaCurrent(db));
    expect(refusal.message).toContain(`this binary needs version ${String(SCHEMA_VERSION)}`);
    expect(refusal.hint).toContain('restart the host');
  } finally {
    await close();
  }
});

test('an upgrade skips a migration whose version is already recorded', async () => {
  const db = await freshDb();
  try {
    // The state the LOSER of an upgrade race sees when it re-reads inside the
    // advisory lock: the version is already there, so the migration must not
    // run a second time. (The race itself belongs to the real-Postgres lane —
    // PGlite is one session, so two connections cannot contend here.)
    await sql`create table schema_version (version integer primary key, applied_at text not null)`.execute(
      db,
    );
    await db
      .insertInto('schema_version')
      .values({ applied_at: '2026-09-01T00:00:00.000Z', version: SCHEMA_VERSION })
      .execute();
    expect(await upgradeSchema(db)).toEqual({
      applied: [],
      from: SCHEMA_VERSION,
      to: SCHEMA_VERSION,
    });
    // The migration's own tables were never created, so nothing re-ran.
    const present = await sql<{
      present: string | null;
    }>`select to_regclass('project')::text as present`.execute(db);
    expect(present.rows[0]?.present).toBeNull();
  } finally {
    await db.destroy();
  }
});

test('seed_history.kind is constrained to the transition-kind vocabulary', async () => {
  const { close, db } = await createPgliteTestStore();
  try {
    await db
      .insertInto('project')
      .values({
        created_at: '2026-09-01T00:00:00.000Z',
        key: 'MMR',
        name: 'Mimir',
        updated_at: '2026-09-01T00:00:00.000Z',
      })
      .execute();
    await db
      .insertInto('seed')
      .values({
        created_at: '2026-09-01T00:00:00.000Z',
        id: 'MMR-s1',
        kind: 'idea',
        lifecycle: 'new',
        project_key: 'MMR',
        seq: 1,
        title: 'A seed',
        updated_at: '2026-09-01T00:00:00.000Z',
      })
      .execute();
    // A hand-written insert, not the app's typed writer: exercises the
    // database CHECK directly, the way an older or foreign client could.
    expect(
      sql`insert into seed_history (seed_id, kind, at) values ('MMR-s1', 'assignment', '2026-09-01T00:00:00.000Z')`.execute(
        db,
      ),
    ).rejects.toThrow(/violates check constraint/);
  } finally {
    await close();
  }
});

test('migration progress reports committed steps even when a later migration fails', async () => {
  const db = await freshDb();
  try {
    for (const statement of initStatements) {
      await sql.raw(statement).execute(db);
    }
    await sql`INSERT INTO schema_version (version, applied_at) VALUES (1, now())`.execute(db);
    await sql`ALTER TABLE node ADD COLUMN block_owner text`.execute(db);
    const applied: string[] = [];
    let refusal: unknown;
    try {
      await upgradeSchema(db, (name) => applied.push(name));
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(Error);
    expect(applied).toEqual(['0002_grooming']);
    expect(await readSchemaVersion(db)).toBe(2);
  } finally {
    await db.destroy();
  }
});

test('0030_rankable_rank clears the rank of every task outside the rankable set and keeps the rest', async () => {
  const db = await freshDb();
  try {
    for (const migration of MIGRATIONS.filter((m) => m.version <= 29)) {
      for (const statement of postgresDialect.migrations[migration.name]) {
        await sql.raw(statement).execute(db);
      }
      await sql`insert into schema_version (version, applied_at) values (${migration.version}, 't')`.execute(
        db,
      );
    }
    await sql`insert into project (key, name, created_at, updated_at) values ('MMR', 'Mimir', 't', 't')`.execute(
      db,
    );
    // [seq, type, lifecycle, hold, rank]: the rows an older binary could leave.
    const seeded = [
      [1, 'task', 'todo', 'none', 10],
      [2, 'task', 'queued', 'none', 20],
      [3, 'task', 'in_progress', 'none', 30],
      [4, 'task', 'done', 'none', 40],
      [5, 'task', 'abandoned', 'none', 50],
      [6, 'task', 'under_review', 'none', 60],
      [7, 'task', 'staged', 'none', 70],
      [8, 'task', 'todo', 'blocked', 80],
      [9, 'task', 'todo', 'parked', 90],
      [10, 'task', 'in_progress', 'blocked', 100],
      [11, 'task', 'queued', 'parked', 110],
      [12, 'phase', 'todo', 'none', null],
      [13, 'task', 'todo', 'none', null],
    ] as const;
    for (const [seq, type, lifecycle, hold, rank] of seeded) {
      await sql`insert into node (id, project_key, type, seq, title, lifecycle, hold, rank, created_at, updated_at) values (${`MMR-${String(seq)}`}, 'MMR', ${type}, ${seq}, 't', ${lifecycle}, ${hold}, ${rank}, 't', 'u')`.execute(
        db,
      );
    }

    await upgradeSchema(db);

    const rows = (
      await sql<{
        rank: number | null;
        updated_at: string;
      }>`select rank, updated_at from node order by seq`.execute(db)
    ).rows;
    expect(rows.map((r) => r.rank)).toEqual([
      10,
      20,
      30,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
    expect(rows.every((r) => r.updated_at === 'u')).toBe(true);
  } finally {
    await db.destroy();
  }
});

test('0037_discarded_scratchpad keeps the stored pads, each one live', async () => {
  const db = await freshDb();
  try {
    for (const migration of MIGRATIONS.filter((m) => m.version <= 36)) {
      for (const statement of postgresDialect.migrations[migration.name]) {
        await sql.raw(statement).execute(db);
      }
      await sql`insert into schema_version (version, applied_at) values (${migration.version}, 't')`.execute(
        db,
      );
    }
    await sql`insert into project (key, name, created_at, updated_at) values ('MMR', 'Mimir', 't', 't')`.execute(
      db,
    );
    await sql`insert into scratchpad (id, project_key, title, anchors, journal, agenda, delivery, created_at, updated_at) values ('123e4567-e89b-42d3-a456-426614174000', 'MMR', 'Kept', '{}', '[]', '[]', 'MMR-d1', 't', 'u')`.execute(
      db,
    );

    await upgradeSchema(db);

    const rows = (await sql<Record<string, unknown>>`select * from scratchpad`.execute(db)).rows;
    expect(rows).toMatchObject([
      {
        delivery: 'MMR-d1',
        discard_reason: null,
        discarded_at: null,
        title: 'Kept',
        updated_at: 'u',
      },
    ]);
  } finally {
    await db.destroy();
  }
});

test('0038_manage_grant keeps every stored grant as it was', async () => {
  const db = await freshDb();
  try {
    for (const migration of MIGRATIONS.filter((m) => m.version <= 37)) {
      for (const statement of postgresDialect.migrations[migration.name]) {
        await sql.raw(statement).execute(db);
      }
      await sql`insert into schema_version (version, applied_at) values (${migration.version}, 't')`.execute(
        db,
      );
    }
    await sql`insert into access_grant (name, projects, access, token_hash, created_at, expires_at, last_used_at, revoked_at)
      values ('builder', '{ENG,OPS}', 'write', 'h1', 'c1', 'e1', 'l1', null),
             ('judge', '{ENG}', 'read', 'h2', 'c2', null, null, 'r2')`.execute(db);
    const stored = async () =>
      (await sql`select * from access_grant order by name`.execute(db)).rows;
    const before = await stored();

    await upgradeSchema(db);

    expect(before).toHaveLength(2);
    expect(await stored()).toEqual(before);
  } finally {
    await db.destroy();
  }
});

test('0039_guidance adds its tables and counters to a populated store and changes no row, or adds nothing when it fails', async () => {
  const db = await freshDb();
  try {
    for (const migration of MIGRATIONS.filter((m) => m.version <= 38)) {
      for (const statement of postgresDialect.migrations[migration.name]) {
        await sql.raw(statement).execute(db);
      }
      await sql`insert into schema_version (version, applied_at) values (${migration.version}, 't')`.execute(
        db,
      );
    }
    await sql`insert into project (key, name, created_at, updated_at) values ('GDN', 'Board', 't', 't')`.execute(
      db,
    );
    await sql`insert into node (id, project_key, type, seq, title, created_at, updated_at)
      values ('GDN-1', 'GDN', 'initiative', 1, 'Plan', 't', 't')`.execute(db);
    const rows = async () => [
      (await sql<object>`select * from project`.execute(db)).rows[0],
      (await sql<object>`select * from node`.execute(db)).rows[0],
    ];
    const tables = async () =>
      (
        await sql`select tablename from pg_tables where schemaname = 'public' order by 1`.execute(
          db,
        )
      ).rows;
    const [project, node] = await rows();
    // The migration's last table is already there, so every statement before it must roll back.
    await sql`create table guidance_history (id integer)`.execute(db);
    const before = await tables();
    const refusal = await upgradeSchema(db).catch((error: unknown) => error);
    expect(String(refusal)).toContain('"guidance_history" already exists');
    expect(await rows()).toEqual([project, node]);
    expect(await tables()).toEqual(before);
    expect(await readSchemaVersion(db)).toBe(38);
    await sql`drop table guidance_history`.execute(db);

    expect((await upgradeSchema(db)).applied).toEqual([
      '0039_guidance',
      '0040_guidance_check',
      '0041_guidance_follow_up',
      '0042_task_check',
      '0043_agreement',
      '0044_workflow_settings',
      '0045_workflow_activation',
      '0046_agreement_member_only',
      '0047_workflow_progress',
      '0048_delivery_approval',
      '0049_delivery_closeout',
    ]);
    expect(await rows()).toEqual([
      { ...project, guidance_number: 0, last_guidance_change_seq: 0, last_guidance_rule_seq: 0 },
      node,
    ]);
  } finally {
    await db.destroy();
  }
});

/** Guidance and inbox rows as a store at version 39 holds them: an import could bring approved changes. */
const AT_39 = [
  `INSERT INTO project (key, name, created_at, updated_at) VALUES ('GDN', 'Board', 't', 't'), ('OTH', 'Other', 't', 't')`,
  `INSERT INTO guidance_rule (id, project_key, seq, kind, created_at, updated_at) VALUES ('GDN-g1', 'GDN', 1, 'principle', 't', 't')`,
  `INSERT INTO guidance_change (id, project_key, seq, title, reason, lifecycle, revision, outcome_reason, created_at, updated_at)
   VALUES ('GDN-c1', 'GDN', 1, 'x', 'x', 'approved', 1, NULL, 't', '2026-03-01T00:00:00.000Z'),
          ('GDN-c2', 'GDN', 2, 'x', 'x', 'approved', 1, NULL, 't', '2026-02-01T00:00:00.000Z'),
          ('GDN-c3', 'GDN', 3, 'x', 'x', 'approved', 1, NULL, 't', '2026-02-01T00:00:00.000Z'),
          ('GDN-c4', 'GDN', 4, 'x', 'x', 'declined', 1, 'no', 't', '2026-01-01T00:00:00.000Z'),
          ('OTH-c1', 'OTH', 1, 'x', 'x', 'approved', 1, NULL, 't', '2026-09-01T00:00:00.000Z')`,
  `INSERT INTO guidance_history (change_id, rule_id, kind, to_value, session, caller, at)
   VALUES ('GDN-c1', 'GDN-g1', 'member', 'added', 's', 'console', 't'), (NULL, 'GDN-g1', 'field', 'b', NULL, NULL, 't')`,
  `INSERT INTO inbox_entry (project_key, subject, kind, started_at, read_at, dismissed_at, ended_at)
   VALUES ('GDN', 'GDN-1', 'blocked', 't', 'r', 'd', 'e'), ('GDN', 'GDN-1', 'blocked', 't2', NULL, NULL, NULL),
          ('GDN', 'GDN-b1', 'brief', 't3', NULL, NULL, NULL)`,
];

test('0040_guidance_check numbers approvals, keeps every stored row, and admits the new kinds', async () => {
  const db = await freshDb();
  try {
    for (const migration of MIGRATIONS.filter((m) => m.version <= 39)) {
      for (const statement of postgresDialect.migrations[migration.name]) {
        await sql.raw(statement).execute(db);
      }
      await sql`insert into schema_version (version, applied_at) values (${migration.version}, 't')`.execute(
        db,
      );
    }
    for (const statement of AT_39) {
      await sql.raw(statement).execute(db);
    }
    const rows = async () => [
      (await sql`select * from guidance_history order by id`.execute(db)).rows,
      (await sql`select * from inbox_entry order by id`.execute(db)).rows,
    ];
    const before = await rows();

    expect((await upgradeSchema(db)).applied).toEqual([
      '0040_guidance_check',
      '0041_guidance_follow_up',
      '0042_task_check',
      '0043_agreement',
      '0044_workflow_settings',
      '0045_workflow_activation',
      '0046_agreement_member_only',
      '0047_workflow_progress',
      '0048_delivery_approval',
      '0049_delivery_closeout',
    ]);
    expect(await rows()).toEqual(before);
    expect(
      (await sql`select id, guidance_number as n from guidance_change order by id`.execute(db))
        .rows,
    ).toEqual([
      { id: 'GDN-c1', n: 3 },
      { id: 'GDN-c2', n: 1 },
      { id: 'GDN-c3', n: 2 },
      { id: 'GDN-c4', n: null },
      { id: 'OTH-c1', n: 1 },
    ]);
    expect(
      (await sql`select key, guidance_number as n from project order by key`.execute(db)).rows,
    ).toEqual([
      { key: 'GDN', n: 3 },
      { key: 'OTH', n: 1 },
    ]);
    await sql`insert into inbox_entry (project_key, subject, kind, started_at) values ('GDN', 'GDN-c4', 'guidance_change', 't')`.execute(
      db,
    );
    await sql`insert into inbox_kind_setting (kind, push) values ('guidance_change', true)`.execute(
      db,
    );
    await sql`insert into guidance_history (change_id, kind, to_value, at) values ('GDN-c4', 'sent_back', '1', 't')`.execute(
      db,
    );
    const refused = async (statement: string) =>
      String(
        await sql
          .raw(statement)
          .execute(db)
          .catch((error: unknown) => error),
      );
    expect(
      await refused("UPDATE guidance_change SET guidance_number = 9 WHERE id = 'GDN-c4'"),
    ).toContain('violates check constraint');
    expect(
      await refused("UPDATE guidance_change SET guidance_number = 1 WHERE id = 'GDN-c1'"),
    ).toContain('violates unique constraint');
  } finally {
    await db.destroy();
  }
});

/** What a store at version 40 adds to {@link AT_39}: a check, and the records a change can link. */
const AT_40 = [
  `INSERT INTO guidance_check (change_id, number, revision, guidance_number, snapshot, session, started_at)
   VALUES ('GDN-c4', 1, 1, 0, '{}', 's', 't')`,
  `INSERT INTO node (id, project_key, type, seq, title, created_at, updated_at) VALUES ('GDN-1', 'GDN', 'task', 1, 'x', 't', 't')`,
  `INSERT INTO seed (id, project_key, seq, kind, title, lifecycle, created_at, updated_at) VALUES ('OTH-s1', 'OTH', 1, 'idea', 'x', 'new', 't', 't')`,
];

test('0041_guidance_follow_up keeps each check without a place it ran, and links one record a row, once', async () => {
  const db = await freshDb();
  try {
    for (const migration of MIGRATIONS.filter((m) => m.version <= 40)) {
      for (const statement of postgresDialect.migrations[migration.name]) {
        await sql.raw(statement).execute(db);
      }
      await sql`insert into schema_version (version, applied_at) values (${migration.version}, 't')`.execute(
        db,
      );
    }
    for (const statement of [...AT_39, ...AT_40]) {
      await sql.raw(statement).execute(db);
    }
    const checks = async () => (await sql<object>`select * from guidance_check`.execute(db)).rows;
    const [before = {}] = await checks();

    expect((await upgradeSchema(db)).applied).toEqual([
      '0041_guidance_follow_up',
      '0042_task_check',
      '0043_agreement',
      '0044_workflow_settings',
      '0045_workflow_activation',
      '0046_agreement_member_only',
      '0047_workflow_progress',
      '0048_delivery_approval',
      '0049_delivery_closeout',
    ]);
    expect(await checks()).toEqual([{ ...before, harness: null, host: null }]);
    const link = (values: string) =>
      sql
        .raw(`INSERT INTO guidance_follow_up (change_id, task, seed) VALUES ${values}`)
        .execute(db);
    await link("('GDN-c4', 'GDN-1', NULL), ('GDN-c4', NULL, 'OTH-s1'), ('GDN-c1', 'GDN-1', NULL)");
    for (const [values, constraint] of [
      ["('GDN-c4', 'GDN-1', NULL)", 'unique'],
      ["('GDN-c4', NULL, 'OTH-s1')", 'unique'],
      ["('GDN-c1', 'GDN-1', 'OTH-s1')", 'check'],
      ["('GDN-c1', NULL, NULL)", 'check'],
      ["('GDN-c1', NULL, 'OTH-s9')", 'foreign key'],
    ] as const) {
      const refused = await link(values).catch((error: unknown) => error);
      expect(String(refused), values).toContain(`violates ${constraint} constraint`);
    }
  } finally {
    await db.destroy();
  }
});

/** Work as a store at version 46 holds it: two tasks in a delivery, and none of their progress. */
const AT_46 = [
  `INSERT INTO project (key, name, created_at, updated_at) VALUES ('PRG', 'Board', 't', 't')`,
  `INSERT INTO node (id, project_key, type, seq, title, created_at, updated_at) VALUES ('PRG-1', 'PRG', 'phase', 1, 'x', 't', 't')`,
  `INSERT INTO node (id, project_key, parent_id, type, seq, title, lifecycle, hold, grooming, created_at, updated_at)
   VALUES ('PRG-2', 'PRG', 'PRG-1', 'task', 2, 'x', 'todo', 'none', 'groomed', 't', 't')`,
  `INSERT INTO delivery (id, project_key, seq, phase, title, lifecycle, hold, created_at, updated_at)
   VALUES ('PRG-d1', 'PRG', 1, 'PRG-1', 'x', 'agreed', 'none', 't', 't')`,
];

/** The columns of one progress row, over the parts a case varies. */
const progressRow = (
  task: string,
  delivery: string,
  more = "1, 'r', 'review', 'judge', 'started', 0",
) =>
  `INSERT INTO workflow_progress (task, delivery, number, request_id, step, role, state, settings_revision, project, caller, at, request_digest, work_revision, next)
   VALUES (${task}, ${delivery}, ${more}, 'PRG', 'console', 't', 'd', 'w', 'n')`;

const REFUSED_PROGRESS = [
  [progressRow("'PRG-2'", 'NULL', "1, 'other', 'review', NULL, 'started', 0"), 'unique'],
  [progressRow("'PRG-2'", 'NULL', "2, 'r', 'review', NULL, 'started', 0"), 'unique'],
  [progressRow("'PRG-2'", "'PRG-d1'", "2, 's', 'review', NULL, 'started', 0"), 'check'],
  [progressRow('NULL', 'NULL'), 'check'],
  [progressRow("'PRG-2'", 'NULL', "2, 's', 'merge', NULL, 'started', 0"), 'check'],
  [progressRow("'PRG-2'", 'NULL', "2, 's', 'review', 'author', 'started', 0"), 'check'],
  [progressRow("'PRG-2'", 'NULL', "2, 's', 'review', NULL, 'done', 0"), 'check'],
  [progressRow("'PRG-2'", 'NULL', "2, 's', 'review', NULL, 'started', -1"), 'check'],
  [progressRow("'PRG-9'", 'NULL'), 'foreign key'],
  [progressRow('NULL', "'PRG-d9'"), 'foreign key'],
] as const;

test('0047_workflow_progress keeps the work, starts it with no progress, and takes one subject a row', async () => {
  const db = await freshDb();
  try {
    for (const migration of MIGRATIONS.filter((m) => m.version <= 46)) {
      for (const statement of postgresDialect.migrations[migration.name]) {
        await sql.raw(statement).execute(db);
      }
      await sql`insert into schema_version (version, applied_at) values (${migration.version}, 't')`.execute(
        db,
      );
    }
    for (const statement of AT_46) {
      await sql.raw(statement).execute(db);
    }
    const work = async () => [
      (await sql`select * from project`.execute(db)).rows,
      (await sql`select * from node order by id`.execute(db)).rows,
      (await sql`select * from delivery`.execute(db)).rows,
    ];
    const before = await work();

    expect((await upgradeSchema(db)).applied).toEqual([
      '0047_workflow_progress',
      '0048_delivery_approval',
      '0049_delivery_closeout',
    ]);
    expect(await work()).toEqual(before);
    expect((await sql`select * from workflow_progress`.execute(db)).rows).toEqual([]);
    await sql.raw(progressRow("'PRG-2'", 'NULL')).execute(db);
    await sql.raw(progressRow('NULL', "'PRG-d1'")).execute(db);
    for (const [statement, constraint] of REFUSED_PROGRESS) {
      const refused = await sql
        .raw(statement)
        .execute(db)
        .catch((error: unknown) => error);
      expect(String(refused), statement).toContain(`violates ${constraint} constraint`);
    }
  } finally {
    await db.destroy();
  }
});
