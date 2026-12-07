import { afterAll, expect, spyOn, test } from 'bun:test';
// The namespace, not the default export, is what the module under test's named
// `linkSync` import is bound to, so only a spy on it reaches that call.
// oxlint-disable-next-line import/no-namespace
import * as fs from 'node:fs';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { ExportedStore } from './machine';
import { writeDocumentFile } from './machine-files';

const DIR = mkdtempSync(join(tmpdir(), 'mimir-machine-files-'));
afterAll(() => {
  rmSync(DIR, { force: true, recursive: true });
});

const SUMMARY: ExportedStore = {
  counts: { artifacts: 0, nodes: 0, projects: 1, scratchpads: 0, seeds: 0 },
  exportedAt: '2026-01-01T00:00:00.000Z',
  schemaVersion: 17,
};

// `store export <file>` writes the document as the store streams it (MMR-927),
// into a temporary `<target>.<id>.partial` file beside it that is moved
// into place only when whole.

/** The temporary files left in the scratch directory. */
const partials = (): string[] => readdirSync(DIR).filter((name) => name.endsWith('.partial'));

test('a document file holds every chunk written, in order, and the fill’s summary', async () => {
  const file = join(DIR, 'whole.json');
  const written = await writeDocumentFile(file, async (write) => {
    await write('{\n  "a": "é",\n');
    await write('  "b": 1\n}\n');
    return SUMMARY;
  });
  expect(written).toEqual(SUMMARY);
  expect(readFileSync(file, 'utf8')).toBe('{\n  "a": "é",\n  "b": 1\n}\n');
  expect(partials()).toEqual([]);
});

// The temporary name does not grow with the target's, so any name the
// filesystem admits (255 bytes on most) can be exported to.
test('a target with a long name is written', async () => {
  const file = join(DIR, `${'b'.repeat(235)}.json`);
  const written = await writeDocumentFile(file, async (write) => {
    await write('{}\n');
    return SUMMARY;
  });
  expect(written).toEqual(SUMMARY);
  expect(readFileSync(file, 'utf8')).toBe('{}\n');
  expect(partials()).toEqual([]);
});

test('an export that fails partway leaves no file where the backup would stand', async () => {
  const file = join(DIR, 'partial.json');
  let failure: unknown;
  try {
    await writeDocumentFile(file, async (write) => {
      await write('{\n  "annotations": [\n');
      throw new Error('the snapshot was lost');
    });
  } catch (error) {
    failure = error;
  }
  expect(failure).toMatchObject({ message: 'the snapshot was lost' });
  expect(existsSync(file)).toBe(false);
  expect(partials()).toEqual([]);
});

test('a path taken while the export runs is refused, untouched, and the temporary file removed', async () => {
  const file = join(DIR, 'raced.json');
  const written = await writeDocumentFile(file, async (write) => {
    await write('{\n  "a": 1\n}\n');
    writeFileSync(file, 'a backup that appeared meanwhile');
    return SUMMARY;
  });
  expect(written).toBe('exists');
  expect(readFileSync(file, 'utf8')).toBe('a backup that appeared meanwhile');
  expect(partials()).toEqual([]);
});

// The sync before the link blocks the event loop, so an interrupt can land
// after the last chunk; it must still publish nothing (MMR-927).
test('an interrupt that lands after the last chunk leaves no file and no temporary file', async () => {
  const file = join(DIR, 'late.json');
  const controller = new AbortController();
  let failure: unknown;
  try {
    await writeDocumentFile(
      file,
      async (write) => {
        await write('{\n  "a": 1\n}\n');
        // Queued now, it lands at the writer's own yield after the sync.
        setImmediate(() => {
          controller.abort();
        });
        return SUMMARY;
      },
      controller.signal,
    );
  } catch (error) {
    failure = error;
  }
  expect(failure).toMatchObject({ name: 'AbortError' });
  expect(existsSync(file)).toBe(false);
  expect(partials()).toEqual([]);
});

// A killed export leaves its temporary file: it is visible to a plain `ls`,
// and its name says which backup it belonged to.
test('the temporary file is visible and carries the start of the target name', async () => {
  const file = join(DIR, 'named-backup.json');
  let seen: string[] = [];
  await writeDocumentFile(file, async (write) => {
    await write('{}\n');
    seen = partials();
    return SUMMARY;
  });
  expect(seen).toHaveLength(1);
  expect(seen[0]).toMatch(/^named-backup\.json\.[0-9a-f]{8}\.partial$/);
});

// A read blocked on the store (a locked Postgres table) cannot reach the next
// chunk's check before Loom's shutdown grace ends the process, so an abort
// removes the temporary file at once rather than in the writer's `finally`.
test('an abort while the export is blocked removes the temporary file at once', async () => {
  const file = join(DIR, 'blocked.json');
  const controller = new AbortController();
  const { promise: released, resolve: release } = Promise.withResolvers<void>();
  const { promise: aborted, resolve: abortSeen } = Promise.withResolvers<string[]>();
  const writing = writeDocumentFile(
    file,
    async (write) => {
      await write('{\n');
      controller.abort();
      abortSeen(partials());
      await released;
      return SUMMARY;
    },
    controller.signal,
  );
  // Checked while the export is still blocked, before the writer's `finally`.
  expect(await aborted).toEqual([]);
  release();
  let failure: unknown;
  try {
    await writing;
  } catch (error) {
    failure = error;
  }
  expect(failure).toMatchObject({ name: 'AbortError' });
  expect(existsSync(file)).toBe(false);
  expect(partials()).toEqual([]);
});

test('a dot-led target still gets a visible temporary file', async () => {
  const file = join(DIR, '.hidden-backup.json');
  let seen: string[] = [];
  await writeDocumentFile(file, async (write) => {
    await write('{}\n');
    seen = partials();
    return SUMMARY;
  });
  expect(seen).toHaveLength(1);
  expect(seen[0]).toMatch(/^hidden-backup\.json\.[0-9a-f]{8}\.partial$/);
});

// exFAT and some network filesystems have no hard links, so the link fails
// with an errno that is not EEXIST; the whole file is copied into place.
test('a volume without hard links still gets the whole document, and a taken path is refused', async () => {
  const unsupported = spyOn(fs, 'linkSync').mockImplementation(() => {
    throw Object.assign(new Error('operation not permitted'), { code: 'EPERM' });
  });
  try {
    const file = join(DIR, 'no-links.json');
    const written = await writeDocumentFile(file, async (write) => {
      await write('{\n  "a": "é",\n');
      await write('  "b": 1\n}\n');
      return SUMMARY;
    });
    expect(written).toEqual(SUMMARY);
    expect(readFileSync(file, 'utf8')).toBe('{\n  "a": "é",\n  "b": 1\n}\n');
    expect(partials()).toEqual([]);

    const taken = join(DIR, 'no-links-raced.json');
    const refused = await writeDocumentFile(taken, async (write) => {
      await write('{}\n');
      writeFileSync(taken, 'a backup that appeared meanwhile');
      return SUMMARY;
    });
    expect(refused).toBe('exists');
    expect(readFileSync(taken, 'utf8')).toBe('a backup that appeared meanwhile');
    expect(partials()).toEqual([]);
    expect(unsupported).toHaveBeenCalledTimes(2);
  } finally {
    unsupported.mockRestore();
  }
});

// The fallback has no check-then-write gap: a target another process creates
// after the link fails, just before the copy, is refused and left whole.
test('on a volume without hard links, a target created just before the copy is never overwritten', async () => {
  const file = join(DIR, 'no-links-gap.json');
  const unsupported = spyOn(fs, 'linkSync').mockImplementation(() => {
    writeFileSync(file, 'a backup another process wrote');
    throw Object.assign(new Error('operation not permitted'), { code: 'EPERM' });
  });
  try {
    const written = await writeDocumentFile(file, async (write) => {
      await write('{}\n');
      return SUMMARY;
    });
    expect(written).toBe('exists');
    expect(readFileSync(file, 'utf8')).toBe('a backup another process wrote');
    expect(partials()).toEqual([]);
  } finally {
    unsupported.mockRestore();
  }
});

// The fallback copy checks the run's signal between chunks, so an interrupt
// during it lands promptly and removes the target it had started (MMR-927).
test('an interrupt during the fallback copy leaves no target and no temporary file', async () => {
  const file = join(DIR, 'no-links-interrupted.json');
  const controller = new AbortController();
  const unsupported = spyOn(fs, 'linkSync').mockImplementation(() => {
    // Queued now, it lands at the copy's first yield.
    setImmediate(() => {
      controller.abort();
    });
    throw Object.assign(new Error('operation not permitted'), { code: 'EPERM' });
  });
  try {
    let failure: unknown;
    try {
      await writeDocumentFile(
        file,
        async (write) => {
          await write('{}\n');
          return SUMMARY;
        },
        controller.signal,
      );
    } catch (error) {
      failure = error;
    }
    expect(failure).toMatchObject({ name: 'AbortError' });
    expect(existsSync(file)).toBe(false);
    expect(partials()).toEqual([]);
  } finally {
    unsupported.mockRestore();
  }
});

/** Makes the next hard link fail as on a volume without hard links. */
function noHardLinks(then?: () => void) {
  return spyOn(fs, 'linkSync').mockImplementation(() => {
    then?.();
    throw Object.assign(new Error('operation not permitted'), { code: 'EPERM' });
  });
}

// kody-12: an interrupt during the copy's final sync must still publish nothing.
test('an interrupt during the fallback copy’s sync leaves no target', async () => {
  const file = join(DIR, 'no-links-sync.json');
  const controller = new AbortController();
  const unsupported = noHardLinks();
  const realSync = fs.fsyncSync;
  let syncs = 0;
  const sync = spyOn(fs, 'fsyncSync').mockImplementation((descriptor) => {
    realSync(descriptor);
    syncs += 1;
    // The first sync is the `.partial`'s, the second the copied target's.
    if (syncs === 2) {
      controller.abort();
    }
  });
  try {
    let failure: unknown;
    try {
      await writeDocumentFile(
        file,
        async (write) => {
          await write('{}\n');
          return SUMMARY;
        },
        controller.signal,
      );
    } catch (error) {
      failure = error;
    }
    expect(failure).toMatchObject({ name: 'AbortError' });
    expect(existsSync(file)).toBe(false);
    expect(partials()).toEqual([]);
  } finally {
    sync.mockRestore();
    unsupported.mockRestore();
  }
});

// kody-11: the copy yields between chunks, so another process may put its own
// file at the target meanwhile; an abort then removes only the copy's own.
test('an aborted fallback copy never removes a file another process put at the target', async () => {
  const file = join(DIR, 'no-links-replaced.json');
  const controller = new AbortController();
  const unsupported = noHardLinks(() => {
    // Lands at the copy's first yield, after it has created the target.
    setImmediate(() => {
      const theirs = join(DIR, 'theirs.tmp');
      writeFileSync(theirs, 'another process’s backup');
      fs.renameSync(theirs, file);
      controller.abort();
    });
  });
  try {
    let failure: unknown;
    try {
      await writeDocumentFile(
        file,
        async (write) => {
          await write('{}\n');
          return SUMMARY;
        },
        controller.signal,
      );
    } catch (error) {
      failure = error;
    }
    expect(failure).toMatchObject({ name: 'AbortError' });
    expect(readFileSync(file, 'utf8')).toBe('another process’s backup');
    expect(partials()).toEqual([]);
  } finally {
    unsupported.mockRestore();
  }
});

// kody-10: a source that cannot be opened must not leave an empty target.
test('a fallback copy whose source cannot be opened creates no target', async () => {
  const file = join(DIR, 'no-links-unreadable.json');
  const unsupported = noHardLinks();
  const realOpen = fs.openSync;
  const open = spyOn(fs, 'openSync').mockImplementation(
    (path: fs.PathLike, flags: fs.OpenMode, mode?: fs.Mode | null) => {
      if (flags === 'r' && String(path).endsWith('.partial')) {
        throw Object.assign(new Error('input/output error'), { code: 'EIO' });
      }
      return realOpen(path, flags, mode);
    },
  );
  try {
    let failure: unknown;
    try {
      await writeDocumentFile(file, async (write) => {
        await write('{}\n');
        return SUMMARY;
      });
    } catch (error) {
      failure = error;
    }
    expect(failure).toMatchObject({ code: 'EIO' });
    expect(existsSync(file)).toBe(false);
    expect(partials()).toEqual([]);
  } finally {
    open.mockRestore();
    unsupported.mockRestore();
  }
});
