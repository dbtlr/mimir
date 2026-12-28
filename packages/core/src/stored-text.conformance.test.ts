import { describe, expect, test } from 'bun:test';

import { LocalEngine } from './engine';
import { tagEntities, updateProject } from './mutations';
import { errorOf, sharedSeededStore, sqliteOnly } from './testing/conformance';
import { documentSource, textSource } from './transfer-source';

/**
 * The shared stored-text rule (MMR-831, MMR-1158): every text-bearing Engine
 * write refuses a NUL or half a character with one `validation` error and writes
 * nothing. `mutations/stored-text.test.ts` sweeps the rule itself. The rule is
 * Engine-layer, so one SQLite matrix proves each field's wiring with a NUL; the Postgres-visible reproduction
 * and the import refusal run on both backends in `store-conformance.test.ts`.
 * `sharedSeededStore` fails the scope if any case wrote the store.
 */

const NUL = 'bad\u0000text';
/** Text cut in the middle of an emoji, which leaves half a character. */
const HALF = 'Party 🎉'.slice(0, 7);

type Ids = {
  artifact: string;
  decision: string;
  delivery: string;
  pad: string;
  phase: string;
  seed: string;
  task: string;
};

describe.each(sqliteOnly)('stored text ($name)', (backend) => {
  let ids: Ids;
  const shared = sharedSeededStore(backend, async (store) => {
    const e = new LocalEngine(store);
    await e.create({ key: 'NUL', name: 'Nul', type: 'project' });
    const initiative = await e.create({ parent: 'NUL', title: 'Plan', type: 'initiative' });
    const phase = await e.create({ parent: initiative.id, title: 'Phase', type: 'phase' });
    const task = await e.create({ parent: phase.id, title: 'Task', type: 'task' });
    const seed = await e.seedCreate({ kind: 'idea', project: 'NUL', title: 'Idea' });
    const artifact = await e.attach({ content: 'Body', project: 'NUL', tags: [], title: 'Doc' });
    const decision = await e.decide({
      class: 'other',
      options: ['A', 'B'],
      project: 'NUL',
      question: 'Which?',
      recommended: 1,
    });
    const delivery = await e.deliveryCreate({ phase: phase.id, title: 'Ship' });
    const pad = await e.scratchCreate({ project: 'NUL', title: 'Pad' });
    ids = {
      artifact: artifact.id,
      decision: decision.id,
      delivery: delivery.id,
      pad: pad.id,
      phase: phase.id,
      seed: seed.id,
      task: task.id,
    };
  });

  /** One write per stored text field; each must refuse and name the field. */
  const writes: [string, string, (e: LocalEngine) => Promise<unknown>][] = [
    ['project name', 'name', (e) => e.create({ key: 'ZZZ', name: NUL, type: 'project' })],
    [
      'project description',
      'description',
      (e) => e.create({ description: NUL, key: 'ZZZ', name: 'Z', type: 'project' }),
    ],
    [
      'project remote',
      'remote',
      (e) =>
        e.create({ key: 'ZZZ', name: 'Z', remote: 'git@github.com:o/\u0000r', type: 'project' }),
    ],
    [
      'initiative title',
      'title',
      (e) => e.create({ parent: 'NUL', title: NUL, type: 'initiative' }),
    ],
    [
      'initiative summary',
      'summary',
      (e) => e.create({ parent: 'NUL', summary: NUL, title: 'T', type: 'initiative' }),
    ],
    [
      'phase target',
      'target',
      (e) => e.create({ parent: ids.phase, target: NUL, title: 'P', type: 'phase' }),
    ],
    ['task title', 'title', (e) => e.create({ parent: ids.phase, title: NUL, type: 'task' })],
    [
      'task description',
      'description',
      (e) => e.create({ description: NUL, parent: ids.phase, title: 'T', type: 'task' }),
    ],
    [
      'task tags on create',
      'tags[0]',
      (e) => e.create({ parent: ids.phase, tags: [NUL], title: 'T', type: 'task' }),
    ],
    [
      'task external ref on create',
      'externalRef',
      (e) => e.create({ externalRef: NUL, parent: ids.phase, title: 'T', type: 'task' }),
    ],
    ['task title update', 'title', (e) => e.update({ id: ids.task, title: NUL })],
    ['task description update', 'description', (e) => e.update({ description: NUL, id: ids.task })],
    ['task next update', 'next', (e) => e.update({ id: ids.task, next: NUL })],
    ['task summary update', 'summary', (e) => e.update({ id: ids.task, summary: NUL })],
    ['task branch update', 'branch', (e) => e.update({ branch: NUL, id: ids.task })],
    [
      'task external ref update',
      'externalRef',
      (e) => e.update({ externalRef: NUL, id: ids.task }),
    ],
    ['project name update', 'name', (e) => e.updateProject({ id: 'NUL', name: NUL })],
    [
      'project description update',
      'description',
      (e) => e.updateProject({ description: NUL, id: 'NUL' }),
    ],
    ['project next update', 'next', (e) => e.updateProject({ id: 'NUL', next: NUL })],
    [
      'project remote update',
      'remote',
      (e) => e.updateProject({ id: 'NUL', remote: `\u0000github.com/o/r` }),
    ],
    [
      'guidance change reason',
      'reason',
      (e) =>
        e.guidanceOpen({
          drafts: [{ action: 'add' }],
          project: 'NUL',
          reason: NUL,
          session: 's',
          title: 'T',
        }),
    ],
    [
      'guidance draft wording',
      'draft.wording',
      (e) => e.guidanceDraft({ draft: { wording: NUL }, id: 'NUL-c1', session: 's' }),
    ],
    [
      'guidance session',
      'session',
      (e) => e.guidanceRemove({ id: 'NUL-c1', rule: 'NUL-g1', session: NUL }),
    ],
    ['guidance rule tag', 'tag[0]', (e) => e.guidanceEditRule({ id: 'NUL-g1', tag: [NUL] })],
    [
      'guidance change title',
      'title',
      (e) => e.guidanceEditChange({ id: 'NUL-c1', revision: 1, title: NUL }),
    ],
    ['withdraw reason', 'reason', (e) => e.guidanceWithdraw({ id: 'NUL-c1', reason: NUL })],
    [
      'guidance decline reason',
      'reason',
      (e) => e.guidanceDecline({ id: 'NUL-c1', reason: NUL, revision: 1 }),
    ],
    [
      'guidance approval note',
      'note',
      (e) => e.guidanceApprove({ id: 'NUL-c1', note: NUL, revision: 1, settled_checks: 1 }),
    ],
    [
      'guidance send-back reason',
      'reason',
      (e) => e.guidanceSendBack({ id: 'NUL-c1', reason: NUL, revision: 1 }),
    ],
    [
      'guidance check session',
      'session',
      (e) => e.guidanceStartCheck({ id: 'NUL-c1', session: NUL }),
    ],
    [
      'guidance check reading',
      'cases[0].reading',
      (e) =>
        e.guidanceFinishCheck({
          cases: [{ as_intended: true, case: 'c', reading: NUL }],
          check: 1,
          findings: [],
          id: 'NUL-c1',
          session: 's',
        }),
    ],
    [
      'guidance answer reason',
      'reason',
      (e) =>
        e.guidanceAnswer({
          answer: 'left_open',
          check: 1,
          finding: 1,
          id: 'NUL-c1',
          reason: NUL,
          session: 's',
        }),
    ],
    ['annotation', 'content', (e) => e.annotate({ content: NUL, id: ids.task })],
    ['tag', 'tags[0]', (e) => e.tag({ ids: [ids.task], tags: [NUL] })],
    ['groom note', 'note', (e) => e.groom({ ids: [ids.task], note: NUL, state: 'groomed' })],
    ['block reason', 'reason', (e) => e.block({ id: ids.task, reason: NUL })],
    ['abandon reason', 'reason', (e) => e.abandon({ id: ids.task, reason: NUL })],
    [
      'artifact title',
      'title',
      (e) => e.attach({ content: 'c', project: 'NUL', tags: [], title: NUL }),
    ],
    [
      'artifact content',
      'content',
      (e) => e.attach({ content: NUL, project: 'NUL', tags: [], title: 'T' }),
    ],
    [
      'artifact summary',
      'summary',
      (e) => e.attach({ content: 'c', project: 'NUL', summary: NUL, tags: [], title: 'T' }),
    ],
    ['artifact title update', 'title', (e) => e.updateArtifact({ id: ids.artifact, title: NUL })],
    [
      'artifact summary update',
      'summary',
      (e) => e.updateArtifact({ id: ids.artifact, summary: NUL }),
    ],
    ['seed title', 'title', (e) => e.seedCreate({ kind: 'idea', project: 'NUL', title: NUL })],
    [
      'seed description',
      'description',
      (e) => e.seedCreate({ description: NUL, kind: 'idea', project: 'NUL', title: 'S' }),
    ],
    [
      'seed requester',
      'requester',
      (e) => e.seedCreate({ kind: 'idea', project: 'NUL', requester: NUL, title: 'S' }),
    ],
    ['seed title update', 'title', (e) => e.seedUpdate({ id: ids.seed, title: NUL })],
    [
      'seed description update',
      'description',
      (e) => e.seedUpdate({ description: NUL, id: ids.seed }),
    ],
    ['seed park reason', 'reason', (e) => e.seedPark({ id: ids.seed, reason: NUL })],
    ['seed reject reason', 'reason', (e) => e.seedReject({ id: ids.seed, reason: NUL })],
    [
      'decision question',
      'question',
      (e) =>
        e.decide({
          class: 'other',
          options: ['A', 'B'],
          project: 'NUL',
          question: NUL,
          recommended: 1,
        }),
    ],
    [
      'decision option',
      'options[1]',
      (e) =>
        e.decide({
          class: 'other',
          options: ['A', NUL],
          project: 'NUL',
          question: 'Q',
          recommended: 1,
        }),
    ],
    [
      'decision option detail',
      'option_details[0]',
      (e) =>
        e.decide({
          class: 'other',
          option_details: [NUL, null],
          options: ['A', 'B'],
          project: 'NUL',
          question: 'Q',
          recommended: 1,
        }),
    ],
    [
      'decision why',
      'why',
      (e) =>
        e.decide({
          class: 'other',
          options: ['A', 'B'],
          project: 'NUL',
          question: 'Q',
          recommended: 1,
          why: NUL,
        }),
    ],
    ['decision answer note', 'note', (e) => e.confirm({ id: ids.decision, note: NUL })],
    ['checklist item', 'content', (e) => e.itemAdd({ content: NUL, task: ids.task })],
    ['delivery title', 'title', (e) => e.deliveryCreate({ phase: ids.phase, title: NUL })],
    [
      'delivery agreement',
      'agreement',
      (e) => e.deliveryUpdate({ agreement: NUL, id: ids.delivery }),
    ],
    ['delivery limitation', 'text', (e) => e.deliveryLimitation({ id: ids.delivery, text: NUL })],
    [
      'delivery abandon reason',
      'reason',
      (e) => e.deliveryAbandon({ id: ids.delivery, reason: NUL }),
    ],
    ['scratchpad title', 'title', (e) => e.scratchCreate({ project: 'NUL', title: NUL })],
    [
      'scratchpad anchor',
      'anchors[0]',
      (e) => e.scratchCreate({ anchors: [NUL], project: 'NUL', title: 'P' }),
    ],
    [
      'scratchpad checkpoint',
      'content',
      (e) => e.scratchCheckpoint({ content: NUL, expectedUpdatedAt: new Date(), id: ids.pad }),
    ],
  ];

  test.each(writes)('%s refuses a NUL and writes nothing', async (_name, field, write) => {
    const error = await errorOf(write(new LocalEngine(shared.store)));
    expect(error.code).toBe('validation');
    expect(error.message).toContain(field);
    expect(error.message).toContain('contains a NUL character (U+0000)');
  });

  test('half a character is refused by name and writes nothing; a whole emoji saves', async () => {
    const target = await backend.make();
    try {
      const e = new LocalEngine(target.store);
      await e.create({ key: 'CUT', name: 'Party 🎉', type: 'project' });
      const refused = await errorOf(e.updateProject({ id: 'CUT', name: HALF }));
      expect(refused.code).toBe('validation');
      expect(refused.message).toBe('name contains half a character (an unpaired UTF-16 surrogate)');
      expect((await target.store.export()).projects.map(({ name }) => name)).toEqual(['Party 🎉']);
    } finally {
      await target.close();
    }
  });

  // A text column saves half a character as U+FFFD, and so does a query's parameter,
  // so an unchecked half would remove the tag that ends in U+FFFD.
  test('untag refuses half a character and keeps the tag it would have matched', async () => {
    const target = await backend.make();
    try {
      const e = new LocalEngine(target.store);
      await e.create({ key: 'CUT', name: 'Cut', type: 'project' });
      await e.tag({ ids: ['CUT'], tags: ['Party \uFFFD'] });
      const refused = await errorOf(e.untag({ ids: ['CUT'], tags: [HALF] }));
      expect(refused.code).toBe('validation');
      expect(refused.message).toContain('tags[0] contains half a character');
      expect((await target.store.export()).tags.map(({ tag }) => tag)).toEqual(['Party \uFFFD']);
    } finally {
      await target.close();
    }
  });

  /** A store an earlier build left holding a NUL, written below the Engine. */
  async function storeHoldingNul() {
    const target = await backend.make();
    const e = new LocalEngine(target.store);
    await e.create({ key: 'OLD', name: 'Old', type: 'project' });
    const seed = await e.seedCreate({ kind: 'idea', project: 'OLD', title: 'Idea' });
    await target.store.seeds.patch('OLD', 1, { description: NUL });
    await tagEntities(target.store, [{ entityId: 'OLD', entityType: 'project' }], [NUL]);
    return { e, seed, target };
  }

  test('a stored NUL in a seed is removed by an edit whose guard echoes it', async () => {
    const { e, seed, target } = await storeHoldingNul();
    try {
      const updated = await e.seedUpdate({
        description: 'clean',
        expected: { description: NUL },
        id: seed.id,
      });
      expect(JSON.stringify(updated)).not.toContain('\u0000');
      const refused = await errorOf(e.seedUpdate({ description: NUL, id: seed.id }));
      expect(refused.code).toBe('validation');
    } finally {
      await target.close();
    }
  });

  test('a stored NUL tag is removed by untag', async () => {
    const { e, target } = await storeHoldingNul();
    try {
      expect((await e.untag({ ids: ['OLD'], tags: [NUL] })).removed).toBe(1);
      const refused = await errorOf(e.tag({ ids: ['OLD'], tags: [NUL] }));
      expect(refused.code).toBe('validation');
    } finally {
      await target.close();
    }
  });

  test('saveBrief answers an unknown project before a NUL in the brief or the model', async () => {
    const error = await errorOf(
      new LocalEngine(shared.store).saveBrief({
        brief: { pieces: [{ title: NUL }], project: 'NOPE' },
        model: NUL,
        page_read_at: new Date(),
        project: 'NOPE',
      }),
    );
    expect(error.code).toBe('not_found');
  });

  test.each([
    ['a NUL', NUL, 'model_nul'],
    ['half a character', HALF, 'model_half_character'],
  ])(
    'saveBrief lists %s in the brief among its combined failures, the model too',
    async (_name, bad, code) => {
      const target = await backend.make();
      try {
        const e = new LocalEngine(target.store);
        await e.create({ key: 'BR', name: 'Brief', type: 'project' });
        await updateProject(target.store, 'BR', { briefed: true });
        const error = await errorOf(
          e.saveBrief({
            brief: {
              pieces: [
                {
                  action_prompt: null,
                  action_statement: null,
                  brief: 'Ready.',
                  related_records: ['BR-1'],
                  theme: 'momentum',
                  title: bad,
                },
              ],
              project: 'BR',
            },
            model: bad,
            page_read_at: new Date(),
            project: 'BR',
          }),
        );
        expect(error.code).toBe('validation');
        expect(error.message).toContain('title_invisible');
        expect(error.message).toContain(code);
      } finally {
        await target.close();
      }
    },
  );

  test('a read holding a NUL is refused too', async () => {
    const error = await errorOf(
      new LocalEngine(shared.store).search({ project: 'NUL', query: NUL }),
    );
    expect(error.code).toBe('validation');
  });

  test('a document holding a NUL is refused before any write, naming the record and field', async () => {
    const document = structuredClone(shared.document);
    for (const node of document.nodes) {
      if (node.id === ids.task) {
        Object.assign(node, { title: NUL });
      }
    }
    const target = await backend.make();
    try {
      const refusal = await errorOf(
        target.store.import(documentSource(document), {
          dryRun: false,
          mode: 'fresh',
        }),
      );
      expect(refusal.code).toBe('validation');
      expect(refusal.message).toContain(`nodes ${ids.task} title contains a NUL character`);
      expect((await target.store.export()).projects).toEqual([]);
    } finally {
      await target.close();
    }
  });

  // An artifact body leaves the document as it streams, so it has a check of its own.
  test('a file holding half a character is refused, in a record and in an artifact body', async () => {
    const titled = structuredClone(shared.document);
    for (const node of titled.nodes) {
      if (node.id === ids.task) {
        Object.assign(node, { title: HALF });
      }
    }
    const bodied = structuredClone(shared.document);
    Object.assign(bodied.artifacts[0] ?? {}, { content: HALF });
    const target = await backend.make();
    try {
      const refusalOfFile = (document: unknown) =>
        errorOf(
          target.store.import(textSource(JSON.stringify(document)), {
            dryRun: false,
            mode: 'fresh',
          }),
        );
      const record = await refusalOfFile(titled);
      const body = await refusalOfFile(bodied);
      expect([record.code, body.code]).toEqual(['validation', 'validation']);
      expect(record.message).toContain(`nodes ${ids.task} title contains half a character`);
      expect(body.message).toContain(`artifacts ${ids.artifact} content contains half a character`);
      expect((await target.store.export()).projects).toEqual([]);
    } finally {
      await target.close();
    }
  });
});
