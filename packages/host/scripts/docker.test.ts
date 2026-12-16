/// <reference types="bun" />

import { expect, test } from 'bun:test';

import hostPackage from '../package.json' with { type: 'json' };
import type { DockerChild } from './docker';
import { resolveHostImage, runContainerWithImage, runDocker } from './docker';

test('Dockerfile AGENT_SDK_VERSION matches the host package pin for @anthropic-ai/claude-agent-sdk', async () => {
  const dockerfile = await Bun.file(new URL('../../../Dockerfile', import.meta.url)).text();
  const dockerVersion = /^ARG[ \t]+AGENT_SDK_VERSION=(\S+)[ \t]*$/m.exec(dockerfile)?.[1];

  expect(dockerVersion).toBe(hostPackage.dependencies['@anthropic-ai/claude-agent-sdk']);
});

/** A docker child that never exits until it is killed, then exits 137, having written `stderr`. */
function hungChild(stderr = ''): DockerChild & { killed: string[] } {
  const { promise: exited, resolve: exit } = Promise.withResolvers<number>();
  const killed: string[] = [];
  return {
    exited,
    kill(signal) {
      killed.push(signal);
      exit(137);
    },
    killed,
    stderr: new Response(stderr).body!,
    stdout: new Response('').body!,
  };
}

test('a docker command killed at its bound fails naming the command and the bound', async () => {
  const child = hungChild();
  const failure = await runDocker(() => child, ['run', '--detach', 'image'], 25).catch(
    (error: unknown) => error,
  );
  expect(child.killed).toEqual(['SIGKILL']);
  expect(failure).toBeInstanceOf(Error);
  expect((failure as Error).message).toContain('docker run');
  expect((failure as Error).message).toContain('timed out after 25 ms');
});

test('a docker command killed at its bound keeps what it wrote to stderr before it hung', async () => {
  const failure = await runDocker(
    () => hungChild('waiting for the daemon\n'),
    ['pull', 'image'],
    25,
  ).catch((error: unknown) => error);
  expect((failure as Error).message).toBe(
    'docker pull image timed out after 25 ms and was killed: waiting for the daemon',
  );
});

test('a docker command killed at its bound with no stderr ends its message at the bound', async () => {
  const failure = await runDocker(() => hungChild(), ['pull', 'image'], 25).catch(
    (error: unknown) => error,
  );
  expect((failure as Error).message).toBe('docker pull image timed out after 25 ms and was killed');
});

test('a docker command that fails on its own keeps its exit code and stderr', async () => {
  const child: DockerChild = {
    exited: Promise.resolve(1),
    kill: () => undefined,
    stderr: new Response('no such image').body!,
    stdout: new Response('').body!,
  };
  const failure = await runDocker(() => child, ['run', 'image'], 1_000).catch(
    (error: unknown) => error,
  );
  expect((failure as Error).message).toBe('docker run failed (1): no such image');
});

test('a docker command that succeeds returns its trimmed output', async () => {
  const child: DockerChild = {
    exited: Promise.resolve(0),
    kill: () => undefined,
    stderr: new Response('a warning').body!,
    stdout: new Response('  container-id\n').body!,
  };
  expect(await runDocker(() => child, ['run', '--detach', 'image'], 1_000)).toBe('container-id');
});

/** Output that arrives `delay` ms after the test starts, later than the command's bound. */
function lateOutput(text: string, delay: number): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      await Bun.sleep(delay);
      controller.enqueue(new TextEncoder().encode(text));
      controller.close();
    },
  });
}

test('a docker command that exits 0 before its bound succeeds, even when its output drains after it', async () => {
  const killed: string[] = [];
  const child: DockerChild = {
    exited: Promise.resolve(0),
    kill: (signal) => {
      killed.push(signal);
    },
    stderr: new Response('').body!,
    stdout: lateOutput('late output', 60),
  };
  expect(await runDocker(() => child, ['run', 'image'], 20)).toBe('late output');
  expect(killed).toEqual([]);
});

test('a docker command that fails before its bound keeps its exit code and stderr, even when they drain after it', async () => {
  const child: DockerChild = {
    exited: Promise.resolve(1),
    kill: () => undefined,
    stderr: lateOutput('no such image', 60),
    stdout: new Response('').body!,
  };
  const failure = await runDocker(() => child, ['run', 'image'], 20).catch(
    (error: unknown) => error,
  );
  expect((failure as Error).message).toBe('docker run failed (1): no such image');
});

const image = `registry.example.test/postgres@sha256:${'a'.repeat(64)}`;
const runOptions = ['--detach', '--name', 'postgres-fixture'];
const inspectImage = ['image', 'inspect', image];
const pullImage = ['pull', image];
const runContainer = ['run', '--pull=never', ...runOptions, image];

function exitedChild(code: number, stdout: string, stderr = ''): DockerChild {
  return {
    exited: Promise.resolve(code),
    kill: () => undefined,
    stderr: new Response(stderr).body!,
    stdout: new Response(stdout).body!,
  };
}

function dockerFixture(children: DockerChild[]) {
  const calls: { args: string[]; timeout: number }[] = [];
  function command(args: string[], timeout = 20_000) {
    calls.push({ args, timeout });
    // Exercise the real timeout handling with a shorter bound.
    return runDocker(
      () => {
        const child = children.shift();
        if (child === undefined) {
          throw new Error(`Unexpected docker command: ${args.join(' ')}`);
        }
        return child;
      },
      args,
      25,
    );
  }
  return { calls, command };
}

test('an uncached image pull that hangs fails before any container runs', async () => {
  const pull = hungChild('waiting for the registry');
  const { calls, command } = dockerFixture([exitedChild(1, '', 'no such image'), pull]);

  const failure = await runContainerWithImage(image, runOptions, command).catch(
    (error: unknown) => error,
  );

  expect((failure as Error).message).toBe(
    `docker pull ${image} timed out after 25 ms and was killed: waiting for the registry`,
  );
  expect(pull.killed).toEqual(['SIGKILL']);
  expect(calls).toEqual([
    { args: inspectImage, timeout: 20_000 },
    { args: pullImage, timeout: 120_000 },
  ]);
});

test('a cached image runs without contacting the registry', async () => {
  const { calls, command } = dockerFixture([
    exitedChild(0, 'cached image'),
    exitedChild(0, 'container id'),
  ]);

  expect(await runContainerWithImage(image, runOptions, command)).toBe('container id');
  expect(calls).toEqual([
    { args: inspectImage, timeout: 20_000 },
    { args: runContainer, timeout: 20_000 },
  ]);
});

test('container startup keeps its usual bound after a successful pull', async () => {
  const startup = hungChild('waiting for the runtime');
  const { calls, command } = dockerFixture([
    exitedChild(1, '', 'no such image'),
    exitedChild(0, 'image downloaded'),
    startup,
  ]);

  const failure = await runContainerWithImage(image, runOptions, command).catch(
    (error: unknown) => error,
  );

  expect((failure as Error).message).toStartWith('docker run --pull=never');
  expect((failure as Error).message).toEndWith(
    'timed out after 25 ms and was killed: waiting for the runtime',
  );
  expect(startup.killed).toEqual(['SIGKILL']);
  expect(calls).toEqual([
    { args: inspectImage, timeout: 20_000 },
    { args: pullImage, timeout: 120_000 },
    { args: runContainer, timeout: 20_000 },
  ]);
});

test('resolveHostImage reuses MIMIR_TEST_IMAGE after inspecting it without taking ownership', async () => {
  const { calls, command } = dockerFixture([exitedChild(0, 'prebuilt image')]);

  expect(
    await resolveHostImage(
      'fallback:test',
      { MIMIR_TEST_IMAGE: '  mimir-host:ci-test  ' },
      command,
    ),
  ).toEqual({
    image: 'mimir-host:ci-test',
    owned: false,
  });
  expect(calls).toEqual([{ args: ['image', 'inspect', 'mimir-host:ci-test'], timeout: 20_000 }]);
});

test('resolveHostImage builds and owns the fallback tag when MIMIR_TEST_IMAGE is unset or blank', async () => {
  const { calls, command } = dockerFixture([exitedChild(0, 'sha256:built')]);

  expect(await resolveHostImage('fallback:test', { MIMIR_TEST_IMAGE: '   ' }, command)).toEqual({
    image: 'fallback:test',
    owned: true,
  });
  expect(calls).toEqual([
    { args: ['build', '--quiet', '--tag', 'fallback:test', '.'], timeout: 120_000 },
  ]);
});

test('resolveHostImage fails fast when MIMIR_TEST_IMAGE is missing from the local daemon', async () => {
  const { calls, command } = dockerFixture([exitedChild(1, '', 'No such image')]);

  const failure = await resolveHostImage(
    'fallback:test',
    { MIMIR_TEST_IMAGE: 'mimir-host:missing' },
    command,
  ).catch((error: unknown) => error);
  expect((failure as Error).message).toBe('docker image failed (1): No such image');
  expect(calls).toEqual([{ args: ['image', 'inspect', 'mimir-host:missing'], timeout: 20_000 }]);
});
