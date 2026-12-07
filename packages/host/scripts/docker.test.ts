/// <reference types="bun" />

import { expect, test } from 'bun:test';

import type { DockerChild } from './docker';
import { runDocker } from './docker';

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
