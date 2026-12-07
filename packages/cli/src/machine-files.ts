/**
 * The filesystem edge of `store export` and `store import`: the Machine port
 * reads and writes transfer documents through these, so a command never
 * touches a file itself.
 */
import { closeSync, existsSync, openSync, rmSync, statSync, writeSync } from 'node:fs';

import type { DocumentRead, ExportedStore, ExportWrite } from './machine';

/** The `code` of a Node filesystem error, or undefined for anything else. */
function errnoCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code: unknown = error.code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

/** The text of the document at `file`, or the reason it cannot be read. */
export async function readDocumentFile(file: string): Promise<DocumentRead> {
  if (!existsSync(file)) {
    return { kind: 'refused', reason: 'missing' };
  }
  // A directory passes the existence check and then fails as a raw runtime
  // error on the read, which names neither the verb nor the reason.
  if (statSync(file).isDirectory()) {
    return { kind: 'refused', reason: 'not-a-file' };
  }
  return { kind: 'text', text: await Bun.file(file).text() };
}

/**
 * Create `file` and fill it chunk by chunk through `fill` (MMR-927). The create
 * is exclusive (`wx`), so a file that appears between a caller's check and this
 * write is refused, never overwritten. A fill that throws removes the file it
 * started: a half-written backup must not stand where a whole one is expected.
 */
export async function writeDocumentFile(
  file: string,
  fill: (write: ExportWrite) => Promise<ExportedStore>,
): Promise<ExportedStore | 'exists'> {
  let descriptor: number;
  try {
    descriptor = openSync(file, 'wx');
  } catch (error) {
    if (errnoCode(error) === 'EEXIST') {
      return 'exists';
    }
    throw error;
  }
  let open = true;
  try {
    const exported = await fill((chunk) => {
      writeAll(descriptor, Buffer.from(chunk));
    });
    open = false;
    closeSync(descriptor);
    return exported;
  } catch (error) {
    if (open) {
      closeSync(descriptor);
    }
    rmSync(file, { force: true });
    throw error;
  }
}

/** Write every byte of `bytes`: one write call may take only part of them. */
function writeAll(descriptor: number, bytes: Uint8Array): void {
  let offset = 0;
  while (offset < bytes.length) {
    offset += writeSync(descriptor, bytes, offset);
  }
}

/** Whether a file or directory already stands at `file`. */
export const documentExists = (file: string): boolean => existsSync(file);
