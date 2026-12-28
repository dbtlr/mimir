import { JSONParser } from '@streamparser/json';
import type { ParsedElementInfo } from '@streamparser/json';

import { MimirError } from './errors';
import { canonicalJson } from './export';
import type { ImportOptions, ImportReport } from './export';
import { renderArtifactRef } from './ids';
import { textFaultOf } from './mutations/stored-text';
import type { Store } from './store';

/**
 * The transfer document read as a stream (MMR-953). A store import reads its
 * document from a file or a pipe chunk by chunk, and never holds the whole
 * text or the artifact bodies of the whole document.
 *
 * Artifact bodies are most of a board's bytes, so the reader hands the bodies
 * one chunk completes to a stager, in one batch, and keeps the rest of the
 * document in memory for validation. The import's memory therefore grows with
 * the board without its artifact bodies, plus the bodies of one chunk and the
 * one still arriving. The document's keys are in canonical order, so
 * `artifacts` arrives second, before `nodes` and `projects`, and
 * `schema_version` near the end: nothing about the document is decided until
 * the whole of it has been read.
 */

/** A transfer document as the bytes a file or a pipe delivers, chunk by chunk. */
export type TransferSource = AsyncIterable<Uint8Array>;

/** One artifact body, under the identity its record names. */
export type StreamedBody = { id: string; content: string };

/** Receives the bodies one chunk of the source completed, before the next chunk is read. */
export type StageBodies = (bodies: readonly StreamedBody[]) => Promise<void>;

/** Why a source holds no transfer document at all. */
export type UnreadableReason = 'invalid-json' | 'not-a-document';

/**
 * The refusal of a source that is not JSON, or JSON that is no transfer
 * document. A transport words it for the file or stream it read, so it carries
 * its reason; the store's own validation refuses everything past this point.
 */
export class UnreadableTransferDocumentError extends MimirError {
  readonly reason: UnreadableReason;

  constructor(reason: UnreadableReason) {
    super(
      'validation',
      reason === 'invalid-json'
        ? "the transfer document isn't valid JSON"
        : "the transfer document isn't a store export document (no numeric schema_version)",
      'a transfer document is what a store export writes',
    );
    this.name = 'UnreadableTransferDocumentError';
    this.reason = reason;
  }
}

/** The bytes of `text`, `chunkBytes` at a time: a document already in hand, as a source. */
export async function* textSource(text: string, chunkBytes = 64 * 1024): TransferSource {
  const bytes = new TextEncoder().encode(text);
  for (let start = 0; start < bytes.length; start += chunkBytes) {
    yield bytes.subarray(start, start + chunkBytes);
  }
}

/** `document` as the file an export writes, read back as a source. */
export function documentSource(document: unknown): TransferSource {
  return textSource(`${canonicalJson(document)}\n`);
}

/** What one store import made of a source: its report, or why it held no document. */
export type SourceImport =
  | { kind: 'imported'; report: ImportReport }
  | { kind: 'unreadable'; reason: UnreadableReason };

/** Import `source` into `store`, with an unreadable source as an outcome rather than a throw. */
export async function importSource(
  store: Pick<Store, 'import'>,
  source: TransferSource,
  opts: ImportOptions,
): Promise<SourceImport> {
  try {
    return { kind: 'imported', report: await store.import(source, opts) };
  } catch (error) {
    if (error instanceof UnreadableTransferDocumentError) {
      return { kind: 'unreadable', reason: error.reason };
    }
    throw error;
  }
}

/** The UTF-8 byte order mark a text read drops, so a streamed read drops it too. */
const BOM = new TextEncoder().encode('\uFEFF');

/** `$.artifacts.N.content` sits under the root, the collection, and the record. */
const BODY_DEPTH = 3;
/** `$.artifacts.N` sits under the root and the collection. */
const RECORD_DEPTH = 2;

/**
 * Read `source` whole and return the document it holds, with each artifact's
 * string body replaced by an empty string and handed to `stage` instead.
 * `stage` runs after each chunk that completed any artifact, so a body waits
 * in memory only until its record closes. A body that is not a string stays on
 * its record, where validation refuses it with the record's other faults.
 *
 * Refuses a source that is not one JSON value, or whose value is not an
 * object with a numeric `schema_version`, with {@link UnreadableTransferDocumentError}.
 * Everything else about the document is left to validation.
 */
export async function readTransferSource(
  source: TransferSource,
  stage: StageBodies,
): Promise<unknown> {
  const parser = new JSONParser({
    paths: ['$', '$.artifacts.*', '$.artifacts.*.content'],
    stringBufferSize: 64 * 1024,
  });
  let root: { value: unknown } | undefined;
  /** The body of the artifact record still open, until the record closes. */
  let open: { record: Record<string, unknown>; body: string } | undefined;
  let ready: StreamedBody[] = [];
  parser.onValue = (info: ParsedElementInfo): void => {
    const { parent, stack, value } = info;
    if (stack.length === 0) {
      root = { value };
    } else if (stack.length === BODY_DEPTH) {
      if (typeof value === 'string' && isObject(parent)) {
        open = { body: value, record: parent };
        parent.content = '';
      }
    } else if (stack.length === RECORD_DEPTH && open !== undefined && open.record === value) {
      const id = artifactId(open.record);
      // A record with no identity is refused by validation; its body has no place.
      if (id !== null) {
        ready.push({ content: open.body, id });
      }
      open = undefined;
    }
  };
  let first = true;
  for await (const chunk of source) {
    const bytes = first && startsWithBom(chunk) ? chunk.subarray(BOM.length) : chunk;
    first = false;
    parsing(() => {
      parser.write(bytes);
    });
    if (ready.length > 0) {
      const bodies = ready;
      ready = [];
      await stage(bodies);
    }
  }
  parsing(() => {
    if (!parser.isEnded) {
      parser.end();
    }
  });
  if (root === undefined) {
    throw new UnreadableTransferDocumentError('invalid-json');
  }
  if (!looksLikeDocument(root.value)) {
    throw new UnreadableTransferDocumentError('not-a-document');
  }
  return root.value;
}

/** Run one parser step, with a parse failure as the refusal of invalid JSON. */
function parsing(step: () => void): void {
  try {
    step();
  } catch {
    // The parser throws its own errors and a decoder's on a malformed UTF-8
    // sequence; either way, the source is not a JSON text.
    throw new UnreadableTransferDocumentError('invalid-json');
  }
}

function startsWithBom(chunk: Uint8Array): boolean {
  return BOM.every((byte, index) => chunk[index] === byte);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The thin shape check: an object carrying a numeric `schema_version`. */
function looksLikeDocument(value: unknown): boolean {
  return isObject(value) && typeof value.schema_version === 'number';
}

/** The identity an artifact record names, or null when its key or sequence is not one. */
function artifactId(record: Record<string, unknown>): string | null {
  const { key, seq } = record;
  return typeof key === 'string' && textFaultOf(key) === undefined && typeof seq === 'number'
    ? renderArtifactRef({ key, seq })
    : null;
}
