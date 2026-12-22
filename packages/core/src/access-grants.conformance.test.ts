import { beforeAll, describe, expect, test } from 'bun:test';

import { createAccessGrantStore } from './access-grants';
import { createProject } from './create';
import { postgresDialect } from './store-postgres/index';
import { bootPglite, createPgliteTestStore } from './store-postgres/testing';
import { sqliteDialect } from './store-sqlite/dialect';
import { createSqliteTestStore } from './store-sqlite/testing';
import { errorOf } from './testing/conformance';

// Each backend stores a grant's projects in its own list column and holds the
// one-name rule as its own primary key, so this round trip runs on both.

beforeAll(bootPglite);

describe.each([
  { dialect: postgresDialect, name: 'postgres', open: createPgliteTestStore },
  { dialect: sqliteDialect, name: 'sqlite', open: createSqliteTestStore },
])('access grants ($name)', ({ dialect, open }) => {
  test('a grant keeps its projects, refuses a second of its name, and stops at its revocation', async () => {
    const { close, db, store } = await open();
    try {
      await createProject(store, { key: 'ENG', name: 'Engine' });
      await createProject(store, { key: 'OPS', name: 'Operations' });
      const grants = createAccessGrantStore({ db, dialect });
      const input = { access: 'read', name: 'reviewer', projects: ['ENG', 'OPS'] } as const;
      const { grant, token } = await grants.create({ ...input, projects: [...input.projects] });
      expect(await grants.list()).toEqual([grant]);
      expect(await grants.verify(token)).toEqual({ ...input, projects: ['ENG', 'OPS'] });
      const taken = await errorOf(grants.create({ ...input, projects: ['OPS'] }));
      expect(taken.code).toBe('conflict');
      expect((await grants.revoke('reviewer'))?.projects).toEqual(['ENG', 'OPS']);
      expect(await grants.verify(token)).toBeNull();
    } finally {
      await close();
    }
  });
});
