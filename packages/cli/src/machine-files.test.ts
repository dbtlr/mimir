import { afterAll, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
// so the file exists before the export has finished.

test('a document file holds every chunk written, in order, and the fill’s summary', async () => {
  const file = join(DIR, 'whole.json');
  const written = await writeDocumentFile(file, async (write) => {
    await write('{\n  "a": "é",\n');
    await write('  "b": 1\n}\n');
    return SUMMARY;
  });
  expect(written).toEqual(SUMMARY);
  expect(readFileSync(file, 'utf8')).toBe('{\n  "a": "é",\n  "b": 1\n}\n');
});

test('an export that fails partway leaves no file where the backup would stand', async () => {
  const file = join(DIR, 'partial.json');
  const failing = writeDocumentFile(file, async (write) => {
    await write('{\n  "annotations": [\n');
    throw new Error('the snapshot was lost');
  });
  expect(failing).rejects.toThrow('the snapshot was lost');
  await failing.catch(() => undefined);
  expect(existsSync(file)).toBe(false);
});

test('a taken path is refused before the export runs, and the file is untouched', async () => {
  const file = join(DIR, 'taken.json');
  writeFileSync(file, 'a backup that must survive');
  let ran = false;
  const written = await writeDocumentFile(file, () => {
    ran = true;
    return Promise.resolve(SUMMARY);
  });
  expect(written).toBe('exists');
  expect(ran).toBe(false);
  expect(readFileSync(file, 'utf8')).toBe('a backup that must survive');
});
