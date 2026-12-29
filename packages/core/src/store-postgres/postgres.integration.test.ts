import { expect, test } from 'bun:test';

import type { EngineInput } from '@mimir/contract';
import { sql } from 'kysely';

import { createInitiative, createPhase, createProject, createTask } from '../create';
import { LocalEngine } from '../engine';
import { blockTask, updateNode } from '../mutations';
import { createRunStore } from '../runs';
import { sandboxPostgresUrlFromEnvironment } from '../sandbox-authority';
import type { StoreDialect } from '../store-sql/dialect';
import { createSqlStore } from '../store-sql/store';
import { errorOf, observe, seedWorkingSet, withoutStamp } from '../testing/conformance';
import { checkFreezeRetries } from '../testing/freeze-retries';
import { approveGuidanceChange, checkGuidanceChange } from '../testing/guidance';
import { addingRule } from '../testing/guidance-board';
import { nodeIdOf, pairTestDevice, projectIdOf } from '../testing/store';
import { saveWorkflowAsRead, workflowDraft } from '../testing/workflow';
import { enableWorkflowForTest } from '../testing/workflow-activation';
import { createTokenStore } from '../tokens';
import { documentSource } from '../transfer-source';
import { openPostgres } from './client';
import { postgresDialect } from './dialect';
import {
  assertSchemaCurrent,
  createPostgresStore,
  readSchemaVersion,
  SCHEMA_VERSION,
  upgradeSchema,
} from './index';
import { createThrowawaySchema } from './testing';

/**
 * The real-Postgres lane. The ordinary suite runs the backend on
 * PGlite, which is real PostgreSQL but not the real client: `pg` over a socket
 * parses types, pools connections, and reports SQLSTATEs through its own path,
 * and only a server can be written to by two operating-system processes at
 * once. This lane guards that seam and the concurrency claim behind it.
 *
 * Each case owns a throwaway SQL schema, so a run neither sees nor disturbs
 * anything else in the database, and drops it afterwards.
 *
 * Run `bun run sandbox test`; its authority enables this disposable-server lane.
 */
const POSTGRES_URL = sandboxPostgresUrlFromEnvironment();
const lane = test.skipIf(POSTGRES_URL === undefined);

/** How many tasks, and how many contended patches, EACH worker process lands.
 * The two races run one after the other: mixing the two kinds of write would
 * measure a hot spot rather than a race (see the worker's header). */
const TASKS = 25;
const PATCHES = 20;

/** Run `body` against a fresh, empty schema, dropping it afterwards. */
async function onFreshSchema<T>(body: (url: string) => Promise<T>): Promise<T> {
  const schema = await createThrowawaySchema(POSTGRES_URL ?? '');
  try {
    return await body(schema.url);
  } finally {
    await schema.drop();
  }
}

lane('upgradeSchema builds the schema from empty, and the gate then passes', async () => {
  await onFreshSchema(async (url) => {
    const handle = openPostgres(url);
    try {
      expect(await readSchemaVersion(handle.db)).toBeNull();
      const report = await upgradeSchema(handle.db);
      expect(report).toEqual({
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
      // The gate is the thing the whole schema posture rests on: it must accept
      // exactly what the migrator just produced.
      await assertSchemaCurrent(handle.db);
      expect(await readSchemaVersion(handle.db)).toBe(SCHEMA_VERSION);
    } finally {
      await handle.close();
    }
  });
});

lane(
  'the conformance fixture round trips through export and import on real Postgres',
  async () => {
    await onFreshSchema(async (sourceUrl) => {
      await onFreshSchema(async (targetUrl) => {
        const source = openPostgres(sourceUrl);
        const target = openPostgres(targetUrl);
        try {
          await upgradeSchema(source.db);
          await upgradeSchema(target.db);
          const from = createPostgresStore(source.db);
          const into = createPostgresStore(target.db);

          await seedWorkingSet(from);
          const document = await from.export();
          const report = await into.import(documentSource(document), {
            dryRun: false,
            mode: 'fresh',
          });
          expect(report.mode).toBe('fresh');
          expect(report.created).toBeGreaterThan(0);

          // Identity, timestamps, and counters all preserved: the two stores read
          // back the same facts, and re-exporting reproduces the same document.
          expect(await observe(into)).toEqual(await observe(from));
          expect(withoutStamp(await into.export())).toEqual(withoutStamp(document));
        } finally {
          await target.close();
          await source.close();
        }
      });
    });
  },
  30_000,
);

lane('two concurrent upgrades from empty apply each migration exactly once', async () => {
  await onFreshSchema(async (url) => {
    const first = openPostgres(url);
    const second = openPostgres(url);
    try {
      const reports = await Promise.all([upgradeSchema(first.db), upgradeSchema(second.db)]);
      // Each migration takes the advisory lock in its own transaction and
      // re-reads the version inside it, so the two runs may split the
      // migrations between them, but together they apply each one exactly once.
      const applied = reports.flatMap((report) => report.applied);
      expect(applied.toSorted()).toEqual(Object.keys(postgresDialect.migrations).toSorted());
      expect(reports.map((report) => report.to)).toEqual([SCHEMA_VERSION, SCHEMA_VERSION]);
      // `count(*)` is a bigint: node-postgres hands it back as a string.
      const rows = await sql<{ count: string }>`
        select count(*) as count from schema_version
      `.execute(first.db);
      expect(Number(rows.rows[0]?.count)).toBe(SCHEMA_VERSION);
    } finally {
      await second.close();
      await first.close();
    }
  });
});

lane('simultaneous run admissions on a real server let exactly one in', async () => {
  await onFreshSchema(async (url) => {
    const handle = openPostgres(url);
    try {
      await upgradeSchema(handle.db);
      const runs = createRunStore({ db: handle.db, dialect: postgresDialect });
      const results = await Promise.all(
        ['a', 'b', 'c', 'd'].map((id) =>
          runs.admit({
            budget: { dailyTokens: Number.MAX_SAFE_INTEGER, since: '2000-01-01T00:00:00.000Z' },
            id,
            kind: 'groom',
            model: 'opus',
            project: 'MMR',
            reservedTokens: 1000,
            runner: `host-${id}`,
            staleAfterMs: 60_000,
            task: 'MMR-1',
            trigger: 'console',
          }),
        ),
      );
      expect(results.filter((result) => result.admitted)).toHaveLength(1);
    } finally {
      await handle.close();
    }
  });
});

// The budget race (MMR-632): B's admission begins while A's is still open, and
// A closes unsettled, charging its whole reservation, before B could insert.
// Admission sums the day's charges in its own serialized transaction, so B is
// refused and the day stays within its budget whichever way the two interleave.
lane(
  'an admission waiting on another sees its charge on a real server',
  async () => {
    await onFreshSchema(async (url) => {
      const handle = openPostgres(url);
      try {
        await upgradeSchema(handle.db);
        const runs = createRunStore({ db: handle.db, dialect: postgresDialect });
        const since = '2000-01-01T00:00:00.000Z';
        const budget = { dailyTokens: 10_000_000, since };
        const admission = (id: string, dialect = postgresDialect) =>
          createRunStore({ db: handle.db, dialect }).admit({
            budget,
            id,
            kind: 'groom',
            model: 'opus',
            project: 'MMR',
            reservedTokens: 4_000_000,
            runner: `host-${id}`,
            staleAfterMs: 60_000,
            task: 'MMR-1',
            trigger: 'console',
          });
        const unsettled = {
          costEstimateUsd: null,
          outcome: 'failed',
          state: 'failed' as const,
          usage: { cacheReadTokens: 0, cacheWriteTokens: 0, inputTokens: 0, outputTokens: 0 },
          usageSettled: false,
        };
        // 4M already spent today.
        await admission('spent');
        await runs.close('spent', 'host-spent', unsettled);
        for (let round = 0; round < 5; round += 1) {
          // A's admission holds its transaction open until B's has started.
          const { promise: bStarted, resolve: startB } = Promise.withResolvers<void>();
          const { promise: aInside, resolve: enterA } = Promise.withResolvers<void>();
          const holdsOpen: StoreDialect = {
            ...postgresDialect,
            write: (db, fn) =>
              postgresDialect.write(db, async (tx) => {
                const value = await fn(tx);
                enterA();
                await bStarted;
                return value;
              }),
          };
          const a = admission(`a${round}`, holdsOpen);
          await aInside;
          const b = admission(`b${round}`);
          // Give B time to reach the database and wait there.
          await Bun.sleep(50);
          startB();
          const admittedA = await a;
          if (admittedA.admitted) {
            await runs.close(`a${round}`, `host-a${round}`, unsettled);
          }
          const admittedB = await b;
          expect([admittedA.admitted, admittedB.admitted].filter(Boolean)).toHaveLength(
            round === 0 ? 1 : 0,
          );
          expect(await runs.tokensUsedSince(since)).toBeLessThanOrEqual(10_000_000);
          if (admittedB.admitted) {
            await runs.close(`b${round}`, `host-b${round}`, unsettled);
          }
        }
      } finally {
        await handle.close();
      }
    });
  },
  30_000,
);

// PGlite hands `bigint` back as a number, so only the real `pg` driver, which
// returns int8 as a string, proves the run store converts token counts.
lane('run token counts at and above 2^31 come back as numbers on a real server', async () => {
  await onFreshSchema(async (url) => {
    const handle = openPostgres(url);
    try {
      await upgradeSchema(handle.db);
      const runs = createRunStore({ db: handle.db, dialect: postgresDialect });
      const large = 2 ** 31 + 5;
      const admission = await runs.admit({
        budget: { dailyTokens: Number.MAX_SAFE_INTEGER, since: '2000-01-01T00:00:00.000Z' },
        id: 'r1',
        kind: 'groom',
        model: 'opus',
        project: 'MMR',
        reservedTokens: large,
        runner: 'host-a',
        staleAfterMs: 60_000,
        task: 'MMR-1',
        trigger: 'console',
      });
      expect(admission.admitted).toBe(true);
      const usage = {
        cacheReadTokens: large + 1,
        cacheWriteTokens: large + 2,
        inputTokens: large + 3,
        outputTokens: large + 4,
      };
      expect(await runs.recordUsage('r1', 'host-a', usage)).toBe('held');
      const run = await runs.get('r1');
      expect(run).toMatchObject({
        cache_read_tokens: large + 1,
        cache_write_tokens: large + 2,
        input_tokens: large + 3,
        output_tokens: large + 4,
        reserved_tokens: large,
      });
    } finally {
      await handle.close();
    }
  });
});

lane(
  'concurrent ## Next rewrites through the verb all settle',
  async () => {
    // The regression for the pooled-connection deadlock (MMR-379): `updateNode`
    // reads the current `## Next` before re-authoring it. While that read went
    // through the `Store` facet it took a SECOND pooled connection inside an
    // open transaction, so once the writers outnumbered the pool (`pg` defaults
    // to 10) every one of them held a connection and waited for one that would
    // never come. It cannot be expressed on PGlite, which has a single
    // in-process connection every read silently joins.
    const WRITERS = 12;
    await onFreshSchema(async (url) => {
      const handle = openPostgres(url);
      try {
        await upgradeSchema(handle.db);
        const store = createPostgresStore(handle.db);
        await createProject(store, { description: null, key: 'MMR', name: 'Mimir' });
        const containers = [];
        for (let index = 0; index < WRITERS; index += 1) {
          containers.push(
            await createInitiative(store, { projectId: 'MMR', title: `Initiative ${index}` }),
          );
        }

        // A deadlocked pool presents as a wall-clock hang: every writer holds a
        // connection and waits for one nobody will release. The bound is what
        // separates "slow under contention" from "will never finish".
        const started = performance.now();
        await Promise.all(
          containers.map((node) => updateNode(store, node.id, { next: `next for ${node.id}` })),
        );
        expect(performance.now() - started).toBeLessThan(20_000);

        const written = await sql<{ id: string; next_text: string }>`
          select id, next_text from node where next_present order by id
        `.execute(handle.db);
        expect(written.rows.length).toBe(WRITERS);
        for (const row of written.rows) {
          expect(row.next_text).toContain(row.id);
        }
      } finally {
        await handle.close();
      }
    });
  },
  60_000,
);

/** The worker script, addressed by path — it is spawned, never imported. */
const WORKER = new URL('testing-concurrency-worker.ts', import.meta.url).pathname;

/** Race two worker processes doing the same work, and fail with their stderr. */
async function race(args: readonly string[]): Promise<void> {
  const workers = ['a', 'b'].map((label) =>
    Bun.spawn(['bun', WORKER, ...args.map((arg) => (arg === '@label' ? label : arg))], {
      stderr: 'pipe',
      stdout: 'pipe',
    }),
  );
  const exits = await Promise.all(workers.map((worker) => worker.exited));
  for (const [index, code] of exits.entries()) {
    if (code !== 0) {
      throw new Error(await new Response(workers[index]?.stderr).text());
    }
  }
}

lane(
  'two processes writing one project lose no identity and no update',
  async () => {
    await onFreshSchema(async (url) => {
      const handle = openPostgres(url);
      try {
        await upgradeSchema(handle.db);
        const store = createPostgresStore(handle.db);
        await createProject(store, { description: null, key: 'MMR', name: 'Mimir' });
        const initiative = await createInitiative(store, {
          description: null,
          projectId: 'MMR',
          title: 'Shared store',
        });
        const phase = await createPhase(store, { parentId: initiative.id, title: 'Phase A' });
        const shared = await createTask(store, { parentId: phase.id, title: 'contended' });
        const baseRank = shared.rank ?? 0;
        const seeded = 3; // the initiative, the phase, and the contended task

        await race([url, 'create', phase.id, '@label', String(TASKS)]);

        const expected = seeded + 2 * TASKS;
        const nodes = await sql<{ seq: number }>`
          select seq from node where project_key = 'MMR' order by seq
        `.execute(handle.db);
        // An exact contiguous range, no gap and no repeat: every allocation the
        // two processes made was its own, and none was skipped.
        expect(nodes.rows.map((row) => row.seq)).toEqual(
          Array.from({ length: expected }, (_, index) => index + 1),
        );
        const project = await sql<{ last_seq: number }>`
          select last_seq from project where key = 'MMR'
        `.execute(handle.db);
        expect(project.rows[0]?.last_seq).toBe(expected);

        await race([url, 'patch', shared.id, '@label', String(PATCHES)]);

        // The contended read-modify-write: every annotation landed and every
        // increment survived, so no transaction overwrote another's read.
        const annotations = await sql<{ count: string }>`
          select count(*) as count from annotation where node_id = ${shared.id}
        `.execute(handle.db);
        expect(Number(annotations.rows[0]?.count)).toBe(2 * PATCHES);
        const patched = await sql<{ rank: number }>`
          select rank from node where id = ${shared.id}
        `.execute(handle.db);
        expect(patched.rows[0]?.rank).toBe(baseRank + 2 * PATCHES);
      } finally {
        await handle.close();
      }
    });
  },
  60_000,
);

lane('two orchestrators reserve one task with exactly one winning queue transition', async () => {
  await onFreshSchema(async (url) => {
    const handle = openPostgres(url);
    try {
      await upgradeSchema(handle.db);
      const store = createPostgresStore(handle.db);
      const engine = new LocalEngine(store);
      await createProject(store, { key: 'QUE', name: 'Queue' });
      const parent = await createInitiative(store, { projectId: 'QUE', title: 'i' });
      const task = await createTask(store, { parentId: parent.id, title: 't' });
      const results = await Promise.allSettled([
        engine.queue({ id: task.id, session: 'run-a' }),
        engine.queue({ id: task.id, session: 'run-b' }),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
      expect((await engine.getNode({ id: task.id })).status).toBe('queued');
      expect(await store.bodySections.readHistory(task.id)).toHaveLength(1);
    } finally {
      await handle.close();
    }
  });
});

lane(
  'two whole-task workers race to start one reservation without replacing its main',
  async () => {
    await onFreshSchema(async (url) => {
      const handle = openPostgres(url);
      try {
        await upgradeSchema(handle.db);
        const store = createPostgresStore(handle.db);
        const engine = new LocalEngine(store);
        await createProject(store, { key: 'OWN', name: 'Ownership' });
        const parent = await createInitiative(store, { projectId: 'OWN', title: 'i' });
        const task = await createTask(store, { parentId: parent.id, title: 't' });
        await engine.queue({ harness: 'codex', id: task.id, session: 'conversation' });
        const results = await Promise.allSettled([
          engine.start({ id: task.id, workerHarness: 'claude', workerSession: 'worker-a' }),
          engine.start({ id: task.id, workerHarness: 'codex', workerSession: 'worker-b' }),
        ]);
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
        const started = await engine.getNode({ facets: ['history'], id: task.id });
        expect(started).toMatchObject({
          harness: 'codex',
          session: 'conversation',
          status: 'in_progress',
        });
        const worker = started.workerSession;
        if (worker === undefined || worker === null) {
          throw new Error('winning start has no worker');
        }
        expect(['worker-a', 'worker-b']).toContain(worker);
        expect(started.history).toHaveLength(2);
        expect(started.history?.[1]?.handles?.worker_session).toBe(worker);
      } finally {
        await handle.close();
      }
    });
  },
);

lane(
  'an approved poll on competing Postgres connections mints once and rotates atomically',
  async () => {
    await onFreshSchema(async (url) => {
      const first = openPostgres(url);
      const second = openPostgres(url);
      try {
        await upgradeSchema(first.db);
        const one = createTokenStore({ db: first.db, dialect: postgresDialect });
        const two = createTokenStore({ db: second.db, dialect: postgresDialect });
        const prior = await pairTestDevice(one, 'laptop');
        const request = await one.request('laptop');
        await one.approve(request.user_code);
        const results = await Promise.all([
          one.poll(request.poll_secret),
          two.poll(request.poll_secret),
        ]);
        const minted = results.flatMap((result) =>
          result.status === 'approved' ? [result.token] : [],
        );
        expect(minted).toHaveLength(1);
        expect(results.map((result) => result.status).toSorted()).toEqual(['approved', 'expired']);
        expect(await one.list()).toHaveLength(1);
        expect(await one.list({ all: true })).toHaveLength(2);
        expect(await two.verify(prior)).toBeNull();
        expect(await two.verify(minted[0] ?? '')).toBe('laptop');
      } finally {
        await first.close();
        await second.close();
      }
    });
  },
);

lane('delivery records round-trip through the socket-backed store', async () => {
  await onFreshSchema(async (url) => {
    const handle = openPostgres(url);
    try {
      await upgradeSchema(handle.db);
      const store = createPostgresStore(handle.db);
      const engine = new LocalEngine(store);
      await createProject(store, { key: 'DEL', name: 'Delivery' });
      const initiative = await createInitiative(store, { projectId: 'DEL', title: 'Plan' });
      const phase = await createPhase(store, { parentId: initiative.id, title: 'Phase' });
      const delivery = await engine.deliveryCreate({
        phase: phase.id,
        title: 'Attempt',
      });
      const updated = await engine.deliveryUpdate({
        agreement: 'Ship',
        id: delivery.id,
        time_cap_minutes: 30,
      });
      const detail = {
        ...updated,
        declined: [],
        journal: { artifacts: [], scratchpad: null },
        limitations: [],
      };
      expect(await engine.getDelivery({ id: delivery.id })).toEqual(detail);
      const {
        follow_ups: _followUps,
        limitations: _limitations,
        declined: _declined,
        journal: _journal,
        rule_changes: _ruleChanges,
        ...listed
      } = updated;
      expect(await engine.deliveries({ project: 'DEL' })).toEqual([listed]);
      const exported = await store.export();
      expect(exported.projects[0]?.counters.delivery).toBe(1);
      expect(exported.deliveries[0]?.agreement).toBe('Ship');
      // int32 columns: a value past them is the Engine's validation refusal, never 22003.
      const overflow = await errorOf(
        engine.deliveryUpdate({ id: delivery.id, time_cap_minutes: 2 ** 31 }),
      );
      expect(overflow.code).toBe('validation');
      const seq = structuredClone(exported);
      const row = seq.deliveries[0];
      if (row !== undefined) {
        Object.assign(row, { id: `DEL-d${String(2 ** 31)}`, seq: 2 ** 31 });
      }
      await onFreshSchema(async (targetUrl) => {
        const target = openPostgres(targetUrl);
        try {
          await upgradeSchema(target.db);
          const refused = await errorOf(
            createPostgresStore(target.db).import(documentSource(seq), {
              dryRun: false,
              mode: 'fresh',
            }),
          );
          expect(refused.code).toBe('validation');
        } finally {
          await target.close();
        }
      });
    } finally {
      await handle.close();
    }
  });
});

for (const verb of ['land', 'abandon'] as const) {
  lane(
    `delivery ${verb} retries a concurrent member write without partial member effects`,
    async () => {
      await onFreshSchema(async (url) => {
        const handle = openPostgres(url);
        try {
          await upgradeSchema(handle.db);
          const store = createPostgresStore(handle.db);
          const engine = new LocalEngine(store);
          await createProject(store, { key: 'DEL', name: 'Delivery race' });
          const initiative = await createInitiative(store, { projectId: 'DEL', title: 'Plan' });
          const phase = await createPhase(store, { parentId: initiative.id, title: 'Phase' });
          const tasks = [];
          for (let i = 0; i < 3; i++) {
            tasks.push(await createTask(store, { parentId: phase.id, title: `Task ${i}` }));
          }
          const delivery = await engine.deliveryCreate({
            agreement: 'Terms',
            phase: phase.id,
            title: 'Attempt',
          });
          await engine.deliveryStart({ id: delivery.id });
          await engine.deliverySubmit({ id: delivery.id });
          for (const task of tasks) {
            await engine.start({ id: task.id });
            await engine.submit({ id: task.id });
            await engine.stage({ id: task.id });
          }
          const { promise: inside, resolve: entered } = Promise.withResolvers<void>();
          const { promise: changed, resolve: resume } = Promise.withResolvers<void>();
          const transact = store.deliveries.transact;
          let first = true;
          store.deliveries.transact = (key, seq, apply) =>
            transact(key, seq, async (snapshot, writer) => {
              if (first) {
                first = false;
                entered();
                await changed;
              }
              return apply(snapshot, writer);
            });
          const operation =
            verb === 'land'
              ? engine.deliveryLand({ id: delivery.id })
              : engine.deliveryAbandon({ id: delivery.id, reason: 'reset' });
          // Attach a rejection handler before the overlapping write can finish.
          const outcome = operation
            .then((value) => ({ value }))
            .catch((error: unknown) => ({ error }));
          await inside;
          const task = tasks[1];
          if (task === undefined) {
            throw new Error('missing fixture');
          }
          await engine.return({ id: task.id });
          resume();
          const result = await outcome;
          const document = await store.export();
          const members = document.nodes.filter((n) => n.delivery === delivery.id);
          if (verb === 'land') {
            expect('error' in result).toBe(true);
            expect(members.map((n) => n.lifecycle)).toEqual(['staged', 'in_progress', 'staged']);
            expect(document.deliveries[0]?.lifecycle).toBe('milestone');
            expect(document.transitions.some((r) => r.to_value === 'done')).toBe(false);
          } else {
            expect('value' in result).toBe(true);
            expect(members).toHaveLength(0);
            expect(document.nodes.filter((n) => n.type === 'task').map((n) => n.lifecycle)).toEqual(
              ['todo', 'todo', 'todo'],
            );
            expect(
              document.deliveries[0]?.history.filter((r) => r.to_value === 'released'),
            ).toHaveLength(3);
            expect(document.transitions.filter((r) => r.to_value === 'todo')).toHaveLength(3);
          }
        } finally {
          await handle.close();
        }
      });
    },
    30_000,
  );
}

lane(
  'decision overturn races a new task link without losing its annotation',
  async () => {
    await onFreshSchema(async (url) => {
      const handle = openPostgres(url);
      try {
        await upgradeSchema(handle.db);
        const store = createPostgresStore(handle.db);
        const engine = new LocalEngine(store);
        await createProject(store, { key: 'DEC', name: 'Decision race' });
        const parent = await createInitiative(store, { projectId: 'DEC', title: 'Plan' });
        const task = await createTask(store, { parentId: parent.id, title: 'Build' });
        const d = await engine.decide({
          class: 'other',
          options: ['Here', 'There'],
          project: 'DEC',
          question: 'Where?',
          recommended: 1,
        });
        const { promise: inside, resolve: entered } = Promise.withResolvers<void>();
        const { promise: changed, resolve: resume } = Promise.withResolvers<void>();
        const transact = store.decisions.transact;
        let first = true;
        store.decisions.transact = (id, apply) =>
          transact(id, async (snapshot, w) => {
            if (first) {
              first = false;
              entered();
              await changed;
            }
            return apply(snapshot, w);
          });
        const overturn = engine.overturn({ id: d.id, option: 2 });
        await inside;
        await engine.decisionUpdate({ id: d.id, tasks: [task.id] });
        resume();
        await overturn;
        const document = await store.export();
        expect(document.decisions[0]?.lifecycle).toBe('overturned');
        expect(document.decisions[0]?.tasks).toEqual([task.id]);
        expect(document.annotations.map((a) => a.content)).toContain(
          'decision DEC-q1 overturned: option 2 (There)',
        );
      } finally {
        await handle.close();
      }
    });
  },
  30000,
);

lane('concurrent item adds on one task get distinct consecutive numbers', async () => {
  await onFreshSchema(async (url) => {
    const handle = openPostgres(url);
    try {
      await upgradeSchema(handle.db);
      const store = createPostgresStore(handle.db);
      const engine = new LocalEngine(store);
      await createProject(store, { key: 'CHK', name: 'Checklists' });
      const parent = await createInitiative(store, { projectId: 'CHK', title: 'i' });
      const task = await createTask(store, { parentId: parent.id, title: 't' });
      await Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          engine.itemAdd({ content: `item ${i}`, task: task.id }),
        ),
      );
      const items = (await engine.getNode({ id: task.id })).items ?? [];
      expect(items.map((item) => item.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
      expect(new Set(items.map((item) => item.content)).size).toBe(8);
    } finally {
      await handle.close();
    }
  });
});

lane('two concurrent settles of one item leave one settled and one refused', async () => {
  await onFreshSchema(async (url) => {
    const handle = openPostgres(url);
    try {
      await upgradeSchema(handle.db);
      const store = createPostgresStore(handle.db);
      const engine = new LocalEngine(store);
      await createProject(store, { key: 'CHK', name: 'Checklists' });
      const parent = await createInitiative(store, { projectId: 'CHK', title: 'i' });
      const task = await createTask(store, { parentId: parent.id, title: 't' });
      await engine.itemAdd({ content: 'one', task: task.id });
      const results = await Promise.allSettled([
        engine.itemCheck({ number: 1, task: task.id }),
        engine.itemDrop({ number: 1, reason: 'race', task: task.id }),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const refused = results.find((r) => r.status === 'rejected');
      expect(refused?.status === 'rejected' && refused.reason).toMatchObject({ code: 'conflict' });
      const [item] = (await engine.getNode({ id: task.id })).items ?? [];
      expect(item?.state === 'checked' || item?.state === 'dropped').toBe(true);
    } finally {
      await handle.close();
    }
  });
});

lane('of guarded seed saves racing on one field from the same opening, one lands', async () => {
  await onFreshSchema(async (url) => {
    const handle = openPostgres(url);
    try {
      await upgradeSchema(handle.db);
      const store = createPostgresStore(handle.db);
      const engine = new LocalEngine(store);
      await createProject(store, { key: 'SDG', name: 'Seed guard' });
      const seed = await engine.seedCreate({
        description: 'Old description.',
        kind: 'bug',
        project: 'SDG',
        title: 'Scroll snaps to top',
      });
      const drafts = Array.from({ length: 6 }, (_, i) => `Session ${String(i)}.`);
      const results = await Promise.allSettled(
        drafts.map((description) =>
          engine.seedUpdate({
            description,
            expected: { description: 'Old description.' },
            id: seed.id,
          }),
        ),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      for (const refused of results.filter((r) => r.status === 'rejected')) {
        expect(refused.reason).toMatchObject({ code: 'conflict' });
      }
      const read = await engine.getSeed({ content: true, id: seed.id });
      expect(drafts).toContain(read.description ?? '');
    } finally {
      await handle.close();
    }
  });
});

lane('concurrent limitation and decline appends on one delivery get distinct numbers', async () => {
  await onFreshSchema(async (url) => {
    const handle = openPostgres(url);
    try {
      await upgradeSchema(handle.db);
      const store = createPostgresStore(handle.db);
      const engine = new LocalEngine(store);
      await createProject(store, { key: 'LST', name: 'Lists' });
      const initiative = await createInitiative(store, { projectId: 'LST', title: 'i' });
      const phase = await createPhase(store, { parentId: initiative.id, title: 'p' });
      const delivery = await engine.deliveryCreate({ phase: phase.id, tasks: [], title: 'd' });
      await Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          i % 2 === 0
            ? engine.deliveryLimitation({ id: delivery.id, text: `limit ${String(i)}` })
            : engine.deliveryDecline({
                finding: `finding ${String(i)}`,
                id: delivery.id,
                reason: 'why',
              }),
        ),
      );
      const read = await engine.getDelivery({ id: delivery.id });
      const numbers = [
        ...read.limitations.map((e) => e.number),
        ...read.declined.map((e) => e.number),
      ];
      expect(numbers.toSorted((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    } finally {
      await handle.close();
    }
  });
});

lane('two concurrent pads on one delivery leave one created and one conflict', async () => {
  await onFreshSchema(async (url) => {
    const handle = openPostgres(url);
    try {
      await upgradeSchema(handle.db);
      const store = createPostgresStore(handle.db);
      const engine = new LocalEngine(store);
      await createProject(store, { key: 'LST', name: 'Lists' });
      const initiative = await createInitiative(store, { projectId: 'LST', title: 'i' });
      const phase = await createPhase(store, { parentId: initiative.id, title: 'p' });
      const delivery = await engine.deliveryCreate({ phase: phase.id, tasks: [], title: 'd' });
      const results = await Promise.allSettled(
        [1, 2].map((n) =>
          engine.scratchCreate({
            anchors: [delivery.id],
            project: 'LST',
            title: `journal ${String(n)}`,
          }),
        ),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const refused = results.find((r) => r.status === 'rejected');
      expect(refused?.status === 'rejected' && refused.reason).toMatchObject({ code: 'conflict' });
      expect((await engine.getDelivery({ id: delivery.id })).journal.scratchpad).not.toBeNull();
    } finally {
      await handle.close();
    }
  });
});

lane(
  'delivery follow-ups round-trip across socket-backed stores and serialize competing links',
  async () => {
    await onFreshSchema(async (sourceUrl) => {
      await onFreshSchema(async (targetUrl) => {
        const source = openPostgres(sourceUrl);
        const target = openPostgres(targetUrl);
        try {
          await upgradeSchema(source.db);
          await upgradeSchema(target.db);
          const store = createPostgresStore(source.db);
          const engine = new LocalEngine(store);
          await createProject(store, { key: 'FUP', name: 'Follow-ups' });
          await createProject(store, { key: 'OTH', name: 'Other' });
          const plan = await createInitiative(store, { projectId: 'FUP', title: 'Plan' });
          const phase = await createPhase(store, { parentId: plan.id, title: 'Phase' });
          const task = await createTask(store, { parentId: phase.id, title: 'Task' });
          const seed = await engine.seedCreate({ kind: 'idea', project: 'OTH', title: 'Ask' });
          const delivery = await engine.deliveryCreate({ phase: phase.id, title: 'Attempt' });
          const outcomes = await Promise.allSettled([
            engine.deliveryUpdate({ follow_ups: [task.id], id: delivery.id }),
            engine.deliveryUpdate({ follow_ups: [task.id], id: delivery.id }),
          ]);
          expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
          expect(outcomes.filter((outcome) => outcome.status === 'rejected')).toHaveLength(1);
          await engine.deliveryUpdate({ follow_ups: [seed.id], id: delivery.id });
          await engine.deliveryUpdate({ id: delivery.id, unfollow_ups: [task.id] });
          const document = await store.export();
          const imported = createPostgresStore(target.db);
          await imported.import(documentSource(document), { dryRun: false, mode: 'fresh' });
          expect(withoutStamp(await imported.export())).toEqual(withoutStamp(document));
          expect(
            (await new LocalEngine(imported).getDelivery({ id: delivery.id })).follow_ups.map(
              (link) => link.id,
            ),
          ).toEqual([seed.id]);
        } finally {
          await target.close();
          await source.close();
        }
      });
    });
  },
);

lane(
  'the inbox check and its marks run on a real server, and checks at once leave one open entry',
  async () => {
    await onFreshSchema(async (url) => {
      const handle = openPostgres(url);
      try {
        await upgradeSchema(handle.db);
        const store = createPostgresStore(handle.db);
        const engine = new LocalEngine(store);
        await createProject(store, { key: 'TST', name: 'Test' });
        // An empty board: the check's transaction writes nothing and still commits.
        expect(await engine.inbox({})).toEqual([]);

        const init = await createInitiative(store, {
          projectId: await projectIdOf(store, 'TST'),
          title: 'init',
        });
        const phase = await createPhase(store, {
          parentId: await nodeIdOf(store, `TST-${String(init.seq)}`),
          title: 'phase',
        });
        const task = await createTask(store, {
          parentId: await nodeIdOf(store, `TST-${String(phase.seq)}`),
          title: 'Needs a key',
        });
        await blockTask(store, task.id, 'need a key', 'you');

        // Eight checks at once: the partial unique index and the guard leave one open entry.
        const listings = await Promise.all(Array.from({ length: 8 }, () => engine.inbox({})));
        expect(await store.inbox.listOpen()).toHaveLength(1);
        expect(listings.at(-1)?.map((row) => row.subject)).toEqual([task.id]);

        expect(await engine.inboxDismiss({ id: task.id })).toMatchObject({ subject: task.id });
        expect(await engine.inbox({})).toEqual([]);
      } finally {
        await handle.close();
      }
    });
  },
  30_000,
);

const ask = (on: LocalEngine, question: string) =>
  on.decide({ class: 'other', options: ['Yes', 'No'], project: 'TST', question, recommended: 1 });

lane(
  'a decision whose write is in flight as its bundle is marked still reaches the inbox',
  async () => {
    await onFreshSchema(async (url) => {
      const handle = openPostgres(url);
      try {
        await upgradeSchema(handle.db);
        const store = createPostgresStore(handle.db);
        const engine = new LocalEngine(store);
        await createProject(store, { key: 'TST', name: 'Test' });
        const seen = await ask(engine, 'Seen?');
        await engine.inbox({});

        // The second writer has stamped its decision and not yet committed.
        const stamped = Promise.withResolvers<void>();
        const release = Promise.withResolvers<void>();
        const pending = ask(
          new LocalEngine({
            ...store,
            decisions: {
              ...store.decisions,
              create: (prepare) =>
                store.decisions.create(async (writer) => {
                  const decision = await prepare(writer);
                  stamped.resolve();
                  await release.promise;
                  return decision;
                }),
            },
          }),
          'Unseen?',
        );
        await stamped.promise;
        // The mark's time is later than the stamp, so only the write itself can reopen the bundle.
        await Bun.sleep(5);
        await engine.inboxRead({ decisions: [seen.id], id: seen.id });
        release.resolve();
        const unseen = await pending;

        expect((await engine.inbox({})).map((row) => row.decisions)).toEqual([
          [seen.id, unseen.id],
        ]);
      } finally {
        await handle.close();
      }
    });
  },
  30_000,
);

/** Open a guidance change through `engine`, as an agent session does. */
const openGuidance = (engine: LocalEngine, drafts: EngineInput<'guidanceOpen'>['drafts']) =>
  engine.guidanceOpen({ drafts, project: 'GDN', reason: 'r', session: 's', title: 't' });

lane(
  'two guidance writes racing for one rule leave one holder and one documented refusal',
  async () => {
    await onFreshSchema(async (url) => {
      const handles = [openPostgres(url), openPostgres(url)] as const;
      try {
        await upgradeSchema(handles[0].db);
        const [first, second] = handles.map((h) => new LocalEngine(createPostgresStore(h.db)));
        if (first === undefined || second === undefined) {
          throw new Error('missing fixture');
        }
        await first.create({ key: 'GDN', name: 'Guidance', type: 'project' });
        const text = { applies_to: 'All', title: 'One', why: 'It matters', wording: 'Do it.' };
        await openGuidance(first, [{ ...text, action: 'add', kind: 'principle' }]);
        await approveGuidanceChange({ store: createPostgresStore(handles[0].db) }, 'GDN-c1');
        // Both changes are open already, so the two drafts share no row but the rule's.
        const other = { ...text, action: 'add', kind: 'product' } as const;
        const changes = [
          await openGuidance(first, [other]),
          await openGuidance(first, [other]),
        ] as const;
        for (let round = 0; round < 10; round += 1) {
          const draft = { action: 'reword', base_version: 1, rule: 'GDN-g1' } as const;
          const settled = await Promise.allSettled([
            first.guidanceDraft({ draft, id: changes[0].id, session: 's' }),
            second.guidanceDraft({ draft, id: changes[1].id, session: 's' }),
          ]);
          const won = settled.flatMap((r) => (r.status === 'fulfilled' ? [r.value.id] : []));
          const lost = settled.flatMap((r): unknown[] =>
            r.status === 'rejected' ? [r.reason] : [],
          );
          expect(won).toHaveLength(1);
          expect(lost).toMatchObject([
            { code: 'conflict', message: `GDN-g1 is held by ${won[0] ?? ''}, opened just now` },
          ]);
          await first.guidanceRemove({ id: won[0] ?? '', rule: 'GDN-g1', session: 's' });
        }
        // Each side of one pair links it at once: the pair is one row, and neither write fails.
        await Promise.all([
          first.guidanceEditRule({ id: 'GDN-g1', relate: ['GDN-g2'] }),
          second.guidanceEditRule({ id: 'GDN-g2', relate: ['GDN-g1'] }),
        ]);
        expect((await first.getGuidanceRule({ id: 'GDN-g1' })).related).toEqual(['GDN-g2']);
      } finally {
        await Promise.all(handles.map((handle) => handle.close()));
      }
    });
  },
);

lane(
  'approvals racing on a real server each take a number, and a reader sees one whole or not at all',
  async () => {
    await onFreshSchema(async (url) => {
      const handles = [openPostgres(url), openPostgres(url)] as const;
      try {
        await upgradeSchema(handles[0].db);
        const store = createPostgresStore(handles[0].db);
        const first = new LocalEngine(store);
        const second = new LocalEngine(createPostgresStore(handles[1].db));
        await first.create({ key: 'GDN', name: 'Guidance', type: 'project' });
        const ready = async (...titles: string[]) => {
          const { id } = await openGuidance(
            first,
            titles.map((title) => addingRule(title)),
          );
          await checkGuidanceChange({ store }, id);
          return { id, revision: 1, settled_checks: 1 };
        };

        let last = 0;
        for (let round = 0; round < 10; round += 1) {
          const [one, two] = [await ready('One'), await ready('Two')];
          const settled = await Promise.allSettled([
            first.guidanceApprove(one),
            second.guidanceApprove(two),
            second.guidanceApprove(one),
          ]);
          const numbers = settled.flatMap((result) =>
            result.status === 'fulfilled' ? [result.value.guidance_number] : [],
          );
          expect(new Set(numbers)).toEqual(new Set([last + 1, last + 2]));
          expect(settled.find((result) => result.status === 'rejected')?.reason).toMatchObject({
            code: 'conflict',
            message: `${one.id} is approved`,
          });
          last += 2;
        }

        // A reader between the last write of an approval and its commit.
        const whole = async () => {
          const { exported_at: _at, ...document } = await createPostgresStore(
            handles[1].db,
          ).export();
          return document;
        };
        const change = await ready('Three', 'Four');
        const before = await whole();
        const { promise: written, resolve: wrote } = Promise.withResolvers<void>();
        const { promise: released, resolve: release } = Promise.withResolvers<void>();
        const held: StoreDialect = {
          ...postgresDialect,
          write: (db, fn) =>
            postgresDialect.write(db, async (tx) => {
              const value = await fn(tx);
              wrote();
              await released;
              return value;
            }),
        };
        const approved = new LocalEngine(createSqlStore(handles[0].db, held)).guidanceApprove(
          change,
        );
        await written;
        expect(await whole()).toEqual(before);
        release();
        await approved;
        const after = await second.getGuidanceChange({ id: change.id });
        expect(after).toMatchObject({ guidance_number: last + 1, state: 'approved' });
        expect((await second.guidanceRules({ project: 'GDN' })).rules).toHaveLength(2 * 10 + 2);
      } finally {
        await Promise.all(handles.map((handle) => handle.close()));
      }
    });
  },
  // Ten rounds of races on a real server, each replayed on a serialization failure.
  30_000,
);

lane('overlapping retries of a staged freeze share one Artifact on PostgreSQL', async () => {
  await onFreshSchema(async (url) => {
    const handle = openPostgres(url);
    try {
      await upgradeSchema(handle.db);
      await checkFreezeRetries(createPostgresStore(handle.db));
    } finally {
      await handle.close();
    }
  });
});

lane('a start overtaken by a task edit checks approval again on replay', async () => {
  await onFreshSchema(async (url) => {
    const handles = [openPostgres(url), openPostgres(url)] as const;
    try {
      await upgradeSchema(handles[0].db);
      const editor = new LocalEngine(createPostgresStore(handles[0].db).withCaller('device:phone'));
      const store = createPostgresStore(handles[1].db).withCaller('device:laptop');
      await editor.create({ key: 'APP', name: 'Approvals', type: 'project' });
      await enableWorkflowForTest(handles[0].db, 'APP');
      await editor.create({ parent: 'APP', title: 'Import', type: 'initiative' });
      const { id } = await editor.create({ parent: 'APP-1', title: 'Read CSV', type: 'task' });
      const { version } = await editor.agreement({ id });
      await editor.recordAgreement({
        action: 'approve',
        authorize: [id],
        members: [{ id, version }],
        method: 'squash',
        reply: 'Start now',
        target: 'main',
        terms: 'Check input',
      });
      const before = await editor.getNode({ facets: ['history'], id });
      // Change the text between the permission check and the lifecycle write.
      let raced = false;
      const agent = new LocalEngine({
        ...store,
        transact: (apply) =>
          store.transact((w) =>
            apply({
              ...w,
              async updateNode(key, patch) {
                if (!raced) {
                  raced = true;
                  await editor.update({ id, title: 'Read JSON' });
                }
                return w.updateNode(key, patch);
              },
            }),
          ),
      });
      expect(await errorOf(agent.start({ id }))).toMatchObject({
        code: 'conflict',
        message: expect.stringContaining('outdated approval'),
      });
      const after = await editor.getNode({ facets: ['history'], id });
      expect(after.title).toBe('Read JSON');
      expect(after.lifecycle).toBe('todo');
      expect(after.history).toEqual(before.history);
    } finally {
      await Promise.all(handles.map((handle) => handle.close()));
    }
  });
});

lane('a workflow save overtaken at insert reports the winning edit on replay', async () => {
  await onFreshSchema(async (url) => {
    const handles = [openPostgres(url), openPostgres(url)] as const;
    try {
      await upgradeSchema(handles[0].db);
      const phone = new LocalEngine(createPostgresStore(handles[0].db).withCaller('console'));
      const store = createPostgresStore(handles[1].db).withCaller('console');
      const project = 'WRK';
      await phone.create({ key: project, name: 'Workflow', type: 'project' });
      const { settings } = await phone.workflow({ project });
      settings.fields.judge_model = 'selected-model';
      // Both editors saw revision zero. Commit the phone's edit while
      // the other transaction still sees the original settings.
      let raced = false;
      let beforeSwitch = true;
      const desktop = new LocalEngine({
        ...store,
        workflow: {
          ...store.workflow,
          write: (key, apply) =>
            store.workflow.write(key, (writer) =>
              apply({
                ...writer,
                async activate(enabled, generation) {
                  if (beforeSwitch) {
                    beforeSwitch = false;
                    await saveWorkflowAsRead(phone, project, workflowDraft());
                  }
                  return writer.activate(enabled, generation);
                },
                async insert(row) {
                  if (!raced) {
                    raced = true;
                    await saveWorkflowAsRead(phone, project, settings);
                  }
                  return writer.insert(row);
                },
              }),
            ),
        },
      });
      expect(await errorOf(saveWorkflowAsRead(desktop, project, workflowDraft()))).toMatchObject({
        code: 'conflict',
        message: expect.stringContaining('judge_model changed'),
      });
      const saved = await desktop.workflow({ history: true, project });
      expect(saved.history?.map((entry) => entry.revision)).toEqual([1]);
      expect(saved.settings).toEqual(settings);
      // The switch still names revision 1 when the phone saves revision 2.
      expect(
        (
          await errorOf(
            desktop.console.setWorkflowEnabled({
              enabled: true,
              generation: saved.generation,
              project,
              revision: saved.revision,
              version: saved.version,
            }),
          )
        ).code,
      ).toBe('conflict');
      expect(await phone.workflow({ project })).toMatchObject({
        enabled: false,
        generation: 0,
        revision: 2,
      });
    } finally {
      await Promise.all(handles.map((handle) => handle.close()));
    }
  });
});

lane('an agreement overtaken at insert rechecks every member on replay', async () => {
  await onFreshSchema(async (url) => {
    const handles = [openPostgres(url), openPostgres(url)] as const;
    try {
      await upgradeSchema(handles[0].db);
      const first = new LocalEngine(createPostgresStore(handles[0].db).withCaller('device:phone'));
      const other = createPostgresStore(handles[1].db).withCaller('device:laptop');
      await first.create({ key: 'AGR', name: 'Agreements', type: 'project' });
      await first.create({ parent: 'AGR', title: 'Plan', type: 'initiative' });
      const members = [];
      for (const title of ['One', 'Two']) {
        const { id } = await first.create({ parent: 'AGR-1', title, type: 'task' });
        const { version } = await first.agreement({ id });
        members.push({ id, version });
      }
      const answer: EngineInput<'recordAgreement'> = {
        action: 'approve',
        members,
        method: 'squash',
        reply: 'Yes',
        target: 'main',
        terms: 'Check both',
      };
      // The phone commits after the laptop has checked both versions but before its first insert.
      let raced = false;
      const second = new LocalEngine({
        ...other,
        transact: (apply) =>
          other.transact((writer) =>
            apply({
              ...writer,
              async insertAgreement(record) {
                if (!raced) {
                  raced = true;
                  await first.recordAgreement({ ...answer, members: answer.members.slice(1) });
                }
                return writer.insertAgreement(record);
              },
            }),
          ),
      });
      expect(await errorOf(second.recordAgreement(answer))).toMatchObject({
        code: 'conflict',
        message: expect.stringContaining('AGR-3'),
      });
      expect((await other.export()).agreements).toMatchObject([
        { caller: 'device:phone', members: [{ id: 'AGR-3' }], number: 1 },
      ]);
    } finally {
      await Promise.all(handles.map((handle) => handle.close()));
    }
  });
});

lane('of two progress entries for one number, the later is replayed and refused', async () => {
  await onFreshSchema(async (url) => {
    const handles = [openPostgres(url), openPostgres(url)] as const;
    try {
      await upgradeSchema(handles[0].db);
      const phone = createPostgresStore(handles[0].db).withCaller('device:phone');
      const laptop = createPostgresStore(handles[1].db).withCaller('device:laptop');
      const engine = new LocalEngine(phone);
      await engine.create({ key: 'PRG', name: 'Progress', type: 'project' });
      await engine.create({ parent: 'PRG', title: 'Plan', type: 'initiative' });
      const { id } = await engine.create({ parent: 'PRG-1', title: 'A', type: 'task' });
      const entry = (request_id: string) => ({
        at: '2026-12-29T09:00:00.000Z',
        attempt: null,
        id,
        instructions: null,
        model: null,
        next: 'Continue',
        number: 1,
        project: 'PRG',
        provider: null,
        reason: null,
        request_digest: request_id,
        request_id,
        result: null,
        role: null,
        settings_revision: 0,
        skill: null,
        state: 'started' as const,
        step: 'implement' as const,
        work_revision: 'c249c2ca6',
      });
      // The phone commits after the laptop has read the progress and before the laptop writes.
      const saw: number[] = [];
      const late = await errorOf(
        laptop.transact(async (w) => {
          saw.push((await w.progressHistory(id)).length);
          if (saw.length === 1) {
            await phone.transact((other) => other.insertProgress(entry('phone')));
          }
          return w.insertProgress(entry('laptop'));
        }),
      );
      expect(late).toMatchObject({
        code: 'conflict',
        message: expect.stringContaining('the next is 2, not 1'),
      });
      expect(saw).toEqual([0, 1]);
      expect((await laptop.export()).workflow_progress).toMatchObject([
        { caller: 'device:phone', number: 1, request_id: 'phone' },
      ]);
    } finally {
      await Promise.all(handles.map((handle) => handle.close()));
    }
  });
});

lane(
  'a conflicting merge edit on another connection rolls back the T3 reservation and go-ahead',
  async () => {
    await onFreshSchema(async (url) => {
      const handles = [openPostgres(url), openPostgres(url)] as const;
      try {
        await upgradeSchema(handles[0].db);
        const editor = new LocalEngine(createPostgresStore(handles[0].db).withCaller('console'));
        const attempt = createPostgresStore(handles[1].db).withCaller('console');
        await editor.create({ key: 'TST', name: 'Pickup', type: 'project' });
        await enableWorkflowForTest(handles[0].db, 'TST');
        await editor.create({ parent: 'TST', title: 'Files', type: 'initiative' });
        const { id } = await editor.create({ parent: 'TST-1', title: 'Read CSV', type: 'task' });
        const initial = await editor.console.pickup({ id });
        if (!initial) {
          throw new Error('expected an enabled workflow');
        }
        const proposal = {
          action: 'approve',
          id,
          merge_by: 'operator',
          method: 'squash',
          target: 'main',
        } as const;
        const { version } = await editor.console.answerPickup({
          ...proposal,
          version: initial.version,
        });
        let raced = false;
        const launcher = new LocalEngine({
          ...attempt,
          transact: (apply) =>
            attempt.transact((w) =>
              apply({
                ...w,
                async insertAgreement(record) {
                  // The reservation is written but not committed. A new answer wins the project lock.
                  if (!raced) {
                    raced = true;
                    await editor.console.answerPickup({ ...proposal, method: 'rebase', version });
                  }
                  return w.insertAgreement(record);
                },
              }),
            ),
        });
        const receipt = { label: 'Station', requestKey: 'launch' };
        const request = { environmentId: 'system', id, receipt, threadId: 'first', version };
        expect((await errorOf(launcher.console.reservePickup(request))).code).toBe('conflict');
        const current = await editor.console.pickup({ id });
        expect(await editor.console.pickupReservation({ id, requestKey: 'launch' })).toBeNull();
        expect(current?.agreement.agreement?.method).toBe('rebase');
        expect(current?.agreement.status.authorized).toBe(false);
        expect(await editor.getNode({ id })).toMatchObject({ lifecycle: 'todo', session: null });
        if (!current) {
          throw new Error('workflow vanished');
        }
        await editor.console.reservePickup({ ...request, version: current.version });
        const reserved = await editor.console.pickup({ id });
        expect(
          (await editor.console.pickupReservation({ id, requestKey: 'launch' }))?.threadId,
        ).toBe('first');
        expect(reserved?.agreement.status.authorized).toBe(true);
      } finally {
        await Promise.all(handles.map((handle) => handle.close()));
      }
    });
  },
);
