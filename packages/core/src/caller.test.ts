import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { encodeCaller, engineSchemas, parseCaller, parseEngineInput } from '@mimir/contract';
import type { CallerIdentity } from '@mimir/contract';

import { LocalEngine } from './engine';
import type { StoreExport } from './export';
import { createTestStore } from './testing/store';
import type { TestStore } from './testing/store';
import { documentSource } from './transfer-source';
import { parseTransferDocument } from './transfer-validate';

const FORMS: [CallerIdentity, string][] = [
  [{ kind: 'device', name: 'laptop' }, 'device:laptop'],
  [{ kind: 'grant', name: 'ci:nightly' }, 'grant:ci:nightly'],
  [{ kind: 'console' }, 'console'],
  [{ kind: 'agent-run' }, 'agent-run'],
];

describe('a caller', () => {
  test.each(FORMS)('%o is the text %s, and parses back', (identity, text) => {
    expect<string>(encodeCaller(identity)).toBe(text);
    expect(parseCaller(text)).toEqual(identity);
  });

  test.each(['', 'device:', 'grant:', 'console:x', 'user:drew', 'grantX', 'deviceX'])(
    '%o is no caller',
    (text) => {
      expect(parseCaller(text)).toBeNull();
    },
  );

  test('an Engine input that names one is refused', () => {
    expect(() =>
      parseEngineInput(engineSchemas.done.input, { caller: 'console', id: 'MMR-1' }),
    ).toThrow(/caller/);
  });
});

/** The caller of every history row a document carries, by collection. */
const callersIn = (document: StoreExport) => ({
  decisions: document.decisions.flatMap((row) => row.history.map((entry) => entry.caller)),
  deliveries: document.deliveries.flatMap((row) => row.history.map((entry) => entry.caller)),
  seeds: document.seeds.flatMap((row) => row.history.map((entry) => entry.caller)),
  transitions: document.transitions.map((row) => row.caller),
});

describe('a caller in a transfer document', () => {
  let source: TestStore;
  let document: StoreExport;

  beforeAll(async () => {
    source = await createTestStore();
    const engine = new LocalEngine(source.store.withCaller('device:laptop'));
    await engine.create({ key: 'MMR', name: 'm', type: 'project' });
    await engine.create({ parent: 'MMR', title: 'Plan', type: 'initiative' });
    await engine.create({ parent: 'MMR-1', title: 'Phase', type: 'phase' });
    await engine.create({ parent: 'MMR-2', title: 'Task', type: 'task' });
    const seed = await engine.seedCreate({ kind: 'idea', project: 'MMR', title: 'Seed' });
    await engine.park({ id: seed.id });
    await engine.deliveryCreate({ phase: 'MMR-2', tasks: ['MMR-3'], title: 'Attempt' });
    await engine.decide({
      class: 'other',
      options: ['A', 'B'],
      project: 'MMR',
      question: 'Which?',
      recommended: 1,
      tasks: ['MMR-3'],
    });
    await engine.start({ id: 'MMR-3' });
    document = await source.store.export();
  });

  afterAll(async () => source.close());

  test('a round trip keeps each row its own caller, never the importer', async () => {
    const target = await createTestStore();
    try {
      await target.store
        .withCaller('console')
        .import(documentSource(document), { dryRun: false, mode: 'fresh' });
      expect(callersIn(await target.store.export())).toEqual({
        decisions: ['device:laptop'],
        deliveries: ['device:laptop'],
        seeds: ['device:laptop'],
        transitions: ['device:laptop'],
      });
    } finally {
      await target.close();
    }
  });

  test.each(['someone', 'grantX', 'deviceX'])(
    'a document naming %o as a caller is refused',
    (caller) => {
      const edited = structuredClone(document);
      Object.assign(edited.transitions[0] ?? {}, { caller });
      expect(() => parseTransferDocument(edited)).toThrow(/transitions\.0\.caller/);
    },
  );

  test('a version 18 document imports with none', () => {
    const older = structuredClone(document);
    const rows: object[] = [
      ...older.transitions,
      ...older.decisions.flatMap((row) => row.history),
      ...older.deliveries.flatMap((row) => row.history),
      ...older.seeds.flatMap((row) => row.history),
    ];
    for (const row of rows) {
      Reflect.deleteProperty(row, 'caller');
    }
    expect(callersIn(parseTransferDocument({ ...older, schema_version: 18 }))).toEqual({
      decisions: [null],
      deliveries: [null],
      seeds: [null],
      transitions: [null],
    });
  });
});
