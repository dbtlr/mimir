import { expect, test } from 'bun:test';

import { readTransferSource, textSource, UnreadableTransferDocumentError } from './transfer-source';
import type { StreamedBody, TransferSource } from './transfer-source';

/**
 * The streamed read of a transfer document (MMR-953): every record but the
 * artifact bodies is handed back for validation, and each body goes to the
 * stager as the chunks that carry it arrive. How the store stages and inserts
 * those bodies is the store's (`store-conformance.transfer.test.ts`).
 */

/** `text` as a source of `size`-byte chunks, counting how many it has handed out. */
function counted(text: string, size: number): { source: TransferSource; pulled: () => number } {
  let pulled = 0;
  const bytes = new TextEncoder().encode(text);
  async function* chunks(): AsyncGenerator<Uint8Array> {
    for (let start = 0; start < bytes.length; start += size) {
      pulled += 1;
      yield bytes.subarray(start, start + size);
    }
  }
  return { pulled: () => pulled, source: chunks() };
}

/** Stage nothing; the cases that need the bodies collect them. */
const discard = (): Promise<void> => Promise.resolve();

/** Why `source` holds no transfer document, or a failure if it holds one. */
async function unreadable(source: TransferSource): Promise<string> {
  try {
    await readTransferSource(source, discard);
  } catch (error) {
    if (error instanceof UnreadableTransferDocumentError) {
      return error.reason;
    }
    throw error;
  }
  throw new Error('expected the source to be refused, but it was read');
}

const artifact = (seq: number, content: unknown) => ({
  content,
  created_at: '2026-01-01T00:00:00.000Z',
  key: 'MMR',
  seq,
  title: `Artifact ${String(seq)}`,
});

test('a document read in small chunks keeps every record but the artifact bodies, which are staged as they arrive', async () => {
  // Multi-byte characters, so a chunk boundary falls inside one; escapes, so
  // the staged body is the decoded string, not the document's spelling.
  const bodies = [
    'first body é',
    'second "quoted" body\nover two lines',
    `third ${'🜁'.repeat(40)}`,
  ];
  const text = JSON.stringify({
    artifacts: bodies.map((content, index) => artifact(index + 1, content)),
    nodes: [{ id: 'MMR-1' }],
    schema_version: 18,
  });
  const { pulled, source } = counted(text, 7);
  const staged: StreamedBody[] = [];
  let pulledAtFirstStage = 0;
  const root = await readTransferSource(source, (batch) => {
    pulledAtFirstStage ||= pulled();
    staged.push(...batch);
    return Promise.resolve();
  });

  expect(staged).toEqual(
    bodies.map((content, index) => ({ content, id: `MMR-a${String(index + 1)}` })),
  );
  // The first body went to the stager long before the document's end arrived.
  expect(pulledAtFirstStage).toBeLessThan(pulled() / 2);
  // The records come back whole, but no body is held on them.
  expect(root).toEqual({
    artifacts: bodies.map((_content, index) => artifact(index + 1, '')),
    nodes: [{ id: 'MMR-1' }],
    schema_version: 18,
  });
});

// Staged, the body would be refused under an id nobody can look up. Left out, its
// record is refused by validation, which names it by position.
test('a body whose record has a damaged key is not staged', async () => {
  const staged: StreamedBody[] = [];
  const record = { ...artifact(1, 'body'), key: 'MM\uD83C' };
  await readTransferSource(
    textSource(JSON.stringify({ artifacts: [record], schema_version: 18 })),
    (batch) => {
      staged.push(...batch);
      return Promise.resolve();
    },
  );
  expect(staged).toEqual([]);
});

test('a body that is not a string stays on its record for validation, and nothing is staged', async () => {
  const staged: StreamedBody[] = [];
  const root = await readTransferSource(
    textSource(JSON.stringify({ artifacts: [artifact(1, 42)], schema_version: 18 })),
    (batch) => {
      staged.push(...batch);
      return Promise.resolve();
    },
  );
  expect(staged).toEqual([]);
  expect(root).toEqual({ artifacts: [artifact(1, 42)], schema_version: 18 });
});

test.each([
  { at: 'the start of a body', content: '﻿# Notes saved with a byte order mark' },
  // Past the reader's 64 KiB string buffer, where the parser decodes a new span.
  { at: 'a string-buffer seam', content: `${'a'.repeat(64 * 1024)}﻿end` },
])(
  'a U+FEFF at $at stays in the body and the title, as JSON.parse keeps it',
  async ({ content }) => {
    const record = { ...artifact(1, content), title: '﻿title' };
    const staged: StreamedBody[] = [];
    const root = await readTransferSource(
      textSource(JSON.stringify({ artifacts: [record], schema_version: 18 }), 7),
      (batch) => {
        staged.push(...batch);
        return Promise.resolve();
      },
    );
    expect(staged).toEqual([{ content, id: 'MMR-a1' }]);
    expect(root).toEqual({ artifacts: [{ ...record, content: '' }], schema_version: 18 });
  },
);

test('a leading byte order mark is read past, as a text read does', async () => {
  const root = await readTransferSource(textSource('﻿{"schema_version":18}'), discard);
  expect(root).toEqual({ schema_version: 18 });
});

test.each([
  { name: 'empty', reason: 'invalid-json', text: '' },
  { name: 'cut short', reason: 'invalid-json', text: '{"schema_version":18,"nodes":[' },
  { name: 'trailing text', reason: 'invalid-json', text: '{"schema_version":18} and more' },
  { name: 'not JSON', reason: 'invalid-json', text: 'not json' },
  { name: 'an array', reason: 'not-a-document', text: '[{"schema_version":18}]' },
  { name: 'no schema_version', reason: 'not-a-document', text: '{"nodes":[]}' },
  { name: 'a text schema_version', reason: 'not-a-document', text: '{"schema_version":"18"}' },
])('a source that is $name holds no transfer document ($reason)', async ({ reason, text }) => {
  expect(await unreadable(textSource(text))).toBe(reason);
});
