/**
 * The filesystem edge of `store export` and `store import`: the Machine port
 * reads and writes transfer documents through these, so a command never
 * touches a file itself.
 */
import { randomUUID } from 'node:crypto';
import {
  closeSync,
  existsSync,
  fstatSync,
  fsyncSync,
  linkSync,
  lstatSync,
  openSync,
  readSync,
  rmSync,
  statSync,
  writeSync,
} from 'node:fs';
import { basename, dirname } from 'node:path';
import { setImmediate } from 'node:timers/promises';

import type { DocumentRead, ExportedStore, ExportWrite } from './machine';

/** The `code` of a Node filesystem error, or undefined for anything else. */
function errnoCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code: unknown = error.code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

/** The errors a hard link fails with on a volume that has none. */
const LINK_UNSUPPORTED = new Set(['ENOSYS', 'ENOTSUP', 'EOPNOTSUPP', 'EPERM']);

/**
 * The document at `file`, opened as a stream of its bytes (MMR-953) so a large
 * board is never read whole, or the reason it cannot be read.
 */
export function readDocumentFile(file: string): Promise<DocumentRead> {
  if (!existsSync(file)) {
    return Promise.resolve({ kind: 'refused', reason: 'missing' });
  }
  // A directory passes the existence check and then fails as a raw runtime
  // error on the read, which names neither the verb nor the reason.
  if (statSync(file).isDirectory()) {
    return Promise.resolve({ kind: 'refused', reason: 'not-a-file' });
  }
  return Promise.resolve({ kind: 'stream', stream: Bun.file(file).stream() });
}

/**
 * Fill `file` chunk by chunk through `fill` (MMR-927), so that the path either
 * does not exist or holds a whole document, short of a kill during the
 * fallback copy below. The chunks go to an exclusively
 * created `<target name>.<id>.partial` file beside it (the target's name cut
 * to 160 bytes of whole characters, so the temporary name stays within the
 * filesystem's 255-byte limit), which is synced and then linked into place: the link is atomic and
 * fails on a taken path, so a file that appears while the export runs is
 * refused, never overwritten. On a volume without hard links it is copied
 * instead into a target created exclusively ({@link copyExclusive}), which is
 * never overwritten either but is not atomic. The run's `signal` is checked once
 * more after the sync, so an interrupt that lands after the last chunk
 * publishes nothing. A fill that throws, an interrupt, or a refused link
 * removes only the `.partial` file, an interrupt at once. So only a killed
 * process can leave that file, and only a kill during the fallback copy can
 * leave a truncated file at the backup's name.
 */
export async function writeDocumentFile(
  file: string,
  fill: (write: ExportWrite) => Promise<ExportedStore>,
  signal?: AbortSignal,
): Promise<ExportedStore | 'exists'> {
  // Without leading dots, so the file is never hidden; `export` when no whole
  // character of the name fits.
  const name = prefixWithin(basename(file).replace(/^\.+/u, ''), 160) || 'export';
  // Not `join`: it would collapse a `link/..` the OS resolves through the link.
  const partial = `${dirname(file)}/${name}.${randomUUID().slice(0, 8)}.partial`;
  const descriptor = openSync(partial, 'wx');
  let open = true;
  // An abort publishes nothing, so the file can go at once: a run that cannot
  // stop within Loom's shutdown grace is killed before the `finally` runs.
  const discard = (): void => {
    rmSync(partial, { force: true });
  };
  signal?.addEventListener('abort', discard, { once: true });
  try {
    const exported = await fill((chunk) => {
      writeAll(descriptor, Buffer.from(chunk));
    });
    fsyncSync(descriptor);
    open = false;
    closeSync(descriptor);
    // The sync blocks the event loop; let an interrupt that arrived meanwhile land.
    await setImmediate();
    signal?.throwIfAborted();
    try {
      linkSync(partial, file);
    } catch (error) {
      const code = errnoCode(error);
      if (code === 'EEXIST') {
        return 'exists';
      }
      if (code === undefined || !LINK_UNSUPPORTED.has(code)) {
        throw error;
      }
      // No hard links on this volume (exFAT, some network filesystems).
      if ((await copyExclusive(partial, file, signal)) === 'exists') {
        return 'exists';
      }
    }
    return exported;
  } finally {
    signal?.removeEventListener('abort', discard);
    if (open) {
      closeSync(descriptor);
    }
    discard();
  }
}

/** How much of the document the fallback copy moves between interrupt checks. */
const COPY_CHUNK = 1024 * 1024;

/**
 * Copy `from` into `to`, created exclusively (MMR-927): the publication of a
 * volume without hard links. A taken path is refused and never overwritten,
 * the copy yields and checks `signal` between chunks so an interrupt lands
 * promptly, and the target is synced before it counts as written. A copy that
 * does not finish removes the target it created. It is not atomic: a reader can
 * see the target while it fills, and a kill during it leaves a truncated one.
 */
async function copyExclusive(
  from: string,
  to: string,
  signal?: AbortSignal,
): Promise<'copied' | 'exists'> {
  // The source first, so a failure to open it creates nothing at `to`.
  const source = openSync(from, 'r');
  let target: number;
  try {
    target = openSync(to, 'wx');
  } catch (error) {
    closeSync(source);
    if (errnoCode(error) === 'EEXIST') {
      return 'exists';
    }
    throw error;
  }
  let copied = false;
  try {
    const buffer = Buffer.allocUnsafe(COPY_CHUNK);
    for (;;) {
      await setImmediate();
      signal?.throwIfAborted();
      const read = readSync(source, buffer, 0, COPY_CHUNK, null);
      if (read === 0) {
        break;
      }
      writeAll(target, buffer.subarray(0, read));
    }
    fsyncSync(target);
    // The sync blocks the event loop; let an interrupt that arrived meanwhile land.
    await setImmediate();
    signal?.throwIfAborted();
    copied = true;
    return 'copied';
  } finally {
    if (!copied) {
      removeIfOwn(to, target);
    }
    closeSync(source);
    closeSync(target);
  }
}

/**
 * Remove `path` only while it is still the file open at `descriptor`: the copy
 * yields between chunks, so another process may have put its own file there.
 * Best effort: the check and the removal are two steps, so a file put there
 * between them would still be removed.
 */
function removeIfOwn(path: string, descriptor: number): void {
  const own = fstatSync(descriptor);
  const current = lstatSync(path, { throwIfNoEntry: false });
  if (current !== undefined && current.ino === own.ino && current.dev === own.dev) {
    rmSync(path, { force: true });
  }
}

/** The start of `name` in whole characters, within `bytes` of UTF-8. */
function prefixWithin(name: string, bytes: number): string {
  let kept = '';
  for (const { segment } of new Intl.Segmenter().segment(name)) {
    if (Buffer.byteLength(kept + segment) > bytes) {
      break;
    }
    kept += segment;
  }
  return kept;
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
