import { afterEach, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';

import { createAccessGrantStore } from './access-grants';
import type { NewAccessGrant } from './access-grants';
import { createProject } from './create';
import { LocalEngine } from './engine';
import { archiveProject } from './mutations';
import type { Store } from './store';
import { sqliteDialect } from './store-sqlite/dialect';
import { createSqliteTestStore } from './store-sqlite/testing';
import { errorOf } from './testing/conformance';
import { approveGuidanceChange, checkTaskAsRead, cleanCase } from './testing/guidance';
import { addingRule } from './testing/guidance-board';
import { enableWorkflowForTest } from './testing/workflow-activation';
import { documentSource } from './transfer-source';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const DAY = 24 * 60 * 60 * 1000;

const closes: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closes.splice(0)) {
    await close();
  }
});

async function fixture() {
  const { close, db, store } = await createSqliteTestStore();
  closes.push(close);
  await createProject(store, { key: 'ENG', name: 'Engine' });
  await createProject(store, { key: 'OPS', name: 'Operations' });
  let time = new Date('2026-12-01T12:00:00.000Z');
  const grants = createAccessGrantStore({
    clock: () => time.toISOString(),
    db,
    dialect: sqliteDialect,
  });
  return {
    advance: (ms: number) => {
      time = new Date(time.getTime() + ms);
    },
    db,
    grants,
    store,
  };
}

const reviewer: Extract<NewAccessGrant, { projects: string[] }> = {
  access: 'read',
  name: 'reviewer',
  projects: ['ENG'],
};

/** Check a change through the grant `checker`, and answer its finding through `answerer`. */
async function checkedByGrants(store: Store, id: string): Promise<void> {
  const checker = new LocalEngine(store.withCaller('grant:checker'));
  await checker.guidanceStartCheck({ id, session: 'reader' });
  const finished = { cases: [cleanCase], check: 1, findings: ['Vague'], id, session: 'reader' };
  await checker.guidanceFinishCheck(finished);
  await new LocalEngine(store.withCaller('grant:answerer')).guidanceAnswer({
    answer: 'left_open',
    check: 1,
    finding: 1,
    id,
    reason: 'So be it',
    session: 's',
  });
}

describe('access grants', () => {
  test('a created grant shows its token once and stores only a hash of it', async () => {
    const { db, grants } = await fixture();
    const { grant, token } = await grants.create({
      access: 'write',
      expiresAt: '2026-12-31T00:00:00.000Z',
      name: 'builder',
      projects: ['OPS', 'ENG', 'OPS'],
    });
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(grant).toEqual({
      access: 'write',
      created_at: '2026-12-01T12:00:00.000Z',
      expires_at: '2026-12-31T00:00:00.000Z',
      last_used_at: null,
      name: 'builder',
      projects: ['ENG', 'OPS'],
      revoked_at: null,
    });
    expect(await grants.list()).toEqual([grant]);
    const row = await db.selectFrom('access_grant').selectAll().executeTakeFirstOrThrow();
    expect(row.token_hash).toBe(sha256(token));
    expect(JSON.stringify(row)).not.toContain(token);
  });

  test('a live token verifies as its grant, and an unknown one as nothing', async () => {
    const { grants } = await fixture();
    const { token } = await grants.create(reviewer);
    expect(await grants.verify(token)).toEqual(reviewer);
    expect(await grants.verify('unknown')).toBeNull();
    expect(await grants.verify('')).toBeNull();
  });

  test('a manage grant covers every project, and one with a project list is refused', async () => {
    const { grants } = await fixture();
    const fleet = { access: 'manage', name: 'fleet' } as const;
    // A caller that reads its input from JSON can send what the type forbids.
    for (const projects of [['ENG'], []]) {
      const listed = { ...fleet, projects } as unknown as NewAccessGrant;
      expect(await errorOf(grants.create(listed))).toMatchObject({
        code: 'validation',
        message: 'a manage grant covers every project, so it takes no project list',
      });
    }
    expect(await grants.list({ all: true })).toEqual([]);
    const { grant, token } = await grants.create(fleet);
    expect(grant).toMatchObject({ ...fleet, projects: { every: true } });
    expect(await grants.verify(token)).toEqual({ ...fleet, projects: { every: true } });
  });

  test('a revoked grant stops verifying, stays listed under all, and its name is never free again', async () => {
    const { advance, grants } = await fixture();
    const { token } = await grants.create(reviewer);
    // Used moments ago, so the next check would write nothing and must read the revocation.
    await grants.verify(token);
    advance(1000);
    expect(await grants.revoke('  reviewer ')).toMatchObject({
      name: 'reviewer',
      revoked_at: '2026-12-01T12:00:01.000Z',
    });
    expect(await grants.verify(token)).toBeNull();
    expect(await grants.list()).toEqual([]);
    expect(await grants.list({ all: true })).toMatchObject([{ name: 'reviewer' }]);
    expect(await grants.revoke('reviewer')).toBeNull();
    expect(await grants.revoke('missing')).toBeNull();
    expect(await errorOf(grants.create({ ...reviewer, projects: ['OPS'] }))).toMatchObject({
      code: 'conflict',
      message: 'the name reviewer is already taken',
    });
  });

  test('a board moved to another host keeps a grant name taken, though the grant did not move', async () => {
    const from = await fixture();
    await from.grants.create({ ...reviewer, access: 'write', name: 'mover' });
    await createProject(from.store, { key: 'OLD', name: 'Shelved' });
    await archiveProject(from.store.withCaller('grant:mover'), 'OLD');
    await new LocalEngine(from.store.withCaller('grant:guide')).guidanceOpen({
      drafts: [addingRule('one')],
      project: 'ENG',
      reason: 'r',
      session: 's',
      title: 't',
    });
    await checkedByGrants(from.store, 'ENG-c1');
    const operator = new LocalEngine(from.store.withCaller('console'));
    const parent = await operator.create({ parent: 'ENG', title: 'Imports', type: 'initiative' });
    const { id } = await operator.create({ parent: parent.id, title: 'Read CSV', type: 'task' });
    await enableWorkflowForTest(from.db, 'ENG');
    const { version } = await operator.progress({ id });
    await new LocalEngine(from.store.withCaller('grant:builder')).recordProgress({
      attempt: 'one',
      id,
      next: 'Run tests',
      request_id: 'build',
      state: 'started',
      step: 'implement',
      version,
      work_revision: 'sha-a',
    });
    const to = await createSqliteTestStore();
    closes.push(to.close);
    await to.store.import(documentSource(await from.store.export()), {
      dryRun: false,
      mode: 'fresh',
    });
    const grants = createAccessGrantStore({ db: to.db, dialect: sqliteDialect });
    expect(await grants.list({ all: true })).toEqual([]);
    for (const name of ['mover', 'guide', 'checker', 'answerer', 'builder']) {
      expect(await errorOf(grants.create({ ...reviewer, name }))).toMatchObject({
        code: 'conflict',
        message: `the name ${name} is already taken`,
      });
    }
    expect((await grants.create({ ...reviewer, name: 'mover2' })).grant.name).toBe('mover2');
  });

  test('a fresh import is refused when its history names a grant the target holds, revoked or not', async () => {
    const from = await fixture();
    // One grant for each kind of history row, for a check, and for an answer.
    const names = [
      'answerer',
      'checker',
      'ci:deploy',
      'decider',
      'guide',
      'judge',
      'seeder',
      'tasker',
    ];
    for (const name of names) {
      await from.grants.create({ ...reviewer, access: 'write', name });
    }
    const as = (name: string) => new LocalEngine(from.store.withCaller(`grant:${name}`));
    await as('judge').create({ parent: 'ENG', title: 'Plan', type: 'initiative' });
    await as('judge').create({ parent: 'ENG-1', title: 'Phase', type: 'phase' });
    await as('judge').create({ parent: 'ENG-2', title: 'Task', type: 'task' });
    const seed = await as('seeder').seedCreate({ kind: 'idea', project: 'ENG', title: 'Seed' });
    await as('seeder').park({ id: seed.id });
    await as('ci:deploy').deliveryCreate({ phase: 'ENG-2', tasks: ['ENG-3'], title: 'Attempt' });
    await as('decider').decide({
      class: 'other',
      options: ['A', 'B'],
      project: 'ENG',
      question: 'Which?',
      recommended: 1,
      tasks: ['ENG-3'],
    });
    await as('guide').guidanceOpen({
      drafts: [addingRule('one')],
      project: 'ENG',
      reason: 'r',
      session: 's',
      title: 't',
    });
    await checkedByGrants(from.store, 'ENG-c1');
    await approveGuidanceChange(from, 'ENG-c1');
    await checkTaskAsRead(as('tasker'), 'ENG-3');
    await as('judge').start({ id: 'ENG-3' });
    const document = await from.store.export();

    const to = await createSqliteTestStore();
    closes.push(to.close);
    await createProject(to.store, { key: 'BBB', name: 'Busy' });
    const grants = createAccessGrantStore({ db: to.db, dialect: sqliteDialect });
    for (const name of [...names, 'bystander']) {
      await grants.create({ ...reviewer, name, projects: ['BBB'] });
    }
    await grants.revoke('judge');
    for (const dryRun of [true, false]) {
      expect(
        await errorOf(to.store.import(documentSource(document), { dryRun, mode: 'fresh' })),
      ).toMatchObject({
        code: 'validation',
        message:
          'the document has history written by a grant whose name this host already holds: answerer, checker, ci:deploy, decider, guide, judge, seeder, tasker',
      });
    }
    expect((await to.store.export()).projects.map(({ key }) => key)).toEqual(['BBB']);

    const clear = await createSqliteTestStore();
    closes.push(clear.close);
    expect(
      await clear.store.import(documentSource(document), { dryRun: false, mode: 'fresh' }),
    ).toMatchObject({ applied: true, skipped: 0 });
    // The source's own grants wrote this history, so a resume there is no clash.
    expect(
      await from.store.import(documentSource(document), { dryRun: false, mode: 'resume' }),
    ).toMatchObject({ applied: true, created: 0 });
  });

  test('a grant stops verifying at the instant it expires', async () => {
    const { advance, grants } = await fixture();
    const { token } = await grants.create({ ...reviewer, expiresAt: '2026-12-02T12:00:00.000Z' });
    advance(DAY - 1);
    expect(await grants.verify(token)).not.toBeNull();
    advance(1);
    expect(await grants.verify(token)).toBeNull();
  });

  test('last use is recorded at first use, then only after more than five minutes', async () => {
    const { advance, grants } = await fixture();
    const { token } = await grants.create(reviewer);
    const lastUse = async () => (await grants.list())[0]?.last_used_at;
    await grants.verify(token);
    expect(await lastUse()).toBe('2026-12-01T12:00:00.000Z');
    advance(5 * 60 * 1000);
    await grants.verify(token);
    expect(await lastUse()).toBe('2026-12-01T12:00:00.000Z');
    advance(1);
    await grants.verify(token);
    expect(await lastUse()).toBe('2026-12-01T12:05:00.001Z');
  });

  test('a grant revoked between the read and the usage write is refused', async () => {
    const { db, grants } = await fixture();
    const { token } = await grants.create(reviewer);
    const raced = createAccessGrantStore({
      db,
      dialect: {
        ...sqliteDialect,
        write: async (database, action) => {
          await grants.revoke('reviewer');
          return sqliteDialect.write(database, action);
        },
      },
    });
    expect(await raced.verify(token)).toBeNull();
    expect((await grants.list({ all: true }))[0]?.last_used_at).toBeNull();
  });

  test('a grant needs a printable name, a known project, and a future expiry', async () => {
    const { grants, store } = await fixture();
    await createProject(store, { key: 'OLD', name: 'Shelved' });
    await archiveProject(store, 'OLD');
    const refused = async (change: Partial<typeof reviewer>) => {
      const { code, message } = await errorOf(grants.create({ ...reviewer, ...change }));
      return `${code}: ${message}`;
    };
    expect(await refused({ name: 'zero\u200Bwidth' })).toBe(
      'validation: the grant name must be 1 to 128 characters without control or invisible characters',
    );
    expect(await refused({ projects: [] })).toBe('validation: a grant needs at least one project');
    expect(await refused({ projects: ['ENG', 'ZZZ'] })).toBe("not_found: ZZZ doesn't exist");
    expect(await refused({ projects: ['OLD'] })).toBe(
      'conflict: project OLD is archived — no changes are allowed',
    );
    expect(await refused({ expiresAt: '2026-12-01T12:00:00.000Z' })).toBe(
      'validation: the expiry must be in the future',
    );
    expect(await grants.list({ all: true })).toEqual([]);
  });

  test('a name is stored as devices store theirs: composed, trimmed, single-spaced', async () => {
    const { grants } = await fixture();
    const { grant } = await grants.create({ ...reviewer, name: ' cafe\u0301 \u00A0 judge ' });
    expect(grant.name).toBe('caf\u00E9 judge');
    expect((await errorOf(grants.create({ ...reviewer, name: 'café judge' }))).code).toBe(
      'conflict',
    );
  });
});
