import { afterAll, beforeAll, expect, test } from 'bun:test';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Writable } from 'node:stream';

import { Application, Command } from '@loomcli/core';
import { format } from '@loomcli/plugins/format';
import { help } from '@loomcli/plugins/help';
import { mockProcess } from '@loomcli/testing';
import { writeExportedDocument } from '@mimir/core';
import type { Store, StoreExportStream } from '@mimir/core';
import { parseJson } from '@mimir/helpers';

import { failures } from '../failures';
import type { StoreTransfer } from '../machine';
import { documentExists, readDocumentFile, writeDocumentFile } from '../machine-files';
import { parityBoard } from '../testing/fixture';
import type { ParityBoard } from '../testing/fixture';
import { runArgv } from '../testing/run';
import { VERSION } from '../version';
import { exportCommand } from './store';

let board: ParityBoard;
beforeAll(async () => {
  board = await parityBoard();
});
afterAll(async () => {
  await board.close();
});

/** The transfer commands over `store`, as `mimir-host` mounts them over the host's. */
function transferApp(store: Store) {
  const transfer: StoreTransfer = {
    documentExists,
    export: (write) => writeExportedDocument(store, write),
    import: () => Promise.reject(new Error('not used')),
    readDocument: readDocumentFile,
    writeDocument: writeDocumentFile,
  };
  return new Application('mimir', {
    description: 'Carry a transfer document.',
    plugins: [failures(), help(), format({ short: 'f' })],
    version: VERSION,
  }).command(
    new Command('store', { description: 'The transfer commands.' }).command(
      exportCommand(transfer),
    ),
  );
}

/** DEL and C1 controls, among them a CSI introducer and a control-string start that would swallow what follows. */
const TITLE = 'a\u0085b\u009Bxyz123m tail\u0090 kept \u007F end';

test.each(['json', 'records'])(
  'store export - prints a document whose data survives terminal controls (%s)',
  async (view) => {
    const created = await runArgv(board.app(), [
      'create',
      'task',
      TITLE,
      '--parent',
      'MMR-2',
      '-f',
      'ids',
    ]);
    expect(created.exitCode).toBe(0);
    const id = created.stdout.trim();
    const run = await runArgv(transferApp(board.store), ['store', 'export', '-', '-f', view]);
    expect(run.exitCode).toBe(0);
    expect(run.stdout).not.toMatch(/[\u007F-\u009F]/u);
    const document = parseJson<{ nodes: { id: string; title: string }[] }>(run.stdout);
    expect(document.nodes.find((node) => node.id === id)?.title).toBe(TITLE);
  },
);

/**
 * A new CLI over the board whose store runs `observe` around each export's
 * read, and the promise of the last read, which settles once its snapshot has.
 */
function observedApp(observe: (read: () => Promise<unknown>) => Promise<unknown>) {
  const reads: { last?: Promise<unknown> } = {};
  const store = new Proxy(board.store, {
    get(target, property) {
      if (property === 'readExport') {
        return <T>(read: (stream: StoreExportStream) => Promise<T>) => {
          const reading = observe(() => target.readExport(read));
          reads.last = reading;
          return reading;
        };
      }
      const value: unknown = Reflect.get(target, property);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return { app: transferApp(store), reads };
}

// An interrupt aborts the action's signal (MMR-927): the export stops at its
// next chunk, and the file export removes what it had written. The abort comes
// from the event loop once the export has started, as a signal handler's does;
// on SQLite the export reaches the loop only where it yields for one. It is
// queued before the export's first yield, so it lands on the first chunk.
test('store export <file> interrupted partway leaves no file', async () => {
  const file = join(board.dir, 'interrupted.json');
  const controller = new AbortController();
  const { app, reads } = observedApp((read) => {
    setImmediate(() => {
      controller.abort();
    });
    return read();
  });
  const run = await runArgv(app, ['store', 'export', file], { signal: controller.signal });
  // The read itself stopped at a chunk: the check before the link would also
  // keep the file away, but only after the whole export had run.
  const [read] = await Promise.allSettled([reads.last]);
  expect(read?.status).toBe('rejected');
  expect(run.exitCode).not.toBe(0);
  expect(run.stdout).toBe('');
  expect(
    readdirSync(board.dir).filter(
      (name) => name.startsWith('interrupted.json') || name.endsWith('.partial'),
    ),
  ).toEqual([]);
});

// The same interrupt on `-`: on SQLite the stream reaches the event loop only
// where the export yields for it, so without the per-chunk yield the whole
// document would be written before the abort landed (MMR-927).
test('store export - interrupted stops before the document is written', async () => {
  const controller = new AbortController();
  const { app, reads } = observedApp((read) => {
    setImmediate(() => {
      controller.abort();
    });
    return read();
  });
  const run = await runArgv(app, ['store', 'export', '-'], { signal: controller.signal });
  await Promise.allSettled([reads.last]);
  expect(run.exitCode).not.toBe(0);
  expect(run.stdout).toBe('');
});

// Loom stops reading rows after a failed stdout write and ends the sequence
// without waiting for it (MMR-927); the command must not settle before the
// store's snapshot has, or the caller's close races the rollback.
test('store export - settles only after the snapshot, when stdout fails', async () => {
  let open = false;
  const { app } = observedApp(async (read) => {
    open = true;
    try {
      return await read();
    } finally {
      // A rollback takes time; the run must outlast it.
      await Bun.sleep(20);
      open = false;
    }
  });
  const stdout = new Writable({
    // Node's stream contract: the write settles by calling its third argument.
    write(_chunk, _encoding, settle: (error: Error) => void) {
      settle(Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }));
    },
  });
  // The mock keeps the run's exit code to itself, where Loom's processHandle
  // would set the test runner's own; it takes no stdout, so the failing one
  // replaces its recorder.
  const mock = mockProcess({ argv: ['store', 'export', '-'], env: { TERM: 'xterm-256color' } });
  await app.run({ process: { ...mock, stdout } });
  expect(open).toBe(false);
});
