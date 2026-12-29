import { Database } from 'bun:sqlite';
import { beforeAll, describe, expect, test } from 'bun:test';

import { Kysely, sql } from 'kysely';

import { createInitiative, createPhase, createProject, createTask } from '../../create';
import { LocalEngine } from '../../engine';
import { canonicalStringOrder } from '../../export';
import { queueTask } from '../../mutations';
import type { Store } from '../../store';
import { postgresDialect } from '../../store-postgres/index';
import { createPgliteDialect } from '../../store-postgres/pglite';
import { bootPglite, createEmptyPglite, createPgliteTestStore } from '../../store-postgres/testing';
import type { StoreDialect } from '../../store-sql/dialect';
import { SCHEMA_VERSION, upgradeSchema } from '../../store-sql/migrator';
import type { DB } from '../../store-sql/schema';
import { createBunSqliteDialect } from '../../store-sqlite/driver';
import { sqliteDialect } from '../../store-sqlite/index';
import { createSqliteTestStore } from '../../store-sqlite/testing';
import { refusalOf, seedWorkingSet } from '../../testing/conformance';
import { seedGuidanceBoard } from '../../testing/guidance-board';
import { saveWorkflowAsRead } from '../../testing/workflow';
import { documentSource } from '../../transfer-source';
import type { DoctorBackend, DoctorFinding } from '../contract';
import { createSqlDoctorBackend, TIMESTAMP_BATCH } from './backend';

beforeAll(bootPglite);

/**
 * The SQL doctor facet, run on both dialects it serves — Postgres (PGlite) and
 * SQLite (bun:sqlite in memory) — from one table of arms, the way the store
 * conformance suites loop their backend table. Every state under test is one a
 * constraint would normally forbid, so each case stages it with foreign-key
 * enforcement suspended, the closest a test can get to the hand edit at the
 * database prompt these checks exist to catch: Postgres turns the foreign-key
 * triggers off (`session_replication_role = replica`), SQLite turns
 * `PRAGMA foreign_keys` off. A statement that differs between the dialects
 * (the scratchpad anchors' encoding, the boolean literal) is written per arm;
 * the rest is shared.
 */

type Fixture = {
  db: Kysely<DB>;
  store: Store;
  doctor: DoctorBackend;
  close: () => Promise<void>;
};

type Arm = {
  name: string;
  dialect: StoreDialect;
  /** A fresh, migrated store with the doctor built over it. */
  make: (options?: { fresh?: boolean }) => Promise<Fixture>;
  /** A database with no schema at all — nothing has migrated it. */
  empty: () => Promise<{ db: Kysely<DB>; close: () => Promise<void> }>;
  /** Run raw DDL/DML with foreign-key enforcement suspended. */
  unconstrained: (db: Kysely<DB>, statements: readonly string[]) => Promise<void>;
  /** The literal for a false boolean column. */
  falseLiteral: string;
  /** Append `MMR-404` to every scratchpad's anchors, in the dialect's encoding. */
  anchorTo404: string;
};

const arms: Arm[] = [
  {
    anchorTo404: "UPDATE scratchpad SET anchors = anchors || ARRAY['MMR-404']",
    dialect: postgresDialect,
    empty: async () => {
      const db = new Kysely<DB>({
        dialect: createPgliteDialect(await createEmptyPglite()),
      });
      return { close: () => db.destroy(), db };
    },
    falseLiteral: 'false',
    make: async (options) => {
      const t = await createPgliteTestStore(options);
      return {
        close: t.close,
        db: t.db,
        doctor: createSqlDoctorBackend(t.db, postgresDialect),
        store: t.store,
      };
    },
    name: 'postgres',
    unconstrained: async (db, statements) => {
      await sql.raw('SET session_replication_role = replica').execute(db);
      try {
        for (const statement of statements) {
          await sql.raw(statement).execute(db);
        }
      } finally {
        await sql.raw('SET session_replication_role = origin').execute(db);
      }
    },
  },
  {
    anchorTo404: "UPDATE scratchpad SET anchors = json_insert(anchors, '$[#]', 'MMR-404')",
    dialect: sqliteDialect,
    empty: () => {
      const db = new Kysely<DB>({
        dialect: createBunSqliteDialect(new Database(':memory:')),
      });
      return Promise.resolve({ close: () => db.destroy(), db });
    },
    falseLiteral: '0',
    make: async () => {
      const t = await createSqliteTestStore();
      return {
        close: t.close,
        db: t.db,
        doctor: createSqlDoctorBackend(t.db, sqliteDialect),
        store: t.store,
      };
    },
    name: 'sqlite',
    // The pragma is a no-op inside a transaction, so it runs as its own raw
    // statements on the handle, and is switched back on whatever happens.
    unconstrained: async (db, statements) => {
      await sql.raw('PRAGMA foreign_keys = OFF').execute(db);
      try {
        for (const statement of statements) {
          await sql.raw(statement).execute(db);
        }
      } finally {
        await sql.raw('PRAGMA foreign_keys = ON').execute(db);
      }
    },
  },
];

function byCode(findings: readonly DoctorFinding[], code: string): DoctorFinding[] {
  return findings.filter((item) => item.code === code);
}

describe.each(arms)('$name', (arm) => {
  const testOnSqlite = (name: string, body: () => Promise<void>): void => {
    if (arm.name === 'sqlite') {
      test(name, body);
    }
  };

  testOnSqlite(
    'doctor reports a delivery follow-up with noncanonical time and a missing target',
    async () => {
      const f = await arm.make();
      try {
        const engine = new LocalEngine(f.store);
        await createProject(f.store, { key: 'FUP', name: 'Follow-ups' });
        const plan = await createInitiative(f.store, {
          projectId: 'FUP',
          title: 'Plan',
        });
        const phase = await createPhase(f.store, {
          parentId: plan.id,
          title: 'Phase',
        });
        const task = await createTask(f.store, {
          parentId: phase.id,
          title: 'Task',
        });
        const delivery = await engine.deliveryCreate({
          phase: phase.id,
          title: 'Attempt',
        });
        await engine.deliveryUpdate({ follow_ups: [task.id], id: delivery.id });
        await sql.raw("UPDATE delivery_follow_up SET linked_at = 'bad'").execute(f.db);
        expect(
          (await f.doctor.diagnose(undefined)).findings.some(
            (entry) =>
              entry.check === 'invalid-delivery-follow-up' &&
              entry.message.includes('canonical') &&
              entry.locator === 'delivery_follow_up/FUP-d1/1',
          ),
        ).toBe(true);
        await arm.unconstrained(f.db, ["UPDATE delivery_follow_up SET task = 'FUP-999'"]);
        expect(
          (await f.doctor.diagnose(undefined)).findings.some(
            (entry) =>
              entry.check === 'invalid-delivery-follow-up' &&
              entry.message.includes('task is missing'),
          ),
        ).toBe(true);
      } finally {
        await f.close();
      }
    },
  );

  test(`${arm.name}: a healthy store diagnoses clean`, async () => {
    const f = await arm.make();
    try {
      await seedWorkingSet(f.store);
      expect((await f.doctor.diagnose(undefined)).findings).toEqual([]);
      expect(await f.doctor.facet(undefined)).toMatchObject({
        finding_total: 0,
        groups: [],
      });
    } finally {
      await f.close();
    }
  });

  test(`${arm.name}: a task outside the rankable set that holds a rank reports rank-mismatch`, async () => {
    const f = await arm.make();
    try {
      await seedWorkingSet(f.store);
      await sql
        .raw("UPDATE node SET rank = 4096 WHERE id = 'MMR-3' AND lifecycle = 'under_review'")
        .execute(f.db);

      const [item, ...rest] = byCode(
        (await f.doctor.diagnose(undefined)).findings,
        'rank-mismatch',
      );
      expect(rest).toEqual([]);
      expect(item).toEqual({
        check: 'rank-mismatch',
        code: 'rank-mismatch',
        evidence: { hold: 'none', lifecycle: 'under_review', rank: 4096 },
        locator: 'node/MMR-3',
        message: 'MMR-3 is under_review/none but still holds a rank',
        node: 'MMR-3',
        remedy: 'set the rank of MMR-3 to NULL at the database',
        scopeKey: 'MMR',
        severity: 'error',
        stem: 'MMR-3',
        where: 'node · rank',
      });
    } finally {
      await f.close();
    }
  });

  test(`${arm.name}: a rankable task with no rank reports rank-mismatch as a warning`, async () => {
    const f = await arm.make();
    try {
      await seedWorkingSet(f.store);
      const task = await createTask(f.store, { parentId: 'MMR-2', title: 'Ready' });
      await sql.raw(`UPDATE node SET rank = NULL WHERE id = '${task.id}'`).execute(f.db);

      const [item, ...rest] = byCode(
        (await f.doctor.diagnose(undefined)).findings,
        'rank-mismatch',
      );
      expect(rest).toEqual([]);
      expect(item).toMatchObject({
        check: 'rank-mismatch',
        evidence: { hold: 'none', lifecycle: 'todo', rank: null },
        locator: `node/${task.id}`,
        message: `${task.id} is todo with no hold but has no rank, so next and the ready counts skip it`,
        remedy: `note its resume handles, then run 'mimir park ${task.id}' then 'mimir unpark ${task.id}' to give it a rank; park clears every handle, so set them again with 'mimir update ${task.id}' and the flags it had (--harness, --session, --host, --branch, --worker-harness, --worker-session)`,
        scopeKey: 'MMR',
        severity: 'warn',
        stem: task.id,
        where: 'node · rank',
      });
    } finally {
      await f.close();
    }
  });

  test(`${arm.name}: a queued task with no rank is told to unqueue before the park and unpark`, async () => {
    const f = await arm.make();
    try {
      await seedWorkingSet(f.store);
      const task = await createTask(f.store, { parentId: 'MMR-2', title: 'Queued' });
      await sql
        .raw(`UPDATE node SET rank = NULL, lifecycle = 'queued' WHERE id = '${task.id}'`)
        .execute(f.db);

      const [item, ...rest] = byCode(
        (await f.doctor.diagnose(undefined)).findings,
        'rank-mismatch',
      );
      expect(rest).toEqual([]);
      expect(item?.message).toBe(
        `${task.id} is queued with no hold but has no rank, so reorder refuses it and the board lists it last`,
      );
      expect(item?.remedy).toBe(
        `note its resume handles, run 'mimir unqueue ${task.id} "<reason>"', then 'mimir park ${task.id}' then 'mimir unpark ${task.id}', then 'mimir queue ${task.id} --harness <harness> --session <session>'; unqueue and park clear every handle, so set the rest again with 'mimir update ${task.id}' and the flags it had (--harness, --session, --host, --branch, --worker-harness, --worker-session)`,
      );
    } finally {
      await f.close();
    }
  });

  test(`${arm.name}: ranked ready tasks beside unranked done and held tasks report no rank finding`, async () => {
    const f = await arm.make();
    try {
      await seedWorkingSet(f.store);
      const ready = await createTask(f.store, { parentId: 'MMR-2', title: 'Ready' });
      const rows = (
        await sql<{ id: string; lifecycle: string; hold: string; rank: number | null }>`
          select id, lifecycle, hold, rank from node where type = 'task' order by id`.execute(f.db)
      ).rows;
      // The seeded store already mixes ranked ready work with unranked held and
      // reviewed tasks; the fixture is only worth asserting on if it does.
      expect(rows.some((r) => r.id === ready.id && r.rank !== null)).toBe(true);
      expect(
        rows.some((r) => r.rank === null && (r.hold !== 'none' || r.lifecycle !== 'todo')),
      ).toBe(true);
      expect(byCode((await f.doctor.diagnose(undefined)).findings, 'rank-mismatch')).toEqual([]);
    } finally {
      await f.close();
    }
  });

  testOnSqlite(
    `${arm.name}: a node whose parent_id names no row reports dangling-parent`,
    async () => {
      const f = await arm.make();
      try {
        await seedWorkingSet(f.store);
        await arm.unconstrained(f.db, ["UPDATE node SET parent_id = 'MMR-404' WHERE id = 'MMR-2'"]);

        const [item, ...rest] = byCode(
          (await f.doctor.diagnose(undefined)).findings,
          'dangling-parent',
        );
        expect(rest).toEqual([]);
        expect(item).toMatchObject({
          check: 'dangling-parent',
          locator: 'node/MMR-2',
          scopeKey: 'MMR',
          severity: 'error',
          stem: 'MMR-2',
          where: 'node · parent_id',
        });
        expect(item?.message).toContain('MMR-404');
        expect(item?.evidence).toMatchObject({ parent_id: 'MMR-404' });
      } finally {
        await f.close();
      }
    },
  );

  testOnSqlite(
    `${arm.name}: a dependency edge with a missing target reports dangling-edge against depends_on_node_id`,
    async () => {
      const f = await arm.make();
      try {
        await seedWorkingSet(f.store);
        await arm.unconstrained(f.db, [
          "INSERT INTO dependency (node_id, depends_on_node_id) VALUES ('MMR-3', 'MMR-404')",
        ]);

        const [item, ...rest] = byCode(
          (await f.doctor.diagnose(undefined)).findings,
          'dangling-edge',
        );
        expect(rest).toEqual([]);
        expect(item).toMatchObject({
          locator: 'dependency/MMR-3',
          scopeKey: 'MMR',
          stem: 'MMR-3',
          // The absent end is the target, so `where` must name it rather than the
          // present source end.
          where: 'dependency · depends_on_node_id',
        });
        // Only the absent end is named — the present one is not the problem.
        expect(item?.evidence).toMatchObject({ absent: ['MMR-404'] });
      } finally {
        await f.close();
      }
    },
  );

  testOnSqlite(
    `${arm.name}: a dependency edge with a missing source reports dangling-edge against node_id`,
    async () => {
      const f = await arm.make();
      try {
        await seedWorkingSet(f.store);
        await arm.unconstrained(f.db, [
          "INSERT INTO dependency (node_id, depends_on_node_id) VALUES ('MMR-404', 'MMR-3')",
        ]);

        const [item, ...rest] = byCode(
          (await f.doctor.diagnose(undefined)).findings,
          'dangling-edge',
        );
        expect(rest).toEqual([]);
        expect(item).toMatchObject({
          locator: 'dependency/MMR-404',
          stem: 'MMR-404',
          where: 'dependency · node_id',
        });
        expect(item?.evidence).toMatchObject({ absent: ['MMR-404'] });
      } finally {
        await f.close();
      }
    },
  );

  testOnSqlite(
    `${arm.name}: a project counter below its highest sequence reports counter-behind, per kind`,
    async () => {
      const f = await arm.make();
      try {
        await seedWorkingSet(f.store);
        await sql
          .raw("UPDATE project SET last_seq = 0, last_artifact_seq = 0 WHERE key = 'MMR'")
          .execute(f.db);

        const findings = byCode((await f.doctor.diagnose(undefined)).findings, 'counter-behind');
        expect(findings.map((item) => item.evidence.kind)).toEqual(['node', 'artifact']);
        expect(findings[0]).toMatchObject({
          locator: 'project/MMR',
          scopeKey: 'MMR',
          // A counter behind its rows hides nothing on read, so it is a warning,
          // not an error (the neutral contract in doctor/contract.ts).
          severity: 'warn',
          stem: 'MMR',
          where: 'project · last_seq',
        });
        expect(findings[0]?.evidence).toMatchObject({ stored: 0 });
        expect(Number(findings[0]?.evidence.highest)).toBeGreaterThan(0);
      } finally {
        await f.close();
      }
    },
  );

  testOnSqlite(
    `${arm.name}: a delivery counter below its highest delivery reports counter-behind`,
    async () => {
      const f = await arm.make();
      try {
        await seedWorkingSet(f.store);
        await new LocalEngine(f.store).deliveryCreate({
          phase: 'MMR-2',
          tasks: [],
          title: 'Attempt',
        });
        await sql.raw("UPDATE project SET last_delivery_seq = 0 WHERE key = 'MMR'").execute(f.db);

        const findings = byCode((await f.doctor.diagnose(undefined)).findings, 'counter-behind');
        expect(findings.map((item) => [item.evidence.kind, item.where])).toEqual([
          ['delivery', 'project · last_delivery_seq'],
        ]);
      } finally {
        await f.close();
      }
    },
  );

  testOnSqlite(
    `${arm.name}: a brief counter below its highest brief reports counter-behind`,
    async () => {
      const f = await arm.make();
      try {
        await seedWorkingSet(f.store);
        await sql.raw("UPDATE project SET last_brief_seq = 0 WHERE key = 'MMR'").execute(f.db);

        const findings = byCode((await f.doctor.diagnose(undefined)).findings, 'counter-behind');
        expect(findings.map((item) => [item.evidence.kind, item.where])).toEqual([
          ['brief', 'project · last_brief_seq'],
        ]);
      } finally {
        await f.close();
      }
    },
  );

  testOnSqlite(
    `${arm.name}: a decision counter below its highest decision reports counter-behind`,
    async () => {
      const f = await arm.make();
      try {
        await seedWorkingSet(f.store);
        await new LocalEngine(f.store).decide({
          class: 'other',
          options: ['A', 'B'],
          project: 'MMR',
          question: 'Which?',
          recommended: 1,
        });
        await sql.raw("UPDATE project SET last_decision_seq = 0 WHERE key = 'MMR'").execute(f.db);

        const findings = byCode((await f.doctor.diagnose(undefined)).findings, 'counter-behind');
        expect(findings.map((item) => [item.evidence.kind, item.where])).toEqual([
          ['decision', 'project · last_decision_seq'],
        ]);
      } finally {
        await f.close();
      }
    },
  );

  // Every guidance fault is a row of guidance/validate.test.ts; these cases prove
  // what doctor reads, how it reports, and that a backup keeps the damage.
  testOnSqlite(
    `${arm.name}: doctor reports a guidance fault that export keeps and import refuses`,
    async () => {
      const f = await arm.make();
      const target = await arm.make();
      try {
        await seedGuidanceBoard(f);
        expect((await f.doctor.diagnose(undefined)).findings).toEqual([]);
        await arm.unconstrained(f.db, [
          "UPDATE guidance_rule SET retired_at = 'soon' WHERE id = 'GDN-g8'",
          "UPDATE guidance_change SET project_key = 'GONE' WHERE id = 'OTH-c1'",
          "UPDATE guidance_source SET task = 'GDN-2' WHERE task = 'GDN-3'",
          "UPDATE guidance_relation SET rule_id = 'GDN-g99' WHERE related_id = 'GDN-g4'",
          'UPDATE guidance_history SET change_id = NULL, rule_id = NULL WHERE id = 1',
          "UPDATE guidance_check SET session = '' WHERE change_id = 'GDN-c7'",
          "UPDATE project SET guidance_number = 4 WHERE key = 'GDN'",
          "UPDATE guidance_follow_up SET task = 'GDN-2' WHERE task = 'GDN-4'",
          "UPDATE guidance_follow_up SET seed = 'OTH-s9' WHERE seed = 'OTH-s1'",
        ]);
        const { findings } = await f.doctor.diagnose(undefined);
        expect(new Set(findings.map((row) => row.code))).toEqual(new Set(['invalid-guidance']));
        expect(findings.map((row) => [row.scopeKey, row.locator, row.message])).toEqual([
          ['GDN', 'guidance_rule/GDN-g1', 'source GDN-2 is a phase, not a task'],
          ['GDN', 'guidance_rule/GDN-g8', 'retired_at is not a canonical UTC instant'],
          ['GDN', 'guidance_rule/GDN-g8', 'is retired but has no version'],
          ['GDN', 'guidance_follow_up/GDN-c4', 'follow-up GDN-2 is a phase, not a task'],
          ['GDN', 'guidance_follow_up/GDN-c4', 'follow-up OTH-s9 is missing'],
          ['GDN', 'guidance_check/GDN-c7', 'check 1 session is blank'],
          ['OTH', 'guidance_change/OTH-c1', 'identity disagrees with project or seq'],
          ['OTH', 'guidance_change/OTH-c1', 'names project GONE, which is missing'],
          [
            'OTH',
            'guidance_change/OTH-c1',
            'draft of OTH-g1 names rule OTH-g1, which is in another project',
          ],
          [
            'GDN',
            'project/GDN',
            'has guidance number 4, but its approved changes are not numbered from 1 to it',
          ],
          ['GDN', 'guidance_relation/GDN-g99', 'is missing, but is related to GDN-g4'],
          ['store', 'guidance_history/guidance', 'history row 1 names no change and no rule'],
          [
            'OTH',
            'guidance_history/OTH-c1',
            'history row 11 names rule OTH-g1, which is in another project',
          ],
        ]);
        const document = await f.store.export();
        const refusal = await refusalOf(
          target.store.import(documentSource(document), { dryRun: false, mode: 'fresh' }),
        );
        for (const { message, stem } of findings) {
          expect(refusal).toContain(`${stem} ${message}`);
        }
      } finally {
        await f.close();
        await target.close();
      }
    },
  );

  testOnSqlite(
    `${arm.name}: doctor reports a guidance row whose rule or change is gone`,
    async () => {
      const f = await arm.make();
      try {
        await seedGuidanceBoard(f);
        await arm.unconstrained(f.db, [
          "UPDATE guidance_version SET rule_id = 'GDN-g98' WHERE rule_id = 'GDN-g6'",
          "UPDATE guidance_draft SET change_id = 'GDN-c98' WHERE change_id = 'GDN-c4'",
          "UPDATE guidance_tag SET rule_id = 'GDN-g98' WHERE tag = 'api'",
          "UPDATE guidance_source SET rule_id = 'GDN-g98' WHERE artifact IS NOT NULL",
          "UPDATE guidance_check SET change_id = 'GDN-c98' WHERE change_id = 'GDN-c7'",
          "UPDATE guidance_finding SET check_number = 9 WHERE change_id = 'GDN-c5' AND check_number = 1",
          "UPDATE guidance_follow_up SET change_id = 'GDN-c98' WHERE seed = 'OTH-s1'",
        ]);
        const orphans = (await f.doctor.diagnose('GDN')).findings.filter((row) =>
          row.message.startsWith('names a missing'),
        );
        expect(orphans.map((row) => [row.code, row.locator, row.message])).toEqual([
          ['invalid-guidance', 'guidance_version/GDN-g98', 'names a missing guidance rule'],
          ['invalid-guidance', 'guidance_tag/GDN-g98', 'names a missing guidance rule'],
          ['invalid-guidance', 'guidance_source/GDN-g98', 'names a missing guidance rule'],
          ['invalid-guidance', 'guidance_draft/GDN-c98', 'names a missing guidance change'],
          ['invalid-guidance', 'guidance_check/GDN-c98', 'names a missing guidance change'],
          ['invalid-guidance', 'guidance_follow_up/GDN-c98', 'names a missing guidance change'],
          ['invalid-guidance', 'guidance_finding/GDN-c5', 'names a missing guidance check'],
        ]);
      } finally {
        await f.close();
      }
    },
  );

  // The faults themselves are rows of workflow/validate.test.ts.
  testOnSqlite(
    `${arm.name}: doctor reports damaged workflow settings that export keeps and import refuses`,
    async () => {
      const f = await arm.make();
      const target = await arm.make();
      try {
        const engine = new LocalEngine(f.store.withCaller('console'));
        await engine.create({ key: 'WRK', name: 'Work', type: 'project' });
        await saveWorkflowAsRead(engine, 'WRK');
        await arm.unconstrained(f.db, [
          `UPDATE workflow_revision SET revision = 2, settings = '{"fields":{},"steps":{}}'`,
        ]);
        const { findings } = await f.doctor.diagnose(undefined);
        expect(findings.map((row) => [row.code, row.scopeKey, row.locator, row.message])).toEqual([
          [
            'invalid-workflow',
            'WRK',
            'workflow_revision/WRK',
            'revisions do not count up from 1 without a gap',
          ],
          [
            'invalid-workflow',
            'WRK',
            'workflow_revision/WRK/2',
            'does not hold whole workflow settings',
          ],
        ]);
        expect(await refusalOf(engine.workflow({ project: 'WRK' }))).toContain('is damaged');
        const document = await f.store.export();
        expect(document.workflow_revisions).toHaveLength(1);
        expect(
          await refusalOf(
            target.store.import(documentSource(document), { dryRun: false, mode: 'fresh' }),
          ),
        ).toContain('workflow_revisions.0.settings');
      } finally {
        await f.close();
        await target.close();
      }
    },
  );

  // The faults themselves are rows of guidance/task-check-validate.test.ts.
  testOnSqlite(
    `${arm.name}: doctor reports a task check fault that export keeps and import refuses`,
    async () => {
      const f = await arm.make();
      const target = await arm.make();
      try {
        await seedGuidanceBoard(f);
        await arm.unconstrained(f.db, [
          "UPDATE task_check SET session = '' WHERE number = 1",
          "UPDATE task_check SET node_id = 'GDN-9' WHERE number = 3",
          "UPDATE task_check_rule SET version = 7 WHERE number = 2 AND relation = 'departs_from'",
        ]);
        const { findings } = await f.doctor.diagnose(undefined);
        expect(new Set(findings.map((row) => row.code))).toEqual(new Set(['invalid-task-check']));
        expect(
          findings
            .toSorted((a, b) => canonicalStringOrder(a.locator, b.locator))
            .map((row) => [row.scopeKey, row.locator, row.message]),
        ).toEqual([
          ['GDN', 'task_check/GDN-3', 'has a rule row that names a missing check'],
          ['GDN', 'task_check/GDN-3/1', 'session is blank'],
          ['GDN', 'task_check/GDN-3/2', 'GDN-g2 has no v7'],
          ['GDN', 'task_check/GDN-9', 'checks do not count up from 1 without a gap'],
          ['GDN', 'task_check/GDN-9/3', 'names a missing task'],
        ]);
        const refusal = await refusalOf(
          target.store.import(documentSource(await f.store.export()), {
            dryRun: false,
            mode: 'fresh',
          }),
        );
        // No export holds a row whose check is gone, so import never meets it.
        for (const { message, stem } of findings.filter((row) => row.stem !== 'GDN-3')) {
          expect(refusal).toContain(`${stem} ${message}`);
        }
      } finally {
        await f.close();
        await target.close();
      }
    },
  );

  testOnSqlite(
    `${arm.name}: a guidance counter below its highest rule or change reports counter-behind`,
    async () => {
      const f = await arm.make();
      try {
        await seedGuidanceBoard(f);
        await f.db
          .updateTable('project')
          .set({ last_guidance_change_seq: 0, last_guidance_rule_seq: 9 })
          .where('key', '=', 'GDN')
          .execute();
        const findings = byCode((await f.doctor.diagnose(undefined)).findings, 'counter-behind');
        expect(findings.map((item) => [item.evidence.kind, item.evidence.highest])).toEqual([
          ['guidance rule', 10],
          ['guidance change', 7],
        ]);
      } finally {
        await f.close();
      }
    },
  );

  testOnSqlite(
    `${arm.name}: migration 0022 preserves existing decisions without details`,
    async () => {
      const f = await arm.make({ fresh: true });
      try {
        await seedWorkingSet(f.store);
        const engine = new LocalEngine(f.store);
        const d = await engine.decide({
          class: 'other',
          options: ['A', 'B'],
          project: 'MMR',
          question: 'Which?',
          recommended: 1,
        });
        await sql.raw('DROP TABLE push_subscriptions').execute(f.db);
        if (arm.name === 'postgres') {
          // 0025 adds this constraint by name; SQLite's rebuild of `runs` can run again as is.
          await sql.raw('ALTER TABLE runs DROP CONSTRAINT runs_groom_task_check').execute(f.db);
        }
        // 0035 adds a caller to each history table; the step cannot add one twice.
        for (const table of ['transition_log', 'seed_history', 'decision_history']) {
          await sql.raw(`ALTER TABLE ${table} DROP COLUMN caller`).execute(f.db);
        }
        await sql.raw('ALTER TABLE delivery_history DROP COLUMN caller').execute(f.db);
        await sql.raw('ALTER TABLE delivery_history DROP COLUMN agreement_number').execute(f.db);
        await sql.raw('ALTER TABLE delivery_history DROP COLUMN agreement_through').execute(f.db);
        // 0037 adds the discard columns; the step cannot add them twice.
        await sql.raw('ALTER TABLE scratchpad DROP COLUMN discarded_at').execute(f.db);
        await sql.raw('ALTER TABLE scratchpad DROP COLUMN discard_reason').execute(f.db);
        await sql.raw('DROP TABLE agreement_member').execute(f.db);
        await sql.raw('DROP TABLE agreement').execute(f.db);
        // 0046 recreates the host's reservation receipts alongside the agreement change.
        await sql.raw('DROP TABLE pickup_reservation').execute(f.db);
        // 0044, 0045 and 0047 add the workflow tables; the steps cannot add them twice.
        await sql.raw('DROP TABLE workflow_progress').execute(f.db);
        await sql.raw('DROP TABLE workflow_activation').execute(f.db);
        await sql.raw('DROP TABLE workflow_revision').execute(f.db);
        // 0042 adds the task-check tables, which name the rules that 0039 adds.
        await sql.raw('DROP TABLE task_check_rule').execute(f.db);
        await sql.raw('DROP TABLE task_check').execute(f.db);
        // 0039 to 0041 add the guidance tables and counters; the steps cannot add them twice.
        for (const table of [
          'follow_up',
          'finding',
          'check',
          'history',
          'source',
          'relation',
          'tag',
          'draft',
          'version',
          'change',
          'rule',
        ]) {
          await sql.raw(`DROP TABLE guidance_${table}`).execute(f.db);
        }
        for (const kind of ['rule', 'change']) {
          await sql.raw(`ALTER TABLE project DROP COLUMN last_guidance_${kind}_seq`).execute(f.db);
        }
        await sql.raw('ALTER TABLE project DROP COLUMN guidance_number').execute(f.db);
        // 0036 adds the access-grant table; the step cannot add it twice.
        await sql.raw('DROP TABLE access_grant').execute(f.db);
        // 0033 adds the kind-setting table; the step cannot add it twice.
        await sql.raw('DROP TABLE inbox_kind_setting').execute(f.db);
        // 0032 adds the inbox entry table and its index; the step cannot add them twice.
        await sql.raw('DROP TABLE inbox_entry').execute(f.db);
        // Rewind both columns added by 0031 before replaying the migration chain.
        await sql.raw('ALTER TABLE delivery_history DROP COLUMN block_owner').execute(f.db);
        await sql.raw('ALTER TABLE delivery DROP COLUMN block_owner').execute(f.db);
        // 0027 adds the schedule's pass table; the step cannot add it twice.
        await sql.raw('DROP TABLE brief_schedule_pass').execute(f.db);
        // 0026 adds the brief table and its counter; the step cannot add them twice.
        await sql.raw('DROP TABLE brief').execute(f.db);
        await sql.raw('ALTER TABLE project DROP COLUMN last_brief_seq').execute(f.db);
        // 0025 adds this column; the step cannot add it twice.
        await sql.raw('ALTER TABLE project DROP COLUMN briefed').execute(f.db);
        await sql.raw('ALTER TABLE decision DROP COLUMN option_details').execute(f.db);
        await f.db.deleteFrom('schema_version').where('version', '>=', 22).execute();
        expect(await upgradeSchema(f.db, arm.dialect)).toMatchObject({
          applied: [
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
          from: 21,
          to: SCHEMA_VERSION,
        });
        expect(await engine.getDecision({ id: d.id })).toEqual(d);
        expect((await f.store.export()).decisions[0]?.option_details).toBeNull();
      } finally {
        await f.close();
      }
    },
  );

  testOnSqlite(
    `${arm.name}: damaged option details refuse reads and writes but survive export for doctor`,
    async () => {
      const f = await arm.make();
      try {
        await seedWorkingSet(f.store);
        const engine = new LocalEngine(f.store);
        const d = await engine.decide({
          class: 'other',
          options: ['A', 'B'],
          project: 'MMR',
          question: 'Which?',
          recommended: 1,
        });
        for (const value of ['bad', [], ['Context'], [null, 1], [null, ' '], [null, null]]) {
          const json = JSON.stringify(value).replaceAll("'", "''");
          await sql
            .raw(
              `UPDATE decision SET option_details = '${json}'${arm.name === 'sqlite' ? '' : '::jsonb'}`,
            )
            .execute(f.db);
          expect(JSON.stringify((await f.store.export()).decisions[0]?.option_details)).toBe(
            JSON.stringify(value),
          );
          expect(
            (await f.doctor.diagnose(undefined)).findings.some(
              (r) => r.code === 'invalid-decision' && r.stem === d.id,
            ),
          ).toBe(true);
          for (const attempt of [
            () => engine.getDecision({ id: d.id }),
            () => engine.decisions({ project: 'MMR' }),
            () => f.store.decisions.listProvisional(),
            () => engine.confirm({ id: d.id }),
            () => engine.overturn({ id: d.id, option: 2 }),
            () => engine.decisionUpdate({ id: d.id, tasks: ['MMR-4'] }),
          ]) {
            const refusal = await refusalOf(attempt());
            expect(refusal).toContain('damaged option_details');
            expect(refusal).toContain('mimir doctor');
          }
        }
        if (arm.name === 'sqlite') {
          await sql.raw("UPDATE decision SET option_details = 'not json'").execute(f.db);
          expect(JSON.stringify((await f.store.export()).decisions[0]?.option_details)).toBe(
            JSON.stringify('not json'),
          );
          expect(
            (await f.doctor.diagnose(undefined)).findings.some(
              (r) => r.code === 'invalid-decision',
            ),
          ).toBe(true);
        }
      } finally {
        await f.close();
      }
    },
  );

  testOnSqlite(
    `${arm.name}: a stored JSON null option_details reads as no details everywhere`,
    async () => {
      const f = await arm.make();
      try {
        await seedWorkingSet(f.store);
        const engine = new LocalEngine(f.store);
        const d = await engine.decide({
          class: 'other',
          options: ['A', 'B'],
          project: 'MMR',
          question: 'Which?',
          recommended: 1,
        });
        await sql
          .raw(
            `UPDATE decision SET option_details = 'null'${arm.name === 'sqlite' ? '' : '::jsonb'}`,
          )
          .execute(f.db);
        expect((await engine.getDecision({ id: d.id })).option_details).toEqual([null, null]);
        expect((await engine.decisions({ project: 'MMR' })).map((r) => r.option_details)).toEqual([
          [null, null],
        ]);
        expect((await f.store.export()).decisions[0]?.option_details).toBeNull();
        expect(
          (await f.doctor.diagnose(undefined)).findings.some((r) => r.code === 'invalid-decision'),
        ).toBe(false);
      } finally {
        await f.close();
      }
    },
  );

  testOnSqlite(
    `${arm.name}: corrupt decision options preserve backup and unrelated doctor findings`,
    async () => {
      const f = await arm.make();
      const target = await arm.make();
      try {
        await seedWorkingSet(f.store);
        const d = await new LocalEngine(f.store).decide({
          class: 'other',
          options: ['A', 'B'],
          project: 'MMR',
          question: 'Which?',
          recommended: 1,
        });
        await sql
          .raw(
            arm.name === 'sqlite'
              ? "UPDATE decision SET options = 'not json'"
              : 'UPDATE decision SET options = \'"not json"\'::jsonb',
          )
          .execute(f.db);
        await f.db
          .updateTable('node')
          .set({ updated_at: 'bad' })
          .where('id', '=', 'MMR-4')
          .execute();
        const findings = (await f.doctor.diagnose(undefined)).findings;
        expect(findings.some((r) => r.code === 'invalid-decision' && r.stem === d.id)).toBe(true);
        expect(findings.some((r) => r.code === 'malformed-timestamp')).toBe(true);
        const document = await f.store.export();
        expect(JSON.stringify(document.decisions[0]?.options)).toBe('"not json"');
        const refusal = await refusalOf(
          target.store.import(documentSource(document), { dryRun: false, mode: 'fresh' }),
        );
        expect(refusal).toContain('decisions.0.options');
        expect(refusal).toContain('repair the document');
        expect(refusal).not.toContain('unexpected error');
        // Verbs and reads refuse the damaged row; nothing commits through it.
        const engine = new LocalEngine(f.store);
        for (const attempt of [
          () => engine.overturn({ id: d.id, note: 'Move', option: 5 }),
          () => engine.confirm({ id: d.id }),
          () => engine.getDecision({ id: d.id }),
          () => engine.decisions({ project: 'MMR' }),
          () => engine.decisionUpdate({ id: d.id, tasks: ['MMR-4'] }),
        ]) {
          const damaged = await refusalOf(attempt());
          expect(damaged).toContain(`${d.id} has damaged options`);
          expect(damaged).toContain('mimir doctor');
          expect(damaged).not.toContain('unexpected error');
        }
        const after = await f.db
          .selectFrom('decision')
          .select(['lifecycle', 'overturn_option'])
          .where('id', '=', d.id)
          .executeTakeFirstOrThrow();
        expect(after).toEqual({
          lifecycle: 'provisional',
          overturn_option: null,
        });
      } finally {
        await f.close();
        await target.close();
      }
    },
  );

  testOnSqlite(
    `${arm.name}: doctor identifies missing decision projects and orphan history`,
    async () => {
      const f = await arm.make();
      try {
        await seedWorkingSet(f.store);
        await new LocalEngine(f.store).decide({
          class: 'other',
          options: ['A', 'B'],
          project: 'MMR',
          question: 'Which?',
          recommended: 1,
        });
        await arm.unconstrained(f.db, [
          "UPDATE decision SET project_key = 'GONE' WHERE id = 'MMR-q1'",
          "INSERT INTO decision_history (decision_id, kind, from_value, to_value, reason, task, at) VALUES ('MMR-q99', 'link', NULL, 'linked', NULL, 'MMR-4', '2026-01-01T00:00:00.000Z')",
        ]);
        const findings = (await f.doctor.diagnose(undefined)).findings;
        expect(
          findings.some((r) => r.stem === 'MMR-q1' && r.message === 'missing decision project'),
        ).toBe(true);
        expect(findings.some((r) => r.stem === 'MMR-q1' && r.message.includes('counter'))).toBe(
          false,
        );
        expect(
          findings.some(
            (r) =>
              r.stem === 'MMR-q99' &&
              r.locator.startsWith('decision_history/') &&
              r.message === 'history names a missing decision',
          ),
        ).toBe(true);
      } finally {
        await f.close();
      }
    },
  );

  testOnSqlite(`${arm.name}: doctor reports decision invariants kept by the verbs`, async () => {
    const f = await arm.make();
    try {
      await seedWorkingSet(f.store);
      const engine = new LocalEngine(f.store);
      const d = await engine.decide({
        class: 'other',
        options: ['Here', 'There'],
        project: 'MMR',
        question: 'Where?',
        recommended: 1,
        tasks: ['MMR-4'],
      });
      expect(byCode((await f.doctor.diagnose(undefined)).findings, 'invalid-decision')).toEqual([]);
      await f.db
        .updateTable('decision')
        .set({ options: arm.dialect.codecs.json.encode(['Only']), why: ' ' })
        .where('id', '=', d.id)
        .execute();
      const findings = byCode((await f.doctor.diagnose(undefined)).findings, 'invalid-decision');
      expect(findings.some((item) => item.stem === d.id && item.message.includes('options'))).toBe(
        true,
      );
      expect(findings.some((item) => item.message.includes('blank'))).toBe(true);
      await arm.unconstrained(f.db, [
        "INSERT INTO decision_task (decision_id, task) VALUES ('MMR-q99', 'MMR-4')",
      ]);
      expect(
        byCode((await f.doctor.diagnose(undefined)).findings, 'invalid-decision').some(
          (item) => item.stem === 'MMR-q99',
        ),
      ).toBe(true);
    } finally {
      await f.close();
    }
  });

  testOnSqlite(
    `${arm.name}: doctor reports checklist items that break a rule the verbs keep`,
    async () => {
      const f = await arm.make();
      try {
        await seedWorkingSet(f.store);
        const engine = new LocalEngine(f.store);
        for (const content of ['one', 'two', 'three', 'four']) {
          await engine.itemAdd({ content, task: 'MMR-4' });
        }
        await engine.itemCheck({ number: 1, task: 'MMR-4' });
        await engine.itemDrop({ number: 2, reason: 'no', task: 'MMR-4' });
        expect(
          byCode((await f.doctor.diagnose(undefined)).findings, 'invalid-checklist-item'),
        ).toEqual([]);
        await arm.unconstrained(f.db, [
          "UPDATE checklist_item SET number = 0 WHERE node_id = 'MMR-4' AND number = 4",
          "UPDATE checklist_item SET content = ' ' WHERE node_id = 'MMR-4' AND number = 3",
          "UPDATE checklist_item SET reason = NULL WHERE node_id = 'MMR-4' AND number = 2",
          "UPDATE checklist_item SET reason = 'why' WHERE node_id = 'MMR-4' AND number = 1",
          "UPDATE checklist_item SET settled_at = NULL WHERE node_id = 'MMR-4' AND number = 1",
          "INSERT INTO checklist_item (node_id, number, content, state, reason, created_at, settled_at) VALUES ('MMR-404', 1, 'x', 'open', NULL, '2026-01-01T00:00:00.000Z', NULL)",
          "INSERT INTO checklist_item (node_id, number, content, state, reason, created_at, settled_at) VALUES ('MMR-1', 1, 'x', 'open', NULL, '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z')",
          "INSERT INTO checklist_item (node_id, number, content, state, reason, created_at, settled_at) VALUES ('MMR-1', 2, 'x', 'checked', NULL, '2026-01-02T00:00:00.000Z', '2026-01-01T00:00:00.000Z')",
          "INSERT INTO checklist_item (node_id, number, content, state, reason, created_at, settled_at) VALUES ('MMR-4', 5, 'x', 'open', NULL, 'banana', NULL)",
          "INSERT INTO checklist_item (node_id, number, content, state, reason, created_at, settled_at) VALUES ('MMR-4', 6, 'x', 'checked', NULL, '2026-11-16T09:00:00.000Z', '2026-11-16T10:00:00.000+05:00')",
        ]);
        const messages = byCode(
          (await f.doctor.diagnose(undefined)).findings,
          'invalid-checklist-item',
        ).map((item) => item.message);
        expect(messages.toSorted()).toEqual(
          [
            'MMR-4 item 0 number must be a positive integer',
            'MMR-4 item 3 content is blank',
            'MMR-4 item 2 is dropped without a reason',
            'MMR-4 item 1 is checked but carries a reason',
            'MMR-4 item 1 is checked without a settled_at',
            'MMR-404 item 1 names a missing task',
            'MMR-1 item 1 names an initiative, not a task',
            'MMR-1 item 1 is open but has a settled_at',
            'MMR-1 item 2 names an initiative, not a task',
            'MMR-1 item 2 settled_at is before its created_at',
            'MMR-4 item 5 created_at is not a canonical UTC instant',
            'MMR-4 item 6 settled_at is not a canonical UTC instant',
          ].toSorted(),
        );
      } finally {
        await f.close();
      }
    },
  );

  testOnSqlite(
    `${arm.name}: doctor reports delivery entries and run journals that break a rule`,
    async () => {
      const f = await arm.make();
      try {
        await seedWorkingSet(f.store);
        const engine = new LocalEngine(f.store);
        await createProject(f.store, { key: 'OTH', name: 'Other' });
        const otherRoot = await createInitiative(f.store, {
          projectId: 'OTH',
          title: 'Other',
        });
        const otherPhase = await createPhase(f.store, {
          parentId: otherRoot.id,
          title: 'Phase',
        });
        await engine.deliveryCreate({
          phase: 'MMR-2',
          tasks: [],
          title: 'Attempt',
        });
        await engine.deliveryCreate({
          phase: otherPhase.id,
          tasks: [],
          title: 'Foreign',
        });
        await engine.deliveryLimitation({ id: 'MMR-d1', text: 'one' });
        await engine.deliveryDecline({
          finding: 'two',
          id: 'MMR-d1',
          reason: 'why',
        });
        await engine.deliveryLimitation({ id: 'MMR-d1', text: 'three' });
        const frozen = await engine.scratchCreate({
          anchors: ['MMR-d1'],
          project: 'MMR',
          title: 'Frozen journal',
        });
        const artifact = await engine.scratchFreeze({
          expectedUpdatedAt: frozen.updatedAt,
          id: frozen.id,
          summary: 'journal',
        });
        // A discarded journal holds nothing, so the live pad beside it is no fault.
        const dropped = await engine.scratchCreate({
          anchors: ['MMR-d1'],
          project: 'MMR',
          title: 'Dropped journal',
        });
        await engine.scratchDiscard({ expectedUpdatedAt: dropped.updatedAt, id: dropped.id });
        const live = await engine.scratchCreate({
          anchors: ['MMR-d1'],
          project: 'MMR',
          title: 'Live journal',
        });
        const loose = await engine.scratchCreate({
          project: 'MMR',
          title: 'Loose',
        });
        const codes = new Set(['invalid-delivery-finding', 'invalid-run-journal']);
        const found = async () =>
          (await f.doctor.diagnose(undefined)).findings.filter((item) => codes.has(item.code));
        expect(await found()).toEqual([]);
        await arm.unconstrained(f.db, [
          "UPDATE delivery_finding SET number = 0 WHERE delivery_id = 'MMR-d1' AND number = 3",
          "UPDATE delivery_finding SET text = ' ' WHERE delivery_id = 'MMR-d1' AND number = 1",
          "UPDATE delivery_finding SET reason = NULL WHERE delivery_id = 'MMR-d1' AND number = 2",
          "INSERT INTO delivery_finding (delivery_id, number, kind, text, reason, created_at) VALUES ('MMR-d404', 1, 'limitation', 'x', NULL, '2026-01-01T00:00:00.000Z')",
          "INSERT INTO delivery_finding (delivery_id, number, kind, text, reason, created_at) VALUES ('MMR-d1', 7, 'limitation', 'x', 'why', '2026-01-01T00:00:00.000Z')",
          "INSERT INTO delivery_finding (delivery_id, number, kind, text, reason, created_at) VALUES ('MMR-d1', 8, 'limitation', 'x', NULL, 'banana')",
          "INSERT INTO delivery_finding (delivery_id, number, kind, text, reason, created_at) VALUES ('MMR-d1', 9, 'limitation', 'x', NULL, '2026-11-16T10:00:00.000+05:00')",
          `UPDATE scratchpad SET delivery = 'MMR-d1' WHERE id = '${loose.id}'`,
          `UPDATE artifact SET delivery = 'OTH-d1' WHERE id = '${artifact.id}'`,
        ]);
        const messages = (await found()).map((item) => item.message).toSorted();
        expect(messages).toEqual(
          [
            'MMR-d1 entry 0 number must be a positive integer',
            'MMR-d1 entry 1 text is blank',
            'MMR-d1 entry 2 is declined without a reason',
            'MMR-d404 entry 1 names a missing delivery',
            'MMR-d1 entry 7 is a limitation but carries a reason',
            'MMR-d1 entry 8 created_at is not a canonical UTC instant',
            'MMR-d1 entry 9 created_at is not a canonical UTC instant',
            `delivery MMR-d1 has 2 live scratchpads: ${[live.id, loose.id].toSorted().join(', ')}`,
            `artifact ${artifact.id} delivery OTH-d1 is in project OTH, not MMR`,
          ].toSorted(),
        );
      } finally {
        await f.close();
      }
    },
  );

  testOnSqlite(
    `${arm.name}: delivery references the verbs produce diagnose clean, and every other state reports invalid-delivery`,
    async () => {
      const f = await arm.make();
      try {
        await seedWorkingSet(f.store);
        const engine = new LocalEngine(f.store);
        const later = await createPhase(f.store, {
          parentId: 'MMR-1',
          title: 'Later',
        });
        await createProject(f.store, { key: 'OTH', name: 'Other' });
        const otherRoot = await createInitiative(f.store, {
          projectId: 'OTH',
          title: 'Other',
        });
        const otherPhase = await createPhase(f.store, {
          parentId: otherRoot.id,
          title: 'Phase',
        });
        const task = async (title: string, parentId = 'MMR-2') =>
          (await createTask(f.store, { parentId, title })).id;
        const landedTask = await task('Landed', later.id);
        const [missing, foreign, outside, queued, abandoned, liveOnLanded, doneOnLive] = [
          await task('Missing'),
          await task('Foreign'),
          await task('Outside'),
          await task('Queued'),
          await task('Abandoned'),
          await task('Live on landed'),
          await task('Done on live'),
        ];
        await engine.deliveryCreate({
          phase: 'MMR-2',
          tasks: ['MMR-4'],
          title: 'Live',
        });
        await engine.deliveryCreate({
          phase: 'MMR-2',
          tasks: [],
          title: 'Landed',
        });
        await engine.deliveryCreate({
          phase: otherPhase.id,
          tasks: [],
          title: 'Foreign',
        });
        for (const id of [landedTask, foreign, doneOnLive]) {
          await engine.done({ id });
        }
        await queueTask(f.store, queued, { session: 'reservation' });
        await engine.abandon({ id: abandoned });
        await arm.unconstrained(f.db, [
          "UPDATE delivery SET lifecycle = 'landed' WHERE id IN ('MMR-d2', 'OTH-d1')",
          `UPDATE node SET delivery = 'MMR-d2' WHERE id = '${landedTask}'`,
        ]);
        expect(byCode((await f.doctor.diagnose(undefined)).findings, 'invalid-delivery')).toEqual(
          [],
        );

        // A non-task cannot carry a reference: the column's CHECK refuses it.
        await arm.unconstrained(f.db, [
          `UPDATE node SET delivery = 'MMR-d99' WHERE id = '${missing}'`,
          `UPDATE node SET delivery = 'OTH-d1' WHERE id = '${foreign}'`,
          `UPDATE node SET delivery = 'MMR-d1', parent_id = '${later.id}' WHERE id = '${outside}'`,
          `UPDATE node SET delivery = 'MMR-d1' WHERE id IN ('${queued}', '${abandoned}', '${doneOnLive}')`,
          `UPDATE node SET delivery = 'MMR-d2' WHERE id = '${liveOnLanded}'`,
        ]);
        const findings = byCode((await f.doctor.diagnose(undefined)).findings, 'invalid-delivery');
        const faults = new Map(findings.map((item) => [item.stem, item.message]));
        expect([...faults.keys()].toSorted()).toEqual(
          [missing, foreign, outside, queued, abandoned, liveOnLanded, doneOnLive].toSorted(),
        );
        expect(faults.get(missing)).toContain('missing delivery');
        expect(faults.get(foreign)).toContain('another project');
        expect(faults.get(outside)).toContain("the delivery's phase");
        expect(faults.get(queued)).toContain('queued');
        expect(faults.get(abandoned)).toContain('abandoned');
        expect(faults.get(liveOnLanded)).toContain('non-terminal');
        expect(faults.get(doneOnLive)).toContain('landed');
        expect(findings.find((item) => item.stem === missing)).toMatchObject({
          evidence: { delivery: 'MMR-d99' },
          locator: `node/${missing}`,
          scopeKey: 'MMR',
          where: 'node · delivery',
        });
      } finally {
        await f.close();
      }
    },
  );

  testOnSqlite(
    `${arm.name}: an artifact link and a scratchpad anchor to a missing node both report orphan-link`,
    async () => {
      const f = await arm.make();
      try {
        await seedWorkingSet(f.store);
        await arm.unconstrained(f.db, [
          "INSERT INTO artifact_link (artifact_id, node_id) VALUES ('MMR-a1', 'MMR-404')",
          arm.anchorTo404,
        ]);

        const findings = byCode((await f.doctor.diagnose(undefined)).findings, 'orphan-link');
        expect(findings).toHaveLength(2);
        expect(findings[0]).toMatchObject({
          locator: 'artifact_link/MMR-a1',
          scopeKey: 'MMR',
          where: 'artifact_link · node_id',
        });
        // A scratchpad's stem is a UUID, so its owning project comes from the row,
        // never from the identity.
        expect(findings[1]).toMatchObject({
          scopeKey: 'MMR',
          where: 'scratchpad · anchors',
        });
        expect(findings[1]?.locator).toStartWith('scratchpad/');
      } finally {
        await f.close();
      }
    },
  );

  testOnSqlite(
    `${arm.name}: an empty or non-canonical stored timestamp reports malformed-timestamp with its row and column`,
    async () => {
      const f = await arm.make();
      try {
        await seedWorkingSet(f.store);
        await sql
          .raw("UPDATE project SET archived_at = '2026-09-01' WHERE key = 'OPS'")
          .execute(f.db);
        await sql
          .raw("UPDATE node SET created_at = '2026-09-01 00:00:00' WHERE id = 'MMR-3'")
          .execute(f.db);
        // The legacy empty value a v0.20 export carries through import.
        await sql.raw("UPDATE artifact SET updated_at = '' WHERE id = 'MMR-a1'").execute(f.db);
        // Canonical in shape, but no such day.
        await sql
          .raw("UPDATE seed SET updated_at = '2026-02-30T00:00:00.000Z' WHERE id = 'MMR-s1'")
          .execute(f.db);

        const findings = byCode(
          (await f.doctor.diagnose(undefined)).findings,
          'malformed-timestamp',
        );
        expect(findings.map((item) => [item.locator, item.where, item.evidence.value])).toEqual([
          ['project/OPS', 'project · archived_at', '2026-09-01'],
          ['node/MMR-3', 'node · created_at', '2026-09-01 00:00:00'],
          ['artifact/MMR-a1', 'artifact · updated_at', ''],
          ['seed/MMR-s1', 'seed · updated_at', '2026-02-30T00:00:00.000Z'],
        ]);
        expect(findings[2]).toMatchObject({
          evidence: { updated_at: '' },
          scopeKey: 'MMR',
          // The row still reads; only its order among its kind is wrong.
          severity: 'warn',
          stem: 'MMR-a1',
        });
      } finally {
        await f.close();
      }
    },
  );

  testOnSqlite(
    `${arm.name}: a malformed brief instant reports malformed-timestamp against the brief`,
    async () => {
      const f = await arm.make();
      try {
        await seedWorkingSet(f.store);
        await sql
          .raw(
            "UPDATE brief SET page_read_at = '', saved_at = '2026-09-03 08:05:00', read_at = 'x' WHERE id = 'MMR-b1'",
          )
          .execute(f.db);

        const findings = byCode(
          (await f.doctor.diagnose(undefined)).findings,
          'malformed-timestamp',
        );
        expect(findings.map((item) => [item.stem, item.scopeKey, item.where])).toEqual([
          ['MMR-b1', 'MMR', 'brief · page_read_at'],
          ['MMR-b1', 'MMR', 'brief · saved_at'],
          ['MMR-b1', 'MMR', 'brief · read_at'],
        ]);
      } finally {
        await f.close();
      }
    },
  );

  testOnSqlite(
    `${arm.name}: a malformed inbox entry instant reports malformed-timestamp against its project`,
    async () => {
      const f = await arm.make();
      try {
        await seedWorkingSet(f.store);
        await f.store.inbox.open({
          at: '2026-09-03T08:05:00.000Z',
          kind: 'blocked',
          project: 'MMR',
          subject: 'MMR-1',
        });
        await sql.raw("UPDATE inbox_entry SET started_at = 'x', read_at = ''").execute(f.db);

        const findings = byCode(
          (await f.doctor.diagnose(undefined)).findings,
          'malformed-timestamp',
        );
        expect(findings.map((item) => [item.scopeKey, item.where])).toEqual([
          ['MMR', 'inbox_entry · started_at'],
          ['MMR', 'inbox_entry · read_at'],
        ]);
      } finally {
        await f.close();
      }
    },
  );

  testOnSqlite(
    `${arm.name}: a malformed timestamp on a history or child row is attributed to the record it belongs to`,
    async () => {
      const f = await arm.make();
      try {
        await seedWorkingSet(f.store);
        await sql
          .raw("UPDATE annotation SET created_at = '' WHERE node_id = 'MMR-3'")
          .execute(f.db);
        await sql.raw("UPDATE transition_log SET at = '' WHERE project_key = 'OPS'").execute(f.db);
        await sql.raw("UPDATE seed_history SET at = 'x' WHERE seed_id = 'MMR-s1'").execute(f.db);
        await sql.raw("UPDATE scratchpad SET updated_at = ''").execute(f.db);

        const findings = byCode(
          (await f.doctor.diagnose(undefined)).findings,
          'malformed-timestamp',
        );
        expect(
          findings.map((item) => [
            item.locator.split('/')[0],
            item.stem,
            item.scopeKey,
            item.where,
          ]),
        ).toEqual([
          ['annotation', 'MMR-3', 'MMR', 'annotation · created_at'],
          ['transition_log', 'OPS', 'OPS', 'transition_log · at'],
          ['seed_history', 'MMR-s1', 'MMR', 'seed_history · at'],
          ['scratchpad', expect.any(String), 'MMR', 'scratchpad · updated_at'],
        ]);
        // The project-keyed transition is OPS's, so a scope reaches it and only it.
        const scoped = byCode((await f.doctor.diagnose('OPS')).findings, 'malformed-timestamp');
        expect(scoped.map((item) => item.where)).toEqual(['transition_log · at']);
      } finally {
        await f.close();
      }
    },
  );

  testOnSqlite(
    `${arm.name}: a malformed timestamp on a delivery or its history is attributed to the delivery`,
    async () => {
      const f = await arm.make();
      try {
        await seedWorkingSet(f.store);
        const engine = new LocalEngine(f.store);
        const delivery = await engine.deliveryCreate({
          phase: 'MMR-2',
          tasks: [],
          title: 'Attempt',
        });
        await f.store.deliveries.patch('MMR', 1, {}, [
          {
            at: '2026-09-01T00:00:00.000Z',
            block_owner: null,
            from_value: 'none',
            kind: 'hold',
            reason: 'wait',
            task: null,
            to_value: 'paused',
          },
        ]);
        await sql.raw(`UPDATE delivery SET created_at = '2026-09-01'`).execute(f.db);
        await sql.raw(`UPDATE delivery_history SET at = 'x'`).execute(f.db);

        const findings = byCode(
          (await f.doctor.diagnose(undefined)).findings,
          'malformed-timestamp',
        );
        expect(findings.map((item) => [item.stem, item.scopeKey, item.where])).toEqual([
          [delivery.id, 'MMR', 'delivery · created_at'],
          [delivery.id, 'MMR', 'delivery_history · at'],
        ]);
      } finally {
        await f.close();
      }
    },
  );

  testOnSqlite(
    `${arm.name}: a malformed timestamp past the first read batch is reported, its message on one line`,
    async () => {
      const f = await arm.make();
      try {
        await seedWorkingSet(f.store);
        await sql
          .raw(
            `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${String(TIMESTAMP_BATCH + 1)}) INSERT INTO annotation (node_id, content, created_at) SELECT 'MMR-3', 'filler', '2026-09-01T00:00:00.000Z' FROM n`,
          )
          .execute(f.db);
        await sql
          .raw(
            "UPDATE annotation SET created_at = 'bad\nvalue' WHERE id = (SELECT max(id) FROM annotation)",
          )
          .execute(f.db);

        const findings = byCode(
          (await f.doctor.diagnose(undefined)).findings,
          'malformed-timestamp',
        );
        expect(findings).toHaveLength(1);
        expect(findings[0]?.evidence.value).toBe('bad\nvalue');
        expect(findings[0]?.message).not.toContain('\n');
      } finally {
        await f.close();
      }
    },
  );

  testOnSqlite(
    `${arm.name}: a stored schema version other than this binary reports schema-version`,
    async () => {
      const f = await arm.make({ fresh: true });
      try {
        await sql
          .raw("INSERT INTO schema_version (version, applied_at) VALUES (99, 'x')")
          .execute(f.db);

        const [item, ...rest] = byCode(
          (await f.doctor.diagnose(undefined)).findings,
          'schema-version',
        );
        expect(rest).toEqual([]);
        expect(item).toMatchObject({
          locator: 'schema_version',
          scopeKey: 'store',
          stem: 'store',
          where: 'schema_version · version',
        });
        expect(item?.message).toContain('version 99');
        // A newer schema is the same advice on either dialect: this binary is old.
        expect(item?.message).toContain('upgrade the binary; a newer schema is never downgraded');
      } finally {
        await f.close();
      }
    },
  );

  test(`${arm.name}: a stored schema version behind this binary names the dialect's remedy`, async () => {
    const f = await arm.make({ fresh: true });
    try {
      await sql.raw('DELETE FROM schema_version').execute(f.db);
      await sql
        .raw("INSERT INTO schema_version (version, applied_at) VALUES (0, 'x')")
        .execute(f.db);

      const [item, ...rest] = byCode(
        (await f.doctor.diagnose(undefined)).findings,
        'schema-version',
      );
      expect(rest).toEqual([]);
      expect(item?.message).toContain('version 0');
      expect(item?.message).toContain(arm.dialect.schemaRemedy.behind);
    } finally {
      await f.close();
    }
  });

  test(`${arm.name}: a database with no schema at all reports only schema-version, without throwing`, async () => {
    // No `upgradeSchema` call: the table queries the other checks run would
    // throw against a database that has none of their tables yet.
    const { db, close } = await arm.empty();
    const doctor = createSqlDoctorBackend(db, arm.dialect);
    try {
      const { findings } = await doctor.diagnose(undefined);
      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({
        check: 'schema-version',
        scopeKey: 'store',
      });
      expect(findings[0]?.message).toContain('absent');
      expect(findings[0]?.message).toContain(arm.dialect.schemaRemedy.missing);
    } finally {
      await close();
    }
  });

  test(`${arm.name}: connectivity failure throws rather than becoming a finding`, async () => {
    const f = await arm.make();
    await f.close();
    // Doctor's own nonzero exit reports an unreachable store: there is no record
    // health to report, clean or otherwise. try/catch rather than `.rejects`,
    // which the await-thenable lint refuses here.
    let threw = false;
    try {
      await f.doctor.diagnose(undefined);
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
  });

  testOnSqlite(
    `${arm.name}: a project scope narrows to that project and excludes another project`,
    async () => {
      const f = await arm.make();
      try {
        await seedWorkingSet(f.store);
        await createProject(f.store, {
          description: null,
          key: 'ZZZ',
          name: 'Zed',
        });
        await sql.raw("UPDATE project SET last_seq = 0 WHERE key = 'MMR'").execute(f.db);
        await arm.unconstrained(f.db, ["UPDATE node SET parent_id = 'MMR-404' WHERE id = 'MMR-2'"]);
        // ZZZ has a finding of its own, so scoping to MMR must exclude it.
        await arm.unconstrained(f.db, [
          `INSERT INTO node (id, project_key, type, seq, title, next_present, created_at, updated_at) VALUES ('ZZZ-1', 'ZZZ', 'task', 1, 'Zed task', ${arm.falseLiteral}, '2026-09-01T00:00:00.000Z', '2026-09-01T00:00:00.000Z')`,
          "UPDATE node SET parent_id = 'ZZZ-404' WHERE id = 'ZZZ-1'",
        ]);

        const scoped = await f.doctor.diagnose('MMR');
        expect(scoped.findings.map((item) => item.scopeKey)).toEqual(['MMR', 'MMR']);
        expect(scoped.scope?.key).toBe('MMR');
        expect(scoped.scope?.matched_records).toBeGreaterThan(0);

        const all = await f.doctor.diagnose(undefined);
        expect(all.scope).toBeNull();
        expect(new Set(all.findings.map((item) => item.scopeKey))).toEqual(new Set(['MMR', 'ZZZ']));
      } finally {
        await f.close();
      }
    },
  );

  testOnSqlite(
    `${arm.name}: a schema mismatch dominates scoping: even a project scope sees only the schema-version finding`,
    async () => {
      const f = await arm.make({ fresh: true });
      try {
        await seedWorkingSet(f.store);
        await sql.raw("UPDATE project SET last_seq = 0 WHERE key = 'MMR'").execute(f.db);
        await sql
          .raw("INSERT INTO schema_version (version, applied_at) VALUES (99, 'x')")
          .execute(f.db);

        const scoped = await f.doctor.diagnose('MMR');
        expect(scoped.findings.map((item) => item.check)).toEqual(['schema-version']);
      } finally {
        await f.close();
      }
    },
  );

  testOnSqlite(
    `${arm.name}: the facet groups records by project with the row locator and the finding's evidence`,
    async () => {
      const f = await arm.make();
      try {
        await seedWorkingSet(f.store);
        await createProject(f.store, {
          description: null,
          key: 'ZZZ',
          name: 'Zed',
        });
        await arm.unconstrained(f.db, ["UPDATE node SET parent_id = 'MMR-404' WHERE id = 'MMR-2'"]);

        const facet = await f.doctor.facet(undefined);
        expect(facet.finding_total).toBe(1);
        expect(facet.groups).toHaveLength(1);
        const group = facet.groups[0];
        expect(group).toMatchObject({ finding_count: 1, project: 'MMR' });
        expect(group?.records[0]).toEqual({
          cause: 'dangling parent',
          evidence: { parent_id: 'MMR-404' },
          field: 'parent_id',
          id: 'MMR-2',
          locator: 'node/MMR-2',
          note: 'MMR-2 names parent MMR-404, which no node row holds',
          severity: 'error',
          value: 'MMR-404',
        });
        expect(facet.scanned_at).not.toBe('');
      } finally {
        await f.close();
      }
    },
  );
});
