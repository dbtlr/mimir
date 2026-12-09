import { expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Sandbox } from './workflow';

async function failure(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return 'unexpected success';
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

test('destroy rejects an unowned sandbox without calling Docker', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mimir-sandbox-test-'));
  try {
    const sandbox = new Sandbox(root);
    expect(await failure(sandbox.destroy('../production'))).toContain('Invalid sandbox ID');
    expect(await failure(sandbox.destroy('00000000-0000-4000-8000-000000000000'))).toContain(
      'does not exist',
    );
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test('destroy reads a sandbox created under an earlier Postgres pin', async () => {
  const repository = await mkdtemp(join(tmpdir(), 'mimir-sandbox-old-image-'));
  const id = '00000000-0000-4000-8000-000000000000';
  const elsewhere = join(repository, 'elsewhere');
  try {
    await mkdir(elsewhere);
    await writeFile(
      join(elsewhere, 'run.json'),
      JSON.stringify({
        dockerId: 'daemon',
        id,
        image:
          'postgres:18.6-alpine@sha256:d3e1620b530c944afa6e887d22eb899824da68e19c52024bf98f5220c88a65b2',
        version: 1,
      }),
    );
    await mkdir(join(repository, '.dev', 'sandboxes'), { recursive: true });
    await symlink(elsewhere, join(repository, '.dev', 'sandboxes', id));
    // Reached only once the record parses: the linked directory then refuses before Docker.
    expect(await failure(new Sandbox(repository).destroy(id))).toContain(
      'records do not match its directory',
    );
  } finally {
    await rm(repository, { force: true, recursive: true });
  }
});

test('host refuses an invalid port or an unowned sandbox before launching a server', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mimir-host-owner-'));
  try {
    const sandbox = new Sandbox(root);
    expect(await failure(sandbox.host('../production'))).toContain('Invalid sandbox ID');
    expect(await failure(sandbox.host('00000000-0000-4000-8000-000000000000'))).toContain(
      'does not exist',
    );
    expect(await failure(sandbox.host('00000000-0000-4000-8000-000000000000', '65536'))).toContain(
      '--port',
    );
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});
