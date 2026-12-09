/**
 * The `store` command family (ADR 0030, ADR 0032): the machinery noun for the
 * store itself. `export` and `import` carry the store's stored facts across a
 * backend or a machine (MMR-380) as a transfer document, such as a CLI's SQLite
 * export imported into a host on Postgres. Both act through the machine port,
 * never the Engine.
 */
import { setImmediate } from 'node:timers/promises';

import { Command } from '@loomcli/core';
import type { RowView } from '@loomcli/core';
import { helpCommand } from '@loomcli/plugins/help/extension';

import { defaultFormat } from '../default-format';
import { MimirUsageError } from '../failures';
import { STREAM } from '../machine';
import type {
  DocumentStream,
  ExportedStore,
  ExportWrite,
  ImportReport,
  StoreTransfer,
} from '../machine';
import type { Ports } from '../ports';
import { pulled } from '../pulled';
import { proseViews } from '../render/machine';
import { countLine, okLine, presentationOf } from '../render/presentation';
import type { Presentation } from '../render/presentation';
import { documentText } from '../render/views';

/** The value every `store` verb reports: its prose is built from the invocation's styling. */
type Reported<Report> = { presentation: Presentation; report: Report };

// ---------------------------------------------------------------------------
// export
// ---------------------------------------------------------------------------

/** The refusal for an export path that is already taken. */
function alreadyExists(file: string): MimirUsageError {
  return new MimirUsageError(
    `store export: ${file} already exists`,
    'export refuses to overwrite a backup — remove or rename the file, or name another path',
  );
}

/** A run of the document's text on stdout, or the summary of the file it was written to. */
type ExportRow = ExportChunk | ExportFile;
type ExportChunk = { kind: 'chunk'; text: string };
type ExportFile = {
  kind: 'file';
  presentation: Presentation;
  path: string;
  exported: ExportedStore;
};

function exportProse(value: Readonly<ExportFile>): string {
  const { counts } = value.exported;
  const parts = [
    countLine(counts.projects, 'project'),
    countLine(counts.nodes, 'node'),
    countLine(counts.artifacts, 'artifact'),
    countLine(counts.seeds, 'seed'),
    countLine(counts.scratchpads, 'scratchpad'),
  ];
  return okLine(value.presentation, `store: exported ${parts.join(', ')} to ${value.path}`);
}

function exportSummary(value: Readonly<ExportFile>): unknown {
  const { counts, exportedAt, schemaVersion } = value.exported;
  return { ...counts, exported_at: exportedAt, path: value.path, schema_version: schemaVersion };
}

const fileViews = proseViews<ExportFile>(exportProse, { compact: true, json: exportSummary });

/**
 * One format's view, fed a row at a time (MMR-927). On stdout the document is
 * the output under every format: each chunk is written as it is read, with its
 * terminal controls escaped to the same JSON characters, so the whole is the
 * file's bytes. A file export is one row, that format's summary of the file.
 */
function exportView(format: keyof typeof fileViews): RowView<ExportRow> {
  const file = fileViews[format];
  return {
    ...(file.mediaType === undefined ? {} : { mediaType: file.mediaType }),
    row: (row, _index, context) =>
      row.kind === 'chunk' ? documentText(row.text, context) : file.render(row, context),
  };
}

const exportViews = {
  ids: exportView('ids'),
  json: exportView('json'),
  jsonl: exportView('jsonl'),
  records: exportView('records'),
  table: exportView('table'),
};

/**
 * `write`, stopped by the run's interrupt before each chunk (MMR-927). The
 * chunk first yields to the event loop: on SQLite the export is synchronous
 * reads, synchronous file writes, and promises that settle at once, so without
 * the yield the signal handler that raises the abort cannot run until the
 * whole export is written.
 */
function interruptible(signal: AbortSignal, write: ExportWrite): ExportWrite {
  return async (chunk) => {
    await setImmediate();
    signal.throwIfAborted();
    await write(chunk);
  };
}

/**
 * Write the whole store as a transfer document, streamed as the store reads it
 * so no copy of the whole board is held (MMR-927). The file is refused when it
 * already exists rather than overwritten: the one thing a backup command must
 * never do is destroy the backup taken before it, and an export that fails
 * or is interrupted leaves no file. On `-` the document is the output, with no
 * summary in any format, or the pipe would carry two documents. `mimir-host` mounts it
 * over the host's store.
 */
export function exportCommand(transfer: StoreTransfer) {
  return new Command('export', {
    description:
      'Write the whole store as a transfer document. Refuses to overwrite an existing file. Prints prose on a terminal and json when piped.',
    extensions: [
      defaultFormat({ piped: 'json', terminal: 'records' }),
      helpCommand({
        examples: [
          { command: 'store export backup.json', note: 'write a backup file' },
          { command: 'store export -', note: 'write the document to stdout' },
        ],
      }),
    ],
  })
    .argument('file', { description: 'The file to write, or - for stdout.', required: true })
    .rows<ExportRow>({ views: exportViews })
    .views({ records: exportViews.records }, { default: 'records' })
    .action(async ({ args, host, out, signal }) => {
      const file = args.file;
      if (file === STREAM) {
        const rows = pulled<ExportRow>((push) =>
          transfer.export(interruptible(signal, (text) => push({ kind: 'chunk', text }))),
        );
        try {
          await out.results(rows);
        } finally {
          // Loom ends a stopped sequence without waiting for it; the store's
          // snapshot must unwind before the command settles.
          await rows.return(undefined);
        }
        return;
      }
      // Refuses a taken path before a long export rather than after it.
      if (transfer.documentExists(file)) {
        throw alreadyExists(file);
      }
      // The link into place is exclusive, not the check above alone: a file
      // created while the export runs must still be refused.
      const exported = await transfer.writeDocument(
        file,
        (write) => transfer.export(interruptible(signal, write)),
        signal,
      );
      if (exported === 'exists') {
        throw alreadyExists(file);
      }
      await out.results([
        { exported, kind: 'file', path: file, presentation: presentationOf(host, false) },
      ]);
    });
}

// ---------------------------------------------------------------------------
// import
// ---------------------------------------------------------------------------

/** Open the document at `file` (`-` is stdin) as a stream, refusing a path that holds none. */
async function openDocument(transfer: StoreTransfer, file: string): Promise<DocumentStream> {
  const read = await transfer.readDocument(file);
  if (read.kind === 'refused') {
    throw read.reason === 'missing'
      ? new MimirUsageError(`store import: ${file} doesn't exist`)
      : new MimirUsageError(
          `store import: ${file} is not a file`,
          'pass the transfer document itself, or - to read it from stdin',
        );
  }
  return read.stream;
}

/**
 * Stream the document at `file` into the store (MMR-953). The store reads it
 * and decides whether it is JSON and a transfer document at all; this names
 * the file in those two refusals, and `program` the command that writes one.
 */
async function importDocument(
  transfer: StoreTransfer,
  file: string,
  flags: { apply: boolean; resume: boolean },
  program: string,
): Promise<ImportReport> {
  const outcome = await transfer.import(await openDocument(transfer, file), flags);
  if (outcome.kind === 'imported') {
    return outcome.report;
  }
  const source = file === STREAM ? 'stdin' : file;
  throw outcome.reason === 'invalid-json'
    ? new MimirUsageError(`store import: ${source} isn't valid JSON`)
    : new MimirUsageError(
        `store import: ${source} isn't a store export document (no numeric schema_version)`,
        `write one with '${program} store export <file>'`,
      );
}

/** A one-line human summary of an import run, or of the apply a preview declined. */
function describeImport(report: ImportReport): string {
  if (report.applied) {
    return `store: imported ${String(report.created)}, skipped ${String(report.skipped)} (${report.mode})`;
  }
  return `store: import preview — would create ${String(report.created)}, skip ${String(report.skipped)} (${report.mode}); run again with --apply to write`;
}

const importViews = proseViews(
  ({ presentation, report }: Readonly<Reported<ImportReport>>) =>
    okLine(presentation, describeImport(report)),
  { compact: true, json: ({ report }) => report },
);

/**
 * Import is a preview by default, since it writes another store's identities
 * into this one. `program` is the command a refusal tells the operator to
 * export with; `mimir-host` mounts it over the host's store.
 */
export function importCommand(transfer: StoreTransfer, program = 'mimir') {
  return new Command('import', {
    description:
      'Read a transfer document into the store. A preview unless --apply is given. Prints prose on a terminal and json when piped.',
    extensions: [
      defaultFormat({ piped: 'json', terminal: 'records' }),
      helpCommand({
        examples: [
          { command: 'store import backup.json', note: 'preview what an import would do' },
          { command: 'store import backup.json --apply', note: 'write it' },
          { command: 'store import backup.json --apply --resume', note: 're-run a partial import' },
        ],
      }),
    ],
  })
    .argument('file', { description: 'The document to read, or - for stdin.', required: true })
    .option('apply', { description: 'Write the import instead of previewing it.', type: 'boolean' })
    .option('resume', {
      description: 'Re-run a partial import, skipping what is already identical.',
      type: 'boolean',
    })
    .result<Reported<ImportReport>>({ views: importViews })
    .views({ records: importViews.records }, { default: 'records' })
    .action(async ({ args, host, options, out }) => {
      const report = await importDocument(
        transfer,
        args.file,
        { apply: options.apply, resume: options.resume },
        program,
      );
      await out.results({ presentation: presentationOf(host, false), report });
    });
}

export function storeCommand(ports: Ports) {
  return new Command('store', {
    description: 'Operate on the store itself: export it or import a document.',
  })
    .command(exportCommand(ports.machine.store))
    .command(importCommand(ports.machine.store));
}
