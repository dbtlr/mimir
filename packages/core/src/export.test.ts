import { expect, test } from 'bun:test';

import { createProject } from './create';
import {
  canonicalJson,
  canonicalSetOrder,
  canonicalTransitionOrder,
  writeCanonicalDocument,
  writeExportedDocument,
} from './export';
import type { StoreExport, StoreExportStream } from './export';
import type { NewTransitionRecord } from './store';
import { createTestStore } from './testing/store';

/**
 * The transfer document's three ordering rules (MMR-380): the one order the
 * transition collection is emitted in, the one order every SET is emitted in,
 * and the one key order the file is written in. Each is a decision both backends
 * read from here rather than re-deciding, so each is pinned on its own — the
 * conformance suite proves the backends USE them, not that they are right.
 */

function row(entity: { node_id?: string; project_id?: string }, at: string): NewTransitionRecord {
  return { at, from_value: null, kind: 'lifecycle', to_value: null, ...entity };
}

/** The entity each row belongs to, in the order the sort put them. */
function entities(rows: readonly NewTransitionRecord[]): string[] {
  return rows.map((r) => r.node_id ?? r.project_id ?? '');
}

test('canonicalTransitionOrder ranks projects before nodes, by key then sequence', () => {
  const ordered = canonicalTransitionOrder([
    row({ node_id: 'OPS-2' }, 'c'),
    row({ node_id: 'MMR-10' }, 'b'),
    row({ project_id: 'OPS' }, 'd'),
    row({ node_id: 'MMR-8' }, 'a'),
    row({ project_id: 'MMR' }, 'e'),
  ]);
  // MMR-8 before MMR-10: the sequence is compared as a NUMBER, not as text.
  expect(entities(ordered)).toEqual(['MMR', 'OPS', 'MMR-8', 'MMR-10', 'OPS-2']);
});

test('canonicalTransitionOrder is stable within one entity', () => {
  const ordered = canonicalTransitionOrder([
    row({ node_id: 'MMR-1' }, 'third'),
    row({ node_id: 'MMR-1' }, 'first'),
    row({ node_id: 'MMR-1' }, 'second'),
  ]);
  // The per-entity order is the stored fact (ADR 0015) — never re-sorted, not
  // even by timestamp.
  expect(ordered.map((r) => r.at)).toEqual(['third', 'first', 'second']);
});

test('canonicalTransitionOrder gives an unparseable node id a rank instead of NaN', () => {
  // A hand-written or foreign document can carry an id outside the grammar. A
  // rank of `Number('rogue')` would compare false against everything and leave
  // the whole sort's result undefined, so such an id sorts last, by its id.
  const ordered = canonicalTransitionOrder([
    row({ node_id: 'MMR-rogue' }, 'a'),
    row({ node_id: 'MMR-2' }, 'b'),
    row({ project_id: 'MMR' }, 'c'),
    row({ node_id: 'MMR-alpha' }, 'd'),
  ]);
  expect(entities(ordered)).toEqual(['MMR', 'MMR-2', 'MMR-alpha', 'MMR-rogue']);
});

test('canonicalSetOrder is code-unit order, free of locale and collation', () => {
  // `localeCompare` ranks 'Draft' beside 'draft' and a database collation ranks
  // it under the server's rules; code-unit order puts every capital first.
  expect(canonicalSetOrder(['spec', 'Draft', 'api'])).toEqual(['Draft', 'api', 'spec']);
  expect(canonicalSetOrder(['a-b', 'ab'])).toEqual(['a-b', 'ab']);
});

test('canonicalSetOrder copies rather than sorting in place', () => {
  const tags = ['b', 'a'];
  expect(canonicalSetOrder(tags)).toEqual(['a', 'b']);
  expect(tags).toEqual(['b', 'a']);
});

test('canonicalJson sorts object keys at every depth and leaves arrays alone', () => {
  const text = canonicalJson({
    alpha: { nested: { a: [3, 1, 2], z: null } },
    zeta: [{ a: 1, b: 2 }, 'second', 'first'],
  });
  expect(text).toBe(
    [
      '{',
      '  "alpha": {',
      '    "nested": {',
      '      "a": [',
      '        3,',
      '        1,',
      '        2',
      '      ],',
      '      "z": null',
      '    }',
      '  },',
      '  "zeta": [',
      '    {',
      '      "a": 1,',
      '      "b": 2',
      '    },',
      '    "second",',
      '    "first"',
      '  ]',
      '}',
    ].join('\n'),
  );
});

test('canonicalJson makes two objects equal as values equal as bytes', () => {
  // The fault this fixes: two backends that build a record in different key
  // orders serialize equal documents differently on nearly every line.
  // Built key by key, because the repo's own lint sorts an authored literal.
  const grown: Record<string, unknown> = {};
  grown.title = 'Transfer spec';
  grown.key = 'MMR';
  grown.seq = 1;
  const literal = { key: 'MMR', seq: 1, title: 'Transfer spec' };
  expect(JSON.stringify(grown)).not.toBe(JSON.stringify(literal));
  expect(canonicalJson(grown)).toBe(canonicalJson(literal));
});

// The one writer both transfer commands report from: `mimir store export` and
// `mimir-host store export` write the same bytes and count the same facts.
test('an exported document is the canonical file text with its counts', async () => {
  const fixture = await createTestStore();
  try {
    await createProject(fixture.store, { description: null, key: 'MMR', name: 'Mimir' });
    const chunks: string[] = [];
    const exported = await writeExportedDocument(fixture.store, (chunk) => {
      chunks.push(chunk);
    });
    const text = chunks.join('');
    const document = JSON.parse(text) as { exported_at: string; schema_version: number };
    expect(text).toBe(`${canonicalJson(document)}\n`);
    expect(exported.counts).toEqual({
      artifacts: 0,
      nodes: 0,
      projects: 1,
      scratchpads: 0,
      seeds: 0,
    });
    expect(exported.exportedAt).toBe(document.exported_at);
    expect(exported.schemaVersion).toBe(document.schema_version);
  } finally {
    await fixture.close();
  }
});

/** `document` as a stream, each collection yielding its rows one at a time. */
function streamOf(document: Readonly<Record<string, unknown>>): StoreExportStream {
  const stream: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(document)) {
    stream[key] = Array.isArray(value)
      ? (async function* rows() {
          yield* value;
        })()
      : value;
  }
  return stream as StoreExportStream;
}

// The streamed writer is the file format only if it agrees with canonicalJson
// at every shape the document holds: an empty collection, nested objects and
// arrays inside a record, escapes, and a top-level key order the stream does
// not follow.
test('the streamed document is canonicalJson of the same document, byte for byte', async () => {
  // Built key by key, against the order the file sorts them into, because the
  // repo's own lint sorts an authored literal.
  const document: Record<string, unknown> = {};
  document.transitions = [{ at: 'T', node_id: 'MMR-1', reason: 'line one\nline "two"' }];
  document.seeds = [];
  document.schema_version = 17;
  const unsorted: Record<string, unknown> = {};
  unsorted.tags = ['b', 'a'];
  unsorted.key = 'MMR';
  unsorted.nested = [[1, { x: 1, y: 2 }], []];
  unsorted.description = null;
  document.projects = [unsorted, { counters: {}, key: 'ZED', tags: [] }];
  document.exported_at = '2026-01-01T00:00:00.000Z';
  document.annotations = [{ content: '\u0007 bell, \u2028 separator, emoji 🜂', created_at: 'T' }];
  const chunks: string[] = [];
  const summary = await writeCanonicalDocument(streamOf(document), (chunk) => {
    chunks.push(chunk);
  });
  expect(chunks.join('')).toBe(`${canonicalJson(document)}\n`);
  expect(summary.counts).toEqual({ artifacts: 0, nodes: 0, projects: 2, scratchpads: 0, seeds: 0 });
  expect(summary.exportedAt).toBe('2026-01-01T00:00:00.000Z');
  expect(summary.schemaVersion).toBe(17);
});

// The point of streaming (MMR-927): a board's text reaches the output in
// bounded writes as its records are read, never as one string at the end.
test('the streamed document reaches its writer in bounded chunks as records arrive', async () => {
  const body = 'x'.repeat(10_000);
  const count = 50;
  let read = 0;
  const chunkSizes: number[] = [];
  const readWhenWritten: number[] = [];
  const stream = {
    ...streamOf({ exported_at: 'T', projects: [], schema_version: 17 }),
    artifacts: (async function* artifacts() {
      for (let index = 0; index < count; index += 1) {
        read += 1;
        yield { content: body, seq: index };
      }
    })(),
  } as unknown as StoreExportStream;
  await writeCanonicalDocument(stream, (chunk) => {
    chunkSizes.push(chunk.length);
    readWhenWritten.push(read);
  });
  expect(chunkSizes.length).toBeGreaterThan(1);
  expect(Math.max(...chunkSizes)).toBeLessThan(64 * 1024 + body.length + 100);
  // The first write happened long before the last record was read.
  expect(readWhenWritten.at(0)).toBeLessThan(count);
});

// The materialized and streamed reads are one read: a document collected from
// the stream is the document `export` returns.
test('export collects the same document the stream writes', async () => {
  const fixture = await createTestStore();
  try {
    await createProject(fixture.store, { description: 'about', key: 'MMR', name: 'Mimir' });
    const exported: StoreExport = await fixture.store.export();
    const chunks: string[] = [];
    await writeExportedDocument(fixture.store, (chunk) => {
      chunks.push(chunk);
    });
    const streamed = JSON.parse(chunks.join('')) as StoreExport;
    expect({ ...streamed, exported_at: '' }).toEqual({ ...exported, exported_at: '' });
  } finally {
    await fixture.close();
  }
});
