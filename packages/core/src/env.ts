/** Runtime paths come from a verified installation, never a build profile. */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { readInstallation } from './installation';
import type { Installation } from './installation';
import { readSandboxAuthority, sandboxAuthorityFromEnvironment } from './sandbox-authority';
import type { SandboxAuthority } from './sandbox-authority';
import { SQLITE_FILE } from './store-sqlite/client';

// Installer dispatch has no store access and must run before binding resolution.
const installing =
  process.argv[2] === 'installation-install' || process.argv[2] === 'installation-protocol';
const installation = installing ? undefined : readInstallation();
export const IS_PRODUCTION = installation?.mode === 'live';

/** Pure runtime-path resolution, parameterized for in-process testing of every installation mode. */
export function resolveRuntimePaths(input: {
  execPath: string;
  installation: Installation | undefined;
  installing: boolean;
  moduleUrl: string;
  readAuthority?: (path: string) => SandboxAuthority;
  envAuthority?: () => SandboxAuthority | undefined;
}): { config: string; data: string; cache: string } {
  const {
    envAuthority = sandboxAuthorityFromEnvironment,
    execPath,
    installation: current,
    installing: isInstalling,
    moduleUrl,
    readAuthority = readSandboxAuthority,
  } = input;
  if (current?.mode === 'live') {
    return current.paths;
  }
  if (!isInstalling) {
    const authority =
      current?.mode === 'sandbox' ? readAuthority(current.sandboxAuthority) : envAuthority();
    if (authority !== undefined) {
      if (
        current?.mode === 'sandbox' &&
        (['config', 'data', 'cache'] as const).some(
          (key) => authority.paths[key] !== current.paths[key],
        )
      ) {
        throw new Error('Sandbox installation paths do not match its authority.');
      }
      return authority.paths;
    }
  }
  const root = moduleUrl.startsWith('file:///$bunfs/')
    ? join(dirname(execPath), '.dev')
    : join(dirname(fileURLToPath(moduleUrl)), '..', '..', '..', '.dev');
  return { cache: join(root, 'cache', 'mimir'), config: join(root, 'config', 'mimir'), data: root };
}

export function runtimePaths(): { config: string; data: string; cache: string } {
  return resolveRuntimePaths({
    execPath: process.execPath,
    installation,
    installing,
    moduleUrl: import.meta.url,
  });
}

/** The local SQLite store's database file (ADR 0032): one per installation. */
export function sqliteStorePath(): string {
  return join(runtimePaths().data, SQLITE_FILE);
}
