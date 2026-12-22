import { afterEach, beforeEach, expect, test } from 'bun:test';

import { resolveKindSettings } from '../../server/kind-settings';
import { adminFixture } from '../testing';
import type { AdminFixture } from '../testing';

let fixture: AdminFixture;
beforeEach(async () => {
  fixture = await adminFixture();
});
afterEach(async () => fixture.close());

/** What the serving host reads through its own handle on the store, and answers Settings › Notifications with. */
const hostReads = async (kind: string) =>
  (await resolveKindSettings(fixture.host.kindSettings)).find((row) => row.kind === kind);

test('kinds list prints every kind with its settings, marking the defaults', async () => {
  await fixture.host.kindSettings.set('brief', 'push', true);
  const run = await fixture.run(['kinds', 'list'], { tty: true });
  expect(run.exitCode).toBe(0);
  expect(run.stdout).toMatch(/blocked_holding +persistent +on \(default\) +on \(default\)/);
  expect(run.stdout).toMatch(/brief +read +off \(default\) +on\n/);
});

test('kinds set changes one setting the serving host reads, and reset returns the default', async () => {
  const set = await fixture.run(['kinds', 'set', 'blocked', 'push', 'on']);
  expect(set.exitCode).toBe(0);
  expect(await hostReads('blocked')).toMatchObject({ badgeIsDefault: true, push: true });

  const reset = await fixture.run(['kinds', 'reset', 'blocked']);
  expect(reset.exitCode).toBe(0);
  expect(await hostReads('blocked')).toMatchObject({ push: false, pushIsDefault: true });
});

test.each([
  { argv: ['set', 'nope', 'push', 'on'], valid: 'blocked_holding, blocked,' },
  { argv: ['set', 'blocked', 'sound', 'on'], valid: 'badge, push' },
  { argv: ['set', 'blocked', 'push', 'yes'], valid: 'on, off' },
  { argv: ['reset', 'nope'], valid: 'blocked_holding, blocked,' },
])('kinds $argv is refused with the valid values and writes nothing', async ({ argv, valid }) => {
  const run = await fixture.run(['kinds', ...argv]);
  expect(run.exitCode).toBe(2);
  expect(run.stderr).toContain(valid);
  expect(await fixture.host.kindSettings.list()).toEqual([]);
});
