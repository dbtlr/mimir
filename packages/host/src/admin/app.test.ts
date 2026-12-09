import { Database } from 'bun:sqlite';
import { afterEach, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';

import { assertAssembles } from '@loomcli/testing';
import { createProject, textSource } from '@mimir/core';

import { createAdminApp, shutdownTimeoutFor } from './app';
import { adminFixture } from './testing';
import type { AdminFixture } from './testing';

test('the host admin CLI assembles without opening its store', () => {
  assertAssembles(
    createAdminApp({
      agentRunner: () => {
        throw new Error('assembly must not build an agent runner');
      },
      open: () => {
        throw new Error('assembly must not open the store');
      },
      readStdin: () => textSource(''),
    }),
  );
});

test('only a brief run waits out its cancel on a signal; every other command keeps the prompt default', () => {
  expect(shutdownTimeoutFor(['brief', 'run', 'MMR'])).toBeGreaterThan(5 * 60_000);
  expect(shutdownTimeoutFor(['-f', 'json', 'brief', 'run', 'MMR'])).toBeGreaterThan(5 * 60_000);
  expect(shutdownTimeoutFor(['brief', '-f', 'json', 'run', 'MMR'])).toBeGreaterThan(5 * 60_000);
  expect(shutdownTimeoutFor(['brief', '--format=json', 'run', 'MMR'])).toBeGreaterThan(5 * 60_000);
  expect(shutdownTimeoutFor(['store', 'import', '-'])).toBeUndefined();
  expect(shutdownTimeoutFor(['doctor'])).toBeUndefined();
  expect(shutdownTimeoutFor(['brief', '--help'])).toBeUndefined();
});

const fixtures: AdminFixture[] = [];
afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((fixture) => fixture.close()));
});
async function fixtureOf(create = true): Promise<AdminFixture> {
  const fixture = await adminFixture({ create });
  fixtures.push(fixture);
  return fixture;
}

test('mimir-host refuses a missing store and creates nothing', async () => {
  const fixture = await fixtureOf(false);
  const run = await fixture.run(['tokens']);
  expect(run.exitCode).toBe(1);
  expect(run.stderr).toContain(`no store at ${fixture.file}`);
  expect(run.stderr).toContain('start the host once');
  expect(existsSync(fixture.file)).toBe(false);
});

test('mimir-host refuses a schema other than its own and leaves the file as it was', async () => {
  const fixture = await fixtureOf();
  await fixture.host.close();
  const database = new Database(fixture.file);
  database.run("insert into schema_version (version, applied_at) values (999, '2099-01-01')");
  database.close();
  const before = readFileSync(fixture.file);

  const run = await fixture.run(['pending']);
  expect(run.exitCode).toBe(1);
  expect(run.stderr).toContain('the SQLite store schema is version 999');
  expect(run.stderr).toContain('update the image');
  expect(readFileSync(fixture.file).equals(before)).toBe(true);
});

test('store export and import carry a board between hosts through standard streams', async () => {
  const source = await fixtureOf();
  const target = await fixtureOf();
  await createProject(source.host.store, { description: null, key: 'MMR', name: 'Mimir' });

  const exported = await source.run(['store', 'export', '-']);
  expect(exported.exitCode).toBe(0);
  const preview = await target.run(['store', 'import', '-'], { stdin: exported.stdout });
  expect(JSON.parse(preview.stdout)).toMatchObject({ applied: false, mode: 'fresh' });
  const applied = await target.run(['store', 'import', '-', '--apply'], {
    stdin: exported.stdout,
  });
  expect(JSON.parse(applied.stdout)).toMatchObject({ applied: true, mode: 'fresh' });
  expect((await target.host.store.loadProjects()).map((project) => project.key)).toEqual(['MMR']);

  const refused = await target.run(['store', 'import', '-'], { stdin: '{}' });
  expect(refused.exitCode).toBe(2);
  expect(refused.stderr).toContain('mimir-host store export <file>');
});
