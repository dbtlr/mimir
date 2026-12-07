/**
 * The filesystem edge of `store export` and `store import`: the Machine port
 * reads and writes transfer documents through these, so a command never
 * touches a file itself.
 */
import { randomUUID } from 'node:crypto';
import {
  closeSync,
  existsSync,
  fsyncSync,
  linkSync,
  openSync,
  rmSync,
  statSync,
  writeSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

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
 * Fill `file` chunk by chunk through `fill` (MMR-927), so that the path either
 * does not exist or holds a whole document. The chunks go to an exclusively
 * created `.mimir-export-<id>.partial` file beside it, whose short name does
 * not grow with the target's, which is synced and then linked into place: the
 * link is atomic and fails on a taken path, so a file that appears while the
 * export runs is refused, never overwritten. A fill that throws, or a refused
 * link, removes only the `.partial` file; a killed process can leave that
 * file, never a half-written one at the backup's name.
 */
export async function writeDocumentFile(
  file: string,
  fill: (write: ExportWrite) => Promise<ExportedStore>,
): Promise<ExportedStore | 'exists'> {
  const partial = join(dirname(file), `.mimir-export-${randomUUID().slice(0, 8)}.partial`);
  const descriptor = openSync(partial, 'wx');
  let open = true;
  try {
    const exported = await fill((chunk) => {
      writeAll(descriptor, Buffer.from(chunk));
    });
    fsyncSync(descriptor);
    open = false;
    closeSync(descriptor);
    try {
      linkSync(partial, file);
    } catch (error) {
      if (errnoCode(error) === 'EEXIST') {
        return 'exists';
      }
      throw error;
    }
    return exported;
  } finally {
    if (open) {
      closeSync(descriptor);
    }
    rmSync(partial, { force: true });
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
