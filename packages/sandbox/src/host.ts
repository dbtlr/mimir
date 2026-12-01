import { join } from 'node:path';

import type { DatabaseSandboxAuthority } from '../../core/src/sandbox-authority';
import { DEV_PORT, parsePort } from '../../helpers/src/ports';
import { SandboxError, SandboxUsageError } from './failures';
import { InterruptedError, isolatedEnvironment } from './process';

export function hostEnvironment(
  authority: DatabaseSandboxAuthority,
  port?: string,
): NodeJS.ProcessEnv {
  return {
    ...isolatedEnvironment(),
    MIMIR_DATABASE_URL: authority.postgresUrl,
    MIMIR_PORT: hostPort(port),
    MIMIR_SANDBOX_AUTHORITY: join(authority.root, 'authority.json'),
  };
}

export function hostPort(port?: string): string {
  if (port === undefined) {
    return String(DEV_PORT);
  }
  const parsed = parsePort(port);
  if (parsed === null) {
    throw new SandboxUsageError('--port must be an integer from 1 to 65535');
  }
  return String(parsed);
}

export async function launchHost(
  repository: string,
  authority: DatabaseSandboxAuthority,
  options: {
    port?: string;
    signal?: AbortSignal;
    /**
     * Milliseconds from spawn, or from when `waitUntilReady` resolves. The
     * readiness form is a test seam: `waitUntilReady` must settle on its own,
     * because no clock runs until it does.
     */
    timeout?: number | { milliseconds: number; waitUntilReady: () => Promise<void> };
  } = {},
): Promise<void> {
  const env = hostEnvironment(authority, options.port);
  const child = Bun.spawn(
    [
      process.execPath,
      'run',
      'dev',
      '--host',
      '127.0.0.1',
      '--port',
      hostPort(options.port),
      '--strictPort',
    ],
    {
      cwd: join(repository, 'packages', 'host'),
      detached: true,
      env,
      stderr: 'inherit',
      stdin: 'ignore',
      stdout: 'inherit',
    },
  );
  let interrupted = false;
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const kill = () => {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
  };
  const stop = () => {
    interrupted = true;
    kill();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  options.signal?.addEventListener('abort', stop, { once: true });
  if (options.signal?.aborted === true) {
    stop();
  }
  try {
    const timeout = options.timeout ?? 12 * 60 * 60 * 1000;
    if (typeof timeout !== 'number' && !interrupted) {
      // Defer the timer until readiness, while allowing an early exit to finish the launch.
      // An interruption during the wait wins over a readiness failure it caused.
      await Promise.race([timeout.waitUntilReady(), child.exited]).catch((error: unknown) => {
        if (!interrupted) {
          throw error;
        }
      });
    }
    timer = setTimeout(
      () => {
        timedOut = true;
        kill();
      },
      typeof timeout === 'number' ? timeout : timeout.milliseconds,
    );
    const exit = await child.exited;
    if (interrupted) {
      throw new InterruptedError('Sandbox host interrupted; the sandbox remains available.');
    }
    if (timedOut) {
      throw new SandboxError('Sandbox host session timed out; the sandbox remains available.');
    }
    if (exit !== 0) {
      throw new SandboxError(
        `Sandbox host failed (${String(exit)}); the sandbox remains available.`,
      );
    }
  } finally {
    clearTimeout(timer);
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
    options.signal?.removeEventListener('abort', stop);
    kill();
  }
}
