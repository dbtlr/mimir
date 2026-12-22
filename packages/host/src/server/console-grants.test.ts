import { afterEach, beforeEach, expect, test } from 'bun:test';

import { createProject } from '@mimir/core';
import { createTestStore, errorOf } from '@mimir/core/testing';
import type { TestStore } from '@mimir/core/testing';

import { createGrantHandlers, parseGrantNameInput, parseNewGrantInput } from './console-grants';

let fixture: TestStore;
let grants: ReturnType<typeof createGrantHandlers>;
beforeEach(async () => {
  fixture = await createTestStore();
  await createProject(fixture.store, { key: 'ENG', name: 'Engine' });
  grants = createGrantHandlers(fixture.accessGrants);
});
afterEach(async () => fixture.close());

test('the console creates a grant whose token works until it is revoked', async () => {
  const { grant, token } = await grants.createGrant({
    access: 'write',
    expiresAt: '2099-01-01T00:00:00.000Z',
    name: 'builder',
    projects: ['ENG'],
  });
  expect(grant).toEqual({
    access: 'write',
    expires_at: '2099-01-01T00:00:00.000Z',
    last_used_at: null,
    name: 'builder',
    projects: ['ENG'],
  });
  expect(await fixture.accessGrants.verify(token)).toMatchObject({ name: 'builder' });

  await grants.revokeGrant('builder');
  expect(await fixture.accessGrants.verify(token)).toBeNull();
  expect(await grants.accessGrants()).toEqual([]);
});

test('a manage grant takes no projects and reads as every project', async () => {
  await grants.createGrant(parseNewGrantInput({ access: 'manage', name: 'fleet' }));
  expect(await grants.accessGrants()).toEqual([
    {
      access: 'manage',
      expires_at: null,
      last_used_at: null,
      name: 'fleet',
      projects: { every: true },
    },
  ]);
});

test('only the create answer holds the token: no list, and no revoke answer', async () => {
  const { token } = await grants.createGrant({ access: 'read', name: 'judge', projects: ['ENG'] });
  const later = [await grants.accessGrants(), await grants.revokeGrant('judge')];
  expect(JSON.stringify(later)).not.toContain(token);
  expect(JSON.stringify(later)).not.toContain('hash');
});

test('revoking a grant that is not there is a not-found refusal', async () => {
  expect(await errorOf(grants.revokeGrant('ghost'))).toMatchObject({
    code: 'not_found',
    message: 'no active grant named ghost',
  });
});

test('inputs of the wrong shape are refused as validation', () => {
  expect(parseGrantNameInput({ name: 'judge' })).toEqual({ name: 'judge' });
  for (const bad of [null, { access: 'admin', name: 'a' }, { access: 'read', name: 'a' }]) {
    expect(() => parseNewGrantInput(bad)).toThrow(expect.objectContaining({ code: 'validation' }));
  }
  expect(() => parseGrantNameInput({})).toThrow(expect.objectContaining({ code: 'validation' }));
});
