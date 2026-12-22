/**
 * What an install that names no usable host answers, over its own files.
 * `entry.test.ts` proves the real entry is wired to this source.
 */
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createApp, workStateSource } from './app';
import { boundClone } from './testing/fixture';
import { runArgv } from './testing/run';

let dir: string;
let files: { configFile: string; credentialsFile: string; oldStoreFile: string };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mimir-unpaired-'));
  files = {
    configFile: join(dir, 'config.toml'),
    credentialsFile: join(dir, 'credentials.toml'),
    oldStoreFile: join(dir, 'store.sqlite'),
  };
});
afterEach(() => {
  rmSync(dir, { force: true, recursive: true });
});

const run = (...argv: string[]) =>
  runArgv(createApp({ git: boundClone('MMR'), work: workStateSource(files) }), argv);

/** What a board command, a store command, and doctor each say; only doctor exits 0. */
async function answers(): Promise<string[]> {
  const board = await run('projects');
  const store = await run('store', 'export', '-');
  const doctor = await run('doctor', '-f', 'json');
  expect([board.exitCode, store.exitCode, doctor.exitCode]).toEqual([1, 1, 0]);
  return [board.stderr, store.stderr, doctor.stdout];
}

test('an unpaired install says how to pair', async () => {
  for (const answer of await answers()) {
    expect(answer).toContain('not paired with a host');
    expect(answer).toContain('mimir pair <url>');
  }
  expect(existsSync(files.oldStoreFile)).toBe(false);
});

test('store on an unpaired install points to the command that has a store', async () => {
  expect((await run('store', 'export', '-')).stderr).toContain('mimir-host store');
});

test('an old local board is named with the version that exports it and the guide', async () => {
  writeFileSync(files.oldStoreFile, 'an old board');
  for (const answer of await answers()) {
    expect(answer).toContain(files.oldStoreFile);
    expect(answer).toContain('mimir self-update 0.34.0-next.32');
    expect(answer).toContain('docs/guides/move-to-a-host.md');
  }
  expect(readFileSync(files.oldStoreFile, 'utf8')).toBe('an old board');
});

test('a [store] section is named with its way out', async () => {
  writeFileSync(files.configFile, '[store]\nbackend = "postgres"\nurl = "postgres://db/x"\n');
  for (const answer of await answers()) {
    expect(answer).toContain(`${files.configFile} declares [store]`);
    expect(answer).toContain('docs/guides/move-to-a-host.md');
  }
});

test('a config that does not parse is named as the problem, not as a missing pairing', async () => {
  writeFileSync(files.configFile, '[host]\nurl = "http://127.0.0.1:9"\ndevice = laptop\n');
  writeFileSync(files.oldStoreFile, 'an old board');
  for (const answer of await answers()) {
    expect(answer).toContain(`${files.configFile} is not valid TOML`);
    expect(answer).not.toContain('not paired');
  }
});
