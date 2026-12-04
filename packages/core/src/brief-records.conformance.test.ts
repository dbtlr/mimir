import { beforeAll, describe, expect, test } from 'bun:test';

import type { BriefPiece } from '@mimir/contract';

import { createInitiative, createPhase, createProject, createTask } from './create';
import { LocalEngine } from './engine';
import { archiveProject, updateProject } from './mutations';
import { bootPglite } from './store-postgres/testing';
import { backends, errorOf } from './testing/conformance';

beforeAll(bootPglite);

function piece(related_records: string[]): BriefPiece {
  return {
    action_prompt: null,
    action_statement: null,
    brief: 'The work moved.',
    related_records,
    theme: 'momentum',
    title: 'Momentum',
  };
}

describe.each(backends)('brief records ($name)', (backend) => {
  async function fixture() {
    const f = await backend.make();
    const engine = new LocalEngine(f.store);
    for (const key of ['AAA', 'OTH']) {
      await createProject(f.store, { key, name: key });
      await updateProject(f.store, key, { briefed: true });
    }
    const initiative = await createInitiative(f.store, { projectId: 'AAA', title: 'Plan' });
    const phase = await createPhase(f.store, { parentId: initiative.id, title: 'Foundation' });
    const task = await createTask(f.store, { parentId: phase.id, title: 'Fix the export' });
    const seed = await engine.seedCreate({ kind: 'idea', project: 'AAA', title: 'Out of memory' });
    const artifact = await f.store.artifacts.create({
      content: 'Trace',
      key: 'AAA',
      links: [],
      tags: [],
      title: 'Export trace',
    });
    const delivery = await engine.deliveryCreate({ phase: phase.id, title: 'First run' });
    const decision = await engine.decide({
      class: 'other',
      options: ['Yes', 'No'],
      project: 'AAA',
      question: 'Stream the export?',
      recommended: 1,
    });
    const otherPlan = await createInitiative(f.store, { projectId: 'OTH', title: 'Elsewhere' });
    const brief = await engine.saveBrief({
      brief: {
        pieces: [
          piece([task.id, seed.id, `AAA-a${String(artifact.seq)}`]),
          piece([phase.id, task.id, delivery.id]),
          piece([decision.id, otherPlan.id]),
        ],
        project: 'AAA',
      },
      model: 'writer-1',
      page_read_at: new Date('2020-03-01T08:00:00.000Z'),
      project: 'AAA',
    });
    return { artifact, brief, decision, delivery, engine, f, otherPlan, phase, seed, task };
  }

  test('reads each cited record once, in reading order, with its kind and title', async () => {
    const { artifact, brief, decision, delivery, engine, f, otherPlan, phase, seed, task } =
      await fixture();
    try {
      expect(await engine.console.briefRecords({ id: brief.id })).toEqual([
        { id: task.id, kind: 'task', state: 'found', title: 'Fix the export' },
        { id: seed.id, kind: 'seed', state: 'found', title: 'Out of memory' },
        {
          id: `AAA-a${String(artifact.seq)}`,
          kind: 'artifact',
          state: 'found',
          title: 'Export trace',
        },
        { id: phase.id, kind: 'phase', state: 'found', title: 'Foundation' },
        { id: delivery.id, kind: 'delivery', state: 'found', title: 'First run' },
        { id: decision.id, kind: 'decision', state: 'found', title: 'Stream the export?' },
        { id: otherPlan.id, kind: 'initiative', state: 'found', title: 'Elsewhere' },
      ]);
    } finally {
      await f.close();
    }
  });

  test('a record whose project was archived since reads as missing', async () => {
    const { brief, engine, f, otherPlan } = await fixture();
    try {
      await archiveProject(f.store, 'OTH');
      const records = await engine.console.briefRecords({ id: brief.id });
      expect(records.at(-1)).toEqual({ id: otherPlan.id, state: 'missing' });
      expect(records.filter((record) => record.state === 'found')).toHaveLength(6);
    } finally {
      await f.close();
    }
  });

  test('an unknown brief, or one on an archived project, refuses as reading it does', async () => {
    const { brief, engine, f } = await fixture();
    try {
      expect((await errorOf(engine.console.briefRecords({ id: 'AAA-b9' }))).code).toBe('not_found');
      expect((await errorOf(engine.console.briefRecords({ id: 'AAA-7' }))).code).toBe('validation');
      await archiveProject(f.store, 'AAA');
      expect((await errorOf(engine.console.briefRecords({ id: brief.id }))).code).toBe('not_found');
    } finally {
      await f.close();
    }
  });
});
