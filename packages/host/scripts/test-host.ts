/**
 * Run the host integration suite with one shared host Docker image and parallel
 * lanes. The two Vite lanes (`dev` and `build`) share `packages/host` build
 * state, so they run together in one sequential lane while the two Docker
 * suites run concurrently alongside them.
 *
 * When `MIMIR_TEST_IMAGE` is set (for example, pre-built with BuildKit cache in
 * CI), that image is reused and left intact; otherwise this script builds one
 * disposable image and removes it on exit.
 */
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { docker, resolveHostImage } from './docker';

const repository = fileURLToPath(new URL('../../..', import.meta.url));

type Lane = {
  name: string;
  files: string[];
};

const LANES: readonly Lane[] = [
  {
    files: [
      'packages/host/scripts/dev.integration.test.ts',
      'packages/host/scripts/build.integration.test.ts',
    ],
    name: 'vite (dev + build)',
  },
  {
    files: ['packages/host/scripts/container.integration.test.ts'],
    name: 'container (sqlite + postgres)',
  },
  {
    files: ['packages/host/scripts/sqlite-import.integration.test.ts'],
    name: 'sqlite-import',
  },
];

async function runLane(lane: Lane, image: string): Promise<{ name: string; code: number }> {
  const child = Bun.spawn([process.execPath, 'test', ...lane.files], {
    cwd: repository,
    env: { ...process.env, MIMIR_TEST_IMAGE: image },
    stderr: 'pipe',
    stdin: 'ignore',
    stdout: 'pipe',
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  const output = `${stdout}${stderr}`.trimEnd();
  if (output !== '') {
    process.stdout.write(`\n--- test:host [${lane.name}] (exit ${String(code)}) ---\n${output}\n`);
  }
  return { code, name: lane.name };
}

const fallbackTag = `mimir-host-suite-${randomUUID()}:test`;
const resolved = await resolveHostImage(fallbackTag);
try {
  const results = await Promise.all(LANES.map((lane) => runLane(lane, resolved.image)));
  const failed = results.filter((result) => result.code !== 0);
  if (failed.length > 0) {
    process.stderr.write(`test:host failed in ${failed.map((result) => result.name).join(', ')}\n`);
    process.exitCode = 1;
  }
} finally {
  if (resolved.owned) {
    await docker(['image', 'rm', '--force', resolved.image]).catch(() => undefined);
  }
}
