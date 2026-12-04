import { expect, test } from 'bun:test';

import { createProject, LocalEngine, updateProject } from '@mimir/core';
import { createTestStore, errorOf, pairTestDevice, WINDOW_VERSION } from '@mimir/core/testing';

import { RemoteEngine } from './client';
import { createEngineHandler } from './server';

test('brief writes cross the wire with Date instants, and the inbox and refusals match', async () => {
  const f = await createTestStore();
  try {
    await createProject(f.store, { key: 'BRF', name: 'Briefs' });
    await updateProject(f.store, 'BRF', { briefed: true });
    const local = new LocalEngine(f.store);
    const task = await local.create({ parent: 'BRF', title: 'Plan', type: 'initiative' });
    const token = await pairTestDevice(f.tokens, 'briefs');
    const handle = createEngineHandler(local, {
      verifyToken: f.tokens.verify,
      version: WINDOW_VERSION,
    });
    const remote = new RemoteEngine({
      fetch: async (input, init) => {
        const response = await handle(new Request(input, init));
        return { json: () => response.json(), ok: response.ok };
      },
      headers: { authorization: `Bearer ${token}` },
      url: 'http://engine.test/trpc',
      version: WINDOW_VERSION,
    });
    const saved = await remote.saveBrief({
      brief: {
        pieces: [
          {
            action_prompt: null,
            action_statement: null,
            brief: 'The plan is open.',
            related_records: [task.id],
            theme: 'momentum',
            title: 'Plan',
          },
        ],
        project: 'BRF',
      },
      model: 'writer-1',
      page_read_at: new Date('2020-01-01T00:00:00.000Z'),
      project: 'BRF',
    });
    expect(saved.saved_at).toBeInstanceOf(Date);
    expect(await local.getBrief({ id: saved.id })).toEqual(saved);
    expect(await remote.console.briefInbox({})).toEqual([saved]);
    expect(await remote.console.briefChanges({ id: saved.id })).toBeNull();
    expect(await remote.console.briefRecords({ id: saved.id })).toEqual([
      { id: task.id, kind: 'initiative', state: 'found', title: 'Plan' },
    ]);
    const read = await remote.markBriefRead({ id: saved.id });
    expect(read.read_at).toBeInstanceOf(Date);
    expect(await remote.latestBrief({ project: 'BRF' })).toEqual(read);
    expect(await remote.console.briefInbox({})).toEqual([]);
    const refused = await errorOf(
      remote.saveBrief({
        brief: { pieces: [], project: 'OTH' },
        model: 'writer-1',
        page_read_at: new Date('2020-01-01T00:00:00.000Z'),
        project: 'BRF',
      }),
    );
    expect(refused.code).toBe('validation');
    expect(refused.message).toContain('project_mismatch');
    const next = await local.saveBrief({
      brief: { pieces: [], project: 'BRF' },
      model: 'writer-1',
      page_read_at: new Date('2020-01-02T00:00:00.000Z'),
      project: 'BRF',
    });
    const changes = await remote.console.briefChanges({ id: next.id });
    expect(changes?.previousBriefId).toBe(saved.id);
    expect(changes).toEqual(await local.console.briefChanges({ id: next.id }));
    expect((await errorOf(remote.console.briefChanges({ id: 'BRF-b9' }))).code).toBe('not_found');
  } finally {
    await f.close();
  }
});
