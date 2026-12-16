/// <reference types="bun" />

import { expect, test } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { z } from 'zod';

import { docker, FIRST_RUN_AFTER_BUILD, hostCli, ready, resolveHostImage } from './docker';

const generator = fileURLToPath(
  new URL('../../cli/scripts/generate-large-board.ts', import.meta.url),
);

/**
 * Forty 80 KiB artifact bodies put this fixture well past the point where
 * the import spills to disk in the read-only container (MMR-s229).
 */
const SPILLING_ARTIFACT_KB = '80';

const report = z.object({
  applied: z.boolean(),
  created: z.number(),
  mode: z.enum(['fresh', 'resume']),
  skipped: z.number(),
});

const artifacts = z.array(z.object({ content: z.string(), key: z.string(), seq: z.number() }));

/** The board's artifact bodies by identity, from a transfer document's text. */
function bodiesOf(document: string): Map<string, string> {
  const parsed = artifacts.parse(
    z.object({ artifacts: z.unknown() }).parse(JSON.parse(document)).artifacts,
  );
  return new Map(parsed.map((artifact) => [`${artifact.key}-a${artifact.seq}`, artifact.content]));
}

/** Run `store import -` in `container` with `document` on stdin, and parse its report. */
async function storeImport(container: string, document: string, flags: string[] = []) {
  return report.parse(
    JSON.parse(await hostCli(container, ['store', 'import', '-', ...flags], document)),
  );
}

test('the default read-only SQLite host imports a board whose temporary files spill to disk', async () => {
  const name = `mimir-sqlite-import-test-${randomUUID()}`;
  let image = `${name}:test`;
  let ownsImage = false;
  const volume = `${name}-data`;
  const configuredVolume = `${name}-configured`;
  const configured = `${name}-configured`;
  const scratch = await mkdtemp(join(tmpdir(), 'mimir-sqlite-import-'));
  try {
    const resolved = await resolveHostImage(image);
    image = resolved.image;
    ownsImage = resolved.owned;
    const boardFile = join(scratch, 'board.json');
    const generated = Bun.spawn(
      ['bun', generator, boardFile, '--projects', '1', '--artifact-kb', SPILLING_ARTIFACT_KB],
      { stderr: 'pipe', stdout: 'pipe' },
    );
    expect(await generated.exited, await new Response(generated.stderr).text()).toBe(0);
    const board = await readFile(boardFile, 'utf8');
    const sourceBodies = bodiesOf(board);
    expect(sourceBodies.size).toBe(40);

    // The default compose host: a read-only root, and the store on a writable volume.
    await docker(['volume', 'create', volume]);
    await docker(
      [
        'run',
        '--detach',
        '--read-only',
        '--name',
        name,
        '--publish',
        '127.0.0.1::64647',
        '--volume',
        `${volume}:/data`,
        image,
      ],
      FIRST_RUN_AFTER_BUILD,
    );
    await ready(name);
    const preview = await storeImport(name, board);
    expect(preview).toMatchObject({ applied: false, mode: 'fresh', skipped: 0 });
    expect(preview.created).toBeGreaterThan(0);

    // An apply refused after every body is staged rolls the whole import back,
    // so a preview of the board still finds an empty store.
    const refusedDocument = JSON.parse(board) as { artifacts: unknown[] };
    refusedDocument.artifacts.push(refusedDocument.artifacts[0]);
    // oxlint-disable-next-line typescript/await-thenable -- Bun awaits async matchers at runtime.
    await expect(storeImport(name, JSON.stringify(refusedDocument), ['--apply'])).rejects.toThrow(
      'claims one identity twice',
    );
    expect(await storeImport(name, board)).toEqual(preview);

    expect(await storeImport(name, board, ['--apply'])).toEqual({ ...preview, applied: true });
    const resumed = {
      applied: false,
      created: 0,
      mode: 'resume' as const,
      skipped: preview.created,
    };
    expect(await storeImport(name, board, ['--resume'])).toEqual(resumed);
    expect(await storeImport(name, board, ['--resume', '--apply'])).toEqual({
      ...resumed,
      applied: true,
    });
    expect(bodiesOf(await hostCli(name, ['store', 'export', '-']))).toEqual(sourceBodies);
    // The serving process gets the same temporary storage as `mimir-host`.
    expect((await docker(['exec', name, 'cat', '/proc/1/environ'])).split('\0')).toContain(
      'SQLITE_TMPDIR=/data',
    );

    // A data directory moved off /data takes the temporary files with it; /data
    // here is unwritable, so the import passes only on the configured volume.
    await docker(['volume', 'create', configuredVolume]);
    await docker([
      'run',
      '--detach',
      '--read-only',
      '--name',
      configured,
      '--publish',
      '127.0.0.1::64647',
      '--tmpfs',
      '/data:ro',
      '--volume',
      `${configuredVolume}:/home/bun`,
      '--env',
      'MIMIR_DATA_DIR=/home/bun',
      image,
    ]);
    await ready(configured);
    expect(await storeImport(configured, board, ['--apply'])).toEqual({
      ...preview,
      applied: true,
    });
    expect(bodiesOf(await hostCli(configured, ['store', 'export', '-']))).toEqual(sourceBodies);
  } finally {
    await Promise.all(
      [name, configured].map(async (container) => {
        await docker(['rm', '--force', '--volumes', container]).catch(() => undefined);
      }),
    );
    await rm(scratch, { force: true, recursive: true });
    await docker(['volume', 'rm', volume]).catch(() => undefined);
    await docker(['volume', 'rm', configuredVolume]).catch(() => undefined);
    if (ownsImage) {
      await docker(['image', 'rm', '--force', image]).catch(() => undefined);
    }
  }
  // The build's 120 s and the first run's 90 s bound the slow steps; each
  // import and export of the 3 MiB board takes seconds.
}, 300_000);
