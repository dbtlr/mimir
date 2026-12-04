import { expect, test } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { z } from 'zod';

// The staging image workflow (MMR-905, ADR 0035's staging addendum) reuses an
// existing sha- tag only when it is the right image, and never overwrites one
// that fails a check. These tests run its step scripts against a fake docker.

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const workflowPath = new URL('../../../.github/workflows/staging-image.yml', import.meta.url);
const stepSchema = z.object({
  env: z.record(z.string(), z.string()).optional(),
  id: z.string().optional(),
  if: z.string().optional(),
  name: z.string().optional(),
  run: z.string().optional(),
  uses: z.string().optional(),
  with: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
});
const workflowSchema = z.object({
  jobs: z.object({ image: z.object({ steps: z.array(stepSchema) }) }),
  on: z.record(z.string(), z.unknown()),
});

const IMAGE = 'ghcr.io/dbtlr/mimir-host';
const SHA = 'a'.repeat(40);
const REF = `${IMAGE}:sha-${SHA}`;
const DIGEST = 'sha256:fixture';

async function workflow() {
  return workflowSchema.parse(Bun.YAML.parse(await Bun.file(workflowPath).text()));
}

async function stepScript(name: string): Promise<string> {
  const step = (await workflow()).jobs.image.steps.find((candidate) => candidate.name === name);
  if (step?.run === undefined) {
    throw new Error(`missing step ${name}`);
  }
  return step.run;
}

function image(architecture: string, revision: string) {
  return {
    architecture,
    config: { Labels: { 'org.opencontainers.image.revision': revision } },
    os: 'linux',
  };
}

const index = (...images: ReturnType<typeof image>[]) =>
  JSON.stringify(Object.fromEntries(images.map((entry) => [`linux/${entry.architecture}`, entry])));

type Registry = {
  /** The `.Image` JSON the tag inspects as, when it reads. */
  readonly imageJson?: string;
  /** The `.Image` JSON its digest inspects as, when the tag has since moved. */
  readonly digestImageJson?: string;
  /** The digest every tag lookup after the first resolves to, when the tag moves. */
  readonly movedDigest?: string;
  /** The error inspecting the tag prints, when it fails. */
  readonly inspectError?: string;
};

/** Run one step script from the repository root against a fake docker CLI. */
async function runStep(name: string, registry: Registry, env: Record<string, string> = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'mimir-staging-image-'));
  const output = join(directory, 'output');
  try {
    await writeFile(output, '');
    await writeFile(
      join(directory, 'docker'),
      `#!/bin/sh
[ "$1 $2 $3" = "buildx imagetools inspect" ] || exit 99
case "$4" in
  "$EXPECTED_REF") json=$IMAGE_JSON ;;
  "$IMAGE@$IMAGE_DIGEST") json=\${DIGEST_IMAGE_JSON:-$IMAGE_JSON} ;;
  *) exit 97 ;;
esac
if [ -n "$INSPECT_ERROR" ]; then
  printf '%s\\n' "$INSPECT_ERROR" >&2
  exit 1
fi
case "$6" in
  '{{json .Image}}') printf '%s\\n' "$json" ;;
  '{{.Manifest.Digest}}')
    if [ -n "$MOVED_DIGEST" ] && [ -e "$LOOKED_UP" ]; then
      printf '%s' "$MOVED_DIGEST"
    else
      : > "$LOOKED_UP"
      printf '%s' "$IMAGE_DIGEST"
    fi
    ;;
  *) exit 98 ;;
esac
`,
      { mode: 0o755 },
    );
    const child = Bun.spawn(['bash', '-eo', 'pipefail', '-c', await stepScript(name)], {
      cwd: repoRoot,
      env: {
        ...process.env,
        DIGEST_IMAGE_JSON: registry.digestImageJson ?? '',
        EXPECTED_REF: REF,
        GITHUB_OUTPUT: output,
        IMAGE,
        IMAGE_DIGEST: DIGEST,
        IMAGE_JSON: registry.imageJson ?? '',
        INSPECT_ERROR: registry.inspectError ?? '',
        LOOKED_UP: join(directory, 'looked-up'),
        MOVED_DIGEST: registry.movedDigest ?? '',
        PATH: `${directory}:${process.env.PATH ?? ''}`,
        RUNNER_TEMP: directory,
        SHA,
        ...env,
      },
      stderr: 'pipe',
      stdout: 'pipe',
    });
    const [exit, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    return { exit, output: await readFile(output, 'utf8'), stderr, stdout };
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
}

const lookup = (registry: Registry) => runStep('Look for an existing image', registry);

test.each([
  ['an index', index(image('amd64', SHA), image('arm64', SHA))],
  ['a single manifest', JSON.stringify(image('amd64', SHA))],
])('the lookup reuses %s whose linux/amd64 image carries the revision', async (_, imageJson) => {
  const result = await lookup({ imageJson });
  expect(result.exit, result.stderr).toBe(0);
  expect(result.output).toBe(`digest=${DIGEST}\n`);
});

test('the lookup reports the digest it checked even if the tag moves afterwards', async () => {
  const result = await lookup({
    imageJson: index(image('amd64', SHA)),
    movedDigest: 'sha256:moved',
  });
  expect(result.exit, result.stderr).toBe(0);
  expect(result.output).toBe(`digest=${DIGEST}\n`);
});

test('the lookup builds when the tag does not exist', async () => {
  const result = await lookup({ inspectError: `ERROR: ${REF}: not found` });
  expect(result.exit, result.stderr).toBe(0);
  expect(result.output).toBe('digest=\n');
});

test.each([
  ['carries another revision', { imageJson: index(image('amd64', 'b'.repeat(40))) }],
  ['has no linux/amd64 image', { imageJson: index(image('arm64', SHA)) }],
  ['has no revision label', { imageJson: JSON.stringify({ ...image('amd64', SHA), config: {} }) }],
  [
    'lists a linux/amd64 entry whose image is another platform',
    { imageJson: JSON.stringify({ 'linux/amd64': image('arm64', SHA) }) },
  ],
  [
    'moved to another image after it was read',
    {
      digestImageJson: index(image('amd64', 'b'.repeat(40))),
      imageJson: index(image('amd64', SHA)),
    },
  ],
  [
    'points at content that is gone',
    {
      inspectError: `ERROR: content at https://ghcr.io/v2/dbtlr/mimir-host/manifests/sha256:8719 not found: not found`,
    },
  ],
  ['cannot be read', { inspectError: 'unexpected status: 503 Service Unavailable' }],
])('the lookup fails, and builds nothing, when the tag %s', async (_, registry) => {
  const result = await lookup(registry);
  expect(result.exit).not.toBe(0);
  expect(result.output).toBe('');
});

test.each([
  ['the pushed digest', DIGEST, 0],
  ['another digest', 'sha256:other', 1],
])(
  'verification passes only when the tag points at the pushed digest: %s',
  async (_, pushed, exit) => {
    const result = await runStep(
      'Verify the published image',
      { imageJson: index(image('amd64', SHA)) },
      { PUSHED_DIGEST: pushed },
    );
    expect(result.exit, result.stderr).toBe(exit);
  },
);

test.each([
  [SHA, 0],
  ['A'.repeat(40), 1],
  ['a'.repeat(39), 1],
  [`${SHA}\n`, 1],
  ['main', 1],
  ['', 1],
])('the SHA check accepts only a full lowercase SHA: %j', async (sha, exit) => {
  const result = await runStep("Check the SHA's form", {}, { SHA: sha });
  expect(result.exit).toBe(exit);
});

/** Run the reachability step in a scratch repository whose main has one commit and a tag. */
async function reaches(pick: (ids: { commit: string; tag: string; other: string }) => string) {
  const directory = await mkdtemp(join(tmpdir(), 'mimir-staging-reach-'));
  // No user or system Git configuration, so settings such as commit signing
  // cannot break the fixture or the step.
  const gitEnv = {
    ...process.env,
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_AUTHOR_NAME: 'test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'test',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
  };
  const git = (...args: string[]) => {
    const result = Bun.spawnSync(['git', '-C', directory, ...args], {
      env: gitEnv,
    });
    if (result.exitCode !== 0) {
      throw new Error(result.stderr.toString());
    }
    return result.stdout.toString().trim();
  };
  try {
    git('init', '-q');
    git('commit', '-q', '--allow-empty', '-m', 'on main');
    const commit = git('rev-parse', 'HEAD');
    git('update-ref', 'refs/remotes/origin/main', commit);
    git('tag', '-a', '-m', 'annotated', 'v0.0.0', commit);
    const tag = git('rev-parse', 'v0.0.0');
    git('checkout', '-q', '--orphan', 'elsewhere');
    git('commit', '-q', '--allow-empty', '-m', 'off main');
    const other = git('rev-parse', 'HEAD');
    const child = Bun.spawn(
      ['bash', '-eo', 'pipefail', '-c', await stepScript('Check that main reaches the commit')],
      {
        cwd: directory,
        env: { ...gitEnv, SHA: pick({ commit, other, tag }) },
        stderr: 'pipe',
        stdout: 'pipe',
      },
    );
    return await child.exited;
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
}

test.each([
  ['a commit main reaches', ({ commit }: { commit: string }) => commit, 0],
  ['a commit main does not reach', ({ other }: { other: string }) => other, 1],
  ['an annotated tag object on main', ({ tag }: { tag: string }) => tag, 1],
  ['an unknown SHA', () => 'f'.repeat(40), 1],
])('the reachability check accepts only %s', async (_, pick, exit) => {
  expect(await reaches(pick)).toBe(exit);
});

test('the workflow only runs on dispatch and pushes only the sha- tag for linux/amd64', async () => {
  const parsed = await workflow();
  expect(Object.keys(parsed.on)).toEqual(['workflow_dispatch']);
  const build = parsed.jobs.image.steps.find(
    (step) => step.uses === './.github/actions/host-image',
  );
  expect(build?.with).toMatchObject({
    platforms: 'linux/amd64',
    revision: `\${{ inputs.sha }}`,
    tags: `\${{ env.IMAGE }}:sha-\${{ inputs.sha }}`,
  });
});
