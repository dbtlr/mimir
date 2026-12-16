/**
 * The `mimir-host` test fixture: a host data directory whose SQLite store file
 * is pre-seeded from the migrated template (`writeMigratedSqliteFile`) before
 * `buildStore` switches it to WAL and verifies it is current, plus a runner
 * that drives the admin Application over it as the image does through the host
 * configuration. Test-only.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runArgv } from '@mimir/cli/src/testing/run';
import type { ArgvRun } from '@mimir/cli/src/testing/run';
import { buildStore, SQLITE_FILE, textSource } from '@mimir/core';
import type { BuiltStore } from '@mimir/core';
import { writeMigratedSqliteFile } from '@mimir/core/testing';

import type { AgentRunner } from '../server/agent-runner';
import { createAdminApp, hostStoreOpener } from './app';

export type AdminFixture = {
  /** The host configuration `mimir-host` reads. */
  env: Record<string, string>;
  /** The store file the host owns. */
  file: string;
  /** The host's own handle on its store, as the serving process holds it. */
  host: BuiltStore;
  /**
   * Run `mimir-host` with `argv`; `stdin` feeds `store import -`, `tty` makes stdout a terminal,
   * and `columns` narrows that terminal's width.
   */
  run: (
    argv: string[],
    opts?: {
      stdin?: string;
      tty?: boolean;
      columns?: number;
      now?: Date;
      /** The agent runner `brief run` uses; none by default. */
      agentRunner?: (built: BuiltStore) => Promise<AgentRunner>;
      /** Aborting it stands for Ctrl-C or SIGTERM reaching the process. */
      signal?: AbortSignal;
    },
  ) => Promise<ArgvRun>;
  close: () => Promise<void>;
};

/** A host data directory; `create: false` leaves the store unborn. */
export async function adminFixture({ create = true } = {}): Promise<AdminFixture> {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'mimir-host-admin-'));
  const env = { MIMIR_DATA_DIR: dataDirectory };
  const file = join(dataDirectory, SQLITE_FILE);
  if (create) {
    await writeMigratedSqliteFile(file);
  }
  const host = create
    ? await buildStore({ store: { backend: 'sqlite' } }, { sqliteFile: file, upgrade: true })
    : undefined;
  return {
    close: async () => {
      await host?.close();
      await rm(dataDirectory, { force: true, recursive: true });
    },
    env,
    file,
    get host(): BuiltStore {
      if (host === undefined) {
        throw new Error('this fixture has no host store');
      }
      return host;
    },
    run: async (argv, opts = {}) => {
      const opened: BuiltStore[] = [];
      const open = hostStoreOpener(env);
      const app = createAdminApp({
        agentRunner:
          opts.agentRunner ??
          (async () => {
            throw new Error('this run has no agent runner');
          }),
        now: () => opts.now ?? new Date(),
        open: async () => {
          const built = await open();
          opened.push(built);
          return built;
        },
        readStdin: () => textSource(opts.stdin ?? ''),
      });
      try {
        return await runArgv(app, argv, {
          env: {
            NO_COLOR: '1',
            TERM: 'dumb',
            ...(opts.columns === undefined ? {} : { COLUMNS: String(opts.columns) }),
          },
          signal: opts.signal,
          stdin: opts.stdin,
          tty: opts.tty,
        });
      } finally {
        await Promise.all(opened.map((built) => built.close()));
      }
    },
  };
}
