/**
 * The composition root of `mimir-host`, the host's operator CLI.
 * It runs inside the host container (`docker exec mimir-host mimir-host
 * <command>`), reads the host configuration, and opens the host's store as the
 * host left it: it never creates or migrates it, because the host migrates on
 * boot. Its commands administer pairing, device tokens, and access grants, report
 * record health, set the inbox kind settings, and carry the transfer document. It has no `store upgrade`.
 */
import { join } from 'node:path';

import { Application, Command, FatalError, processHandle } from '@loomcli/core';
import { format } from '@loomcli/plugins/format';
import { help } from '@loomcli/plugins/help';
import { exportCommand, importCommand } from '@mimir/cli/src/commands/store';
import { failures } from '@mimir/cli/src/failures';
import { STREAM } from '@mimir/cli/src/machine';
import type { DocumentStream } from '@mimir/cli/src/machine';
import { documentExists, readDocumentFile, writeDocumentFile } from '@mimir/cli/src/machine-files';
import { VERSION } from '@mimir/cli/src/version';
import { MimirError } from '@mimir/contract';
import {
  buildStore,
  importSource,
  writeExportedDocument,
  LocalEngine,
  SQLITE_FILE,
} from '@mimir/core';
import type { BuiltStore } from '@mimir/core';

import { CANCEL_GRACE_MS } from '../server/agent-runner';
import type { AgentRunner } from '../server/agent-runner';
import { hostAgentRunner } from '../server/agent-runtime';
import { agentStartupWarnings } from '../server/agent-settings';
import { readHostConfig } from '../server/config';
import { briefCommand } from './commands/brief';
import { doctorCommand } from './commands/doctor';
import { grantCommand, grantsCommand, revokeCommand } from './commands/grants';
import { kindsCommand } from './commands/kinds';
import { approveCommand, denyCommand, pendingCommand, unpairCommand } from './commands/pairing';
import { tokensCommand } from './commands/tokens';
import type { AdminPorts } from './ports';

/** Where `mimir-host` gets its store and input. */
export type AdminSource = {
  /** Open the host's store; the caller owns closing it. */
  open: () => Promise<BuiltStore>;
  /** The standard input as a stream, for `store import -`. */
  readStdin: () => DocumentStream;
  /** The current instant; defaults to the clock. */
  now?: () => Date;
  /** This process's agent runner over the opened store, for `brief run`. */
  agentRunner: (built: BuiltStore) => Promise<AgentRunner>;
};

/** Open the store the host configuration names, as the host left it. */
export function hostStoreOpener(env: NodeJS.ProcessEnv): () => Promise<BuiltStore> {
  return async () => {
    const config = await readHostConfig(env);
    return buildStore(
      { store: config.store },
      { existing: true, sqliteFile: join(config.dataDirectory, SQLITE_FILE) },
    );
  };
}

/**
 * The agent runner the host configuration names, over the opened store: the
 * same runtime the serving host builds, in this process, with its own runner
 * id. Its setting warnings go to standard error, as the host logs them.
 */
export function hostAgentRunnerOpener(
  env: NodeJS.ProcessEnv,
  log: (line: string) => void,
): (built: BuiltStore) => Promise<AgentRunner> {
  return async (built) => {
    const config = await readHostConfig(env);
    for (const warning of agentStartupWarnings(config.agent)) {
      log(warning);
    }
    return hostAgentRunner({ config, engine: new LocalEngine(built.store), log, runs: built.runs });
  };
}

/**
 * Run an open of the store. A plain Error from opening it (an invalid host
 * configuration) would reach the operator as Loom's generic internal failure,
 * so it becomes a FatalError that carries its message.
 */
async function fatalOnOpen<T>(open: () => Promise<T>): Promise<T> {
  try {
    return await open();
  } catch (error) {
    if (error instanceof Error && !(error instanceof MimirError)) {
      throw new FatalError(error.message, { cause: error });
    }
    throw error;
  }
}

/** The ports over one source: the store opens on first ask and is shared by every ask. */
export function adminPorts(source: AdminSource): AdminPorts {
  let built: Promise<BuiltStore> | undefined;
  const store = (): Promise<BuiltStore> => {
    built ??= fatalOnOpen(source.open);
    return built;
  };
  return {
    accessGrants: async () => (await store()).accessGrants,
    briefRun: async (project) => {
      const runner = await fatalOnOpen(async () => source.agentRunner(await store()));
      const start = await runner.startBriefRun({ kind: 'brief', project, trigger: 'console' });
      return start.started ? { ...start, cancel: () => runner.cancelRun(start.runId) } : start;
    },
    doctor: async (scope) => (await store()).doctor.facet(scope),
    kindSettings: async () => (await store()).kindSettings,
    now: source.now ?? (() => new Date()),
    tokens: async () => (await store()).tokens,
    transfer: {
      documentExists,
      export: async (write) => writeExportedDocument((await store()).store, write),
      import: async (document, flags) =>
        importSource((await store()).store, document, {
          dryRun: !flags.apply,
          mode: flags.resume ? 'resume' : 'fresh',
        }),
      readDocument: (file) =>
        file === STREAM
          ? Promise.resolve({ kind: 'stream', stream: source.readStdin() })
          : readDocumentFile(file),
      writeDocument: writeDocumentFile,
    },
  };
}

/**
 * How long a signalled `mimir-host` process waits for its command before it
 * ends. Ctrl-C or SIGTERM cancels a brief run, which settles on its real usage
 * within its grace period, so `brief run` waits that long and a minute for the
 * close. Loom's budget is per Application, so every other command keeps Loom's
 * default and ends promptly. A second signal ends any command at once.
 */
export function shutdownTimeoutFor(argv: readonly string[]): number | undefined {
  // Options may sit between `brief` and `run` (`brief -f json run`), so any
  // later `run` counts. Over-including only makes an odd command wait longer,
  // and a second signal still ends it.
  const brief = argv.indexOf('brief');
  return brief !== -1 && argv.includes('run', brief + 1) ? CANCEL_GRACE_MS + 60_000 : undefined;
}

/** The `mimir-host` Application over one source. */
export function createAdminApp(source: AdminSource, shutdownTimeout?: number) {
  const ports = adminPorts(source);
  return new Application('mimir-host', {
    description:
      "Administer the Mimir host: approve pairing, list and revoke device tokens, grant remote clients access, report record health, move the transfer document, set the inbox kind settings, and write a project's daily brief.",
    plugins: [failures(), help(), format({ short: 'f' })],
    ...(shutdownTimeout === undefined ? {} : { shutdown: { timeout: shutdownTimeout } }),
    version: VERSION,
  })
    .command(pendingCommand(ports))
    .command(approveCommand(ports))
    .command(denyCommand(ports))
    .command(unpairCommand(ports))
    .command(tokensCommand(ports))
    .command(grantCommand(ports))
    .command(grantsCommand(ports))
    .command(revokeCommand(ports))
    .command(doctorCommand(ports))
    .command(briefCommand(ports))
    .command(kindsCommand(ports))
    .command(
      new Command('store', {
        description:
          "Carry the host store's transfer document. The host migrates its store on boot, so there is no upgrade.",
      })
        .command(exportCommand(ports.transfer))
        .command(importCommand(ports.transfer, 'mimir-host')),
    );
}

/** Run this process's argv against the host's store, then release the store. */
export async function runMimirHost(): Promise<number> {
  // The entry runs before any run exists, so it binds the real process's handle once,
  // reads the environment there, and hands the same handle to the run.
  const handle = processHandle();
  const env = handle.env;
  let built: BuiltStore | undefined;
  const open = hostStoreOpener(env);
  const app = createAdminApp(
    {
      agentRunner: hostAgentRunnerOpener(env, (line) => console.error(line)),
      open: async () => {
        built = await open();
        return built;
      },
      readStdin: () => Bun.stdin.stream(),
    },
    shutdownTimeoutFor(handle.argv),
  );
  try {
    return await app.run({ process: handle });
  } finally {
    await built?.close();
  }
}
