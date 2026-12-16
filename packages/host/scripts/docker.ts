import { fileURLToPath } from 'node:url';

const repository = fileURLToPath(new URL('../../..', import.meta.url));

/** The part of a spawned docker process the helper reads: output streams, exit, and kill. */
export type DockerChild = {
  exited: Promise<number>;
  kill: (signal: 'SIGKILL') => void;
  stderr: ReadableStream<Uint8Array>;
  stdout: ReadableStream<Uint8Array>;
};

/** Spawn `docker`, with `input` on its stdin when given. */
function spawnDocker(args: string[], input?: string): DockerChild {
  return Bun.spawn(['docker', ...args], {
    cwd: repository,
    stderr: 'pipe',
    stdin: input === undefined ? 'ignore' : new Response(input),
    stdout: 'pipe',
  });
}

/**
 * The bound for the first `docker run` of a freshly built image. That run
 * creates the container's writable layer, copies the image's `/data` into the
 * empty volume, and sets up its network before the container starts. On a
 * loaded CI runner it passed the default 20 s once and was killed (MMR-925),
 * so a first run after a build takes this bound; no other call does.
 */
export const FIRST_RUN_AFTER_BUILD = 90_000;

/**
 * Run one docker command through `spawn`, killing it at `timeout`. A kill at
 * the bound leaves exit 137 and often no stderr, so the error says the bound
 * passed.
 * The bound is on the process: a command that exited before it is judged by
 * its own exit code, even when its output drained after the bound.
 */
export async function runDocker(
  spawn: (args: string[], input?: string) => DockerChild,
  args: string[],
  timeout: number,
  input?: string,
): Promise<string> {
  const child = spawn(args, input);
  let exited = false;
  let timedOut = false;
  const exit = (async () => {
    const code = await child.exited;
    exited = true;
    return code;
  })();
  const timer = setTimeout(() => {
    if (!exited) {
      timedOut = true;
      child.kill('SIGKILL');
    }
  }, timeout);
  try {
    const [stdout, stderr, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      exit,
    ]);
    if (timedOut) {
      // What the command wrote before it hung rides along: it may name the cause.
      const wrote = stderr.trim().slice(-4000);
      throw new Error(
        `docker ${args.join(' ')} timed out after ${timeout} ms and was killed${wrote === '' ? '' : `: ${wrote}`}`,
      );
    }
    if (code !== 0) {
      throw new Error(`docker ${args[0]} failed (${code}): ${stderr.slice(-4000)}`);
    }
    return (args[0] === 'logs' ? `${stdout}\n${stderr}` : stdout).trim();
  } finally {
    clearTimeout(timer);
  }
}

/** Capture Docker diagnostics without streaming the image build into test output. */
export function docker(args: string[], timeout = 20_000, input?: string): Promise<string> {
  return runDocker(spawnDocker, args, timeout, input);
}

/** Give an uncached image pull its own bound before starting the container. */
export async function runContainerWithImage(
  image: string,
  options: string[],
  command = docker,
): Promise<string> {
  try {
    await command(['image', 'inspect', image]);
  } catch {
    await command(['pull', image], 120_000);
  }
  return command(['run', '--pull=never', ...options, image]);
}

/** A host image ready to run: `owned` is true when the caller built it and must remove it. */
export type ResolvedHostImage = {
  image: string;
  owned: boolean;
};

/**
 * Reuse `MIMIR_TEST_IMAGE` when supplied (e.g. a shared image built once for the
 * whole host suite or CI job), or build a disposable image tagged `fallbackTag`.
 */
export async function resolveHostImage(
  fallbackTag: string,
  env: Record<string, string | undefined> = process.env,
  command = docker,
): Promise<ResolvedHostImage> {
  const prebuilt = env.MIMIR_TEST_IMAGE?.trim();
  if (prebuilt !== undefined && prebuilt !== '') {
    await command(['image', 'inspect', prebuilt]);
    return { image: prebuilt, owned: false };
  }
  await command(['build', '--quiet', '--tag', fallbackTag, '.'], 120_000);
  return { image: fallbackTag, owned: true };
}

/** Run the image's own `mimir-host` inside `container`, with `input` on its stdin. */
export function hostCli(container: string, args: string[], input?: string): Promise<string> {
  const exec = input === undefined ? ['exec'] : ['exec', '-i'];
  return docker([...exec, container, 'mimir-host', ...args], 20_000, input);
}

/** Wait for a published container's `/health` and answer its loopback base URL. */
export async function ready(container: string, port = 64647): Promise<string> {
  const address = await docker(['port', container, `${port}/tcp`]);
  if (!/^127\.0\.0\.1:\d+$/.test(address)) {
    throw new Error(`expected one ephemeral loopback port, got ${JSON.stringify(address)}`);
  }
  const base = `http://${address}`;
  let health = 'no response';
  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      const response = await fetch(`${base}/health`, { signal: AbortSignal.timeout(500) });
      const contentType = response.headers.get('content-type') ?? 'no content type';
      health = `${response.status} ${contentType}`;
      if (response.ok && contentType.includes('application/json')) {
        return base;
      }
    } catch {
      // Docker publishes the port before the host has opened its SQLite store.
    }
    await Bun.sleep(100);
  }
  throw new Error(
    `container health did not become ready (${health}): ${await docker(['logs', container])}`,
  );
}
