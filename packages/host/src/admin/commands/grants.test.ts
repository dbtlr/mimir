import { afterEach, beforeEach, expect, test } from 'bun:test';

import { createProject } from '@mimir/core';

import { adminFixture } from '../testing';
import type { AdminFixture } from '../testing';

let fixture: AdminFixture;
beforeEach(async () => {
  fixture = await adminFixture();
  await createProject(fixture.host.store, { key: 'ENG', name: 'Engine' });
  await createProject(fixture.host.store, { key: 'OPS', name: 'Operations' });
});
afterEach(async () => fixture.close());

const DAY_MS = 24 * 60 * 60 * 1000;

test('grant creates a grant and prints its token, which works at once', async () => {
  const run = await fixture.run(
    ['grant', 'builder', '--project', 'ENG', '--project', 'OPS', '--access', 'write'],
    { tty: true },
  );
  expect(run.exitCode).toBe(0);
  expect(run.stdout).toContain('granted builder write access to ENG, OPS');
  expect(run.stdout).toContain('the host cannot show it again');
  const token = /^token: (\S+)$/m.exec(run.stdout)?.[1] ?? '';
  expect(await fixture.host.accessGrants.verify(token)).toEqual({
    access: 'write',
    name: 'builder',
    projects: ['ENG', 'OPS'],
  });
});

test('grant prints json when piped, and --days sets the expiry', async () => {
  const now = new Date();
  const run = await fixture.run(
    ['grant', 'judge', '--project', 'ENG', '--access', 'read', '--days', '30'],
    { now },
  );
  expect(JSON.parse(run.stdout)).toEqual({
    access: 'read',
    created_at: expect.any(String),
    expires_at: new Date(now.getTime() + 30 * DAY_MS).toISOString(),
    last_used_at: null,
    name: 'judge',
    projects: ['ENG'],
    revoked_at: null,
    token: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
  });
});

test('grant gives an agent every project at the manage level, and takes no --project with it', async () => {
  const named = await fixture.run(['grant', 'fleet', '--project', 'ENG', '--access', 'manage']);
  expect(named.exitCode).toBe(2);
  expect(named.stderr).toContain('a manage grant covers every project, so it takes no --project');
  expect(await fixture.host.accessGrants.list({ all: true })).toEqual([]);

  const run = await fixture.run(['grant', 'fleet', '--access', 'manage'], { tty: true });
  expect(run.stdout).toContain('granted fleet manage access to every project');
  const token = /^token: (\S+)$/m.exec(run.stdout)?.[1] ?? '';
  expect(await fixture.host.accessGrants.verify(token)).toMatchObject({ access: 'manage' });

  const listed = await fixture.run(['grants'], { tty: true });
  expect(listed.stdout).toMatch(/^fleet\s+manage\s+every project\s+<1m ago\s/m);
  const [piped] = JSON.parse((await fixture.run(['grants'])).stdout);
  expect(piped).toMatchObject({ access: 'manage', projects: { every: true } });
});

test('grant refuses an unknown project, a taken name, and a bad option, and stores nothing', async () => {
  const grant = (...rest: string[]) => fixture.run(['grant', 'judge', ...rest]);
  const unknown = await grant('--project', 'ZZZ', '--access', 'read');
  expect(unknown.exitCode).toBe(1);
  expect(unknown.stderr).toContain("ZZZ doesn't exist");
  for (const bad of [
    ['--access', 'read'],
    ['--project', 'ENG'],
    ['--project', 'ENG', '--access', 'admin'],
    ['--project', 'ENG', '--access', 'read', '--days', '0'],
    ['--project', 'ENG', '--access', 'read', '--days', '1.5'],
    ['--project', 'ENG', '--access', 'read', '--days', '99999999999'],
  ]) {
    expect((await grant(...bad)).exitCode).toBe(2);
  }
  expect(await fixture.host.accessGrants.list({ all: true })).toEqual([]);

  expect((await grant('--project', 'ENG', '--access', 'read')).exitCode).toBe(0);
  const taken = await grant('--project', 'ENG', '--access', 'read');
  expect(taken.exitCode).toBe(1);
  expect(taken.stderr).toContain('the name judge is already taken');
});

test('grants lists each grant with its access, and --all adds the revoked ones', async () => {
  const now = new Date();
  const { accessGrants } = fixture.host;
  const { token } = await accessGrants.create({
    access: 'write',
    name: 'builder',
    projects: ['ENG', 'OPS'],
  });
  await accessGrants.verify(token);
  await accessGrants.create({
    access: 'read',
    expiresAt: new Date(now.getTime() + DAY_MS).toISOString(),
    name: 'judge',
    projects: ['ENG'],
  });
  await accessGrants.create({ access: 'read', name: 'old', projects: ['ENG'] });
  await accessGrants.revoke('old');

  const day = String.raw`\d{4}-\d\d-\d\d`;
  const lines = (await fixture.run(['grants'], { tty: true })).stdout.trimEnd().split('\n');
  expect(lines[0]).toMatch(/^NAME\s+ACCESS\s+PROJECTS\s+LAST USED\s+CREATED\s+EXPIRES$/);
  expect(lines).toHaveLength(3);
  expect(lines[1]).toMatch(
    new RegExp(String.raw`^builder\s+write\s+ENG, OPS\s+<1m ago\s+${day}\s+never$`),
  );
  expect(lines[2]).toMatch(new RegExp(String.raw`^judge\s+read\s+ENG\s+never\s+${day}\s+${day}$`));

  // An expired grant stays listed until it is revoked, marked as expired.
  const later = await fixture.run(['grants'], {
    now: new Date(now.getTime() + 2 * DAY_MS),
    tty: true,
  });
  expect(later.stdout).toMatch(new RegExp(String.raw`^judge\s.*\sexpired ${day}$`, 'm'));

  const all = await fixture.run(['grants', '--all'], { tty: true });
  expect(all.stdout).toMatch(/EXPIRES\s+REVOKED$/m);
  expect(all.stdout).toMatch(new RegExp(String.raw`^old\s+read\s.*\s${day}$`, 'm'));

  const piped = JSON.parse((await fixture.run(['grants'])).stdout);
  expect(piped).toEqual(await accessGrants.list());
});

test('grants says so when there are none', async () => {
  expect((await fixture.run(['grants'], { tty: true })).stdout).toBe('No access grants\n');
});

test('revoke stops a grant, and says so when there is none to stop', async () => {
  const { token } = await fixture.host.accessGrants.create({
    access: 'read',
    name: 'judge',
    projects: ['ENG'],
  });
  const run = await fixture.run(['revoke', 'judge'], { tty: true });
  expect(run.stdout).toContain('revoked judge');
  expect(await fixture.host.accessGrants.verify(token)).toBeNull();
  const again = await fixture.run(['revoke', 'judge']);
  expect(again.exitCode).toBe(1);
  expect(again.stderr).toContain('no active grant named judge');
});
