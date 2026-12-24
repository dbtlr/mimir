import { describe, expect, test } from 'bun:test';

import { createInitiative, createPhase, createProject, createTask } from './create';
import { LocalEngine } from './engine';
import { packedPageOf } from './packed-page';
import type { Store } from './store';
import { sqliteOnly, errorOf, sharedSeededStore, sqliteInstance } from './testing/conformance';
import { approveGuidanceChange, checkTaskAsRead } from './testing/guidance';
import { addingRule } from './testing/guidance-board';
import { documentSource } from './transfer-source';

const longDescription = `${'A useful detail. '.repeat(150)}End of description.`;
const old = '2026-01-01T12:00:00.000Z';

async function seedBoard(store: Store) {
  const e = new LocalEngine(store);
  await createProject(store, { key: 'BRD', name: 'Board' });
  await createProject(store, { key: 'OTH', name: 'Other' });
  await e.updateProject({ id: 'BRD', next: 'Keep the park open.' });
  const plan = await createInitiative(store, { projectId: 'BRD', title: 'Initiative' });
  const phase = await createPhase(store, { parentId: plan.id, title: 'Phase' });
  await e.update({ id: phase.id, next: 'Finish the courtyard.' });
  await createPhase(store, { parentId: plan.id, title: 'Empty phase' });
  const make = (title: string, description?: string) =>
    createTask(store, { description, parentId: phase.id, title });
  const readyA = await make('Ready A', longDescription);
  const readyB = await make('Ready B');
  await e.reorder({ id: readyB.id, position: 'top' });
  const motion = await make('Started');
  await e.start({ id: motion.id });
  const waiting = await make('Waiting');
  await e.depend({ id: waiting.id, on: [readyA.id] });
  const blocked = await make('Blocked');
  await e.block({ id: blocked.id, on: 'others', reason: 'Waiting for the permit' });
  const parked = await make('Parked');
  await e.park({ id: parked.id, reason: 'Wait for next season' });
  const done = await make('Done');
  await e.start({ id: done.id });
  await e.done({ id: done.id });
  const abandoned = await make('Abandoned');
  await e.abandon({ id: abandoned.id, reason: 'The venue closed' });
  const oldFinish = await make('Old finish');
  await e.start({ id: oldFinish.id });
  await e.done({ id: oldFinish.id });
  const weekOld = await make('Finished seven days ago');
  await e.start({ id: weekOld.id });
  await e.done({ id: weekOld.id });
  const member = await make('Reserved by a delivery');
  const delivery = await e.deliveryCreate({
    phase: phase.id,
    tasks: [member.id],
    title: 'Live delivery',
  });
  const abandonedDelivery = await e.deliveryCreate({ phase: phase.id, title: 'Old delivery' });
  await e.deliveryAbandon({ id: abandonedDelivery.id, reason: 'Changed plans' });

  const decision = {
    class: 'other',
    options: ['Here', 'There'],
    project: 'BRD',
    question: 'Where?',
    recommended: 2,
  } as const;
  await e.decide({
    ...decision,
    options: [
      ...decision.options,
      ...Array.from({ length: 6 }, () => 'Other site'),
      'Near the north station. '.repeat(10),
    ],
    recommended: 9,
    why: 'Closer to transit',
  });
  const confirmed = await e.decide({ ...decision, options: [...decision.options] });
  await e.confirm({ id: confirmed.id });

  const first = await e.seedCreate({
    description: longDescription,
    kind: 'idea',
    project: 'BRD',
    title: 'Plant flowers',
  });
  const second = await e.seedCreate({ kind: 'idea', project: 'BRD', title: 'Paint fence' });
  const parkedSeed = await e.seedCreate({ kind: 'idea', project: 'BRD', title: 'Install signs' });
  await e.seedPark({ id: parkedSeed.id, reason: 'First reason' });
  await e.seedUnpark({ id: parkedSeed.id });
  await e.seedPark({ id: parkedSeed.id, reason: 'After approval' });
  const unexplained = await e.seedCreate({ kind: 'idea', project: 'BRD', title: 'Widen the exit' });
  await e.seedPark({ id: unexplained.id });
  await e.seedCreate({ kind: 'idea', project: 'OTH', title: 'Another project' });

  for (let i = 0; i < 5; i++) {
    await store.artifacts.create({
      content: 'Earlier session',
      key: 'BRD',
      links: [],
      tags: ['session_summary'],
      title: `Session ${i}`,
    });
  }
  await store.artifacts.create({
    content: 'Body must not render',
    key: 'BRD',
    links: [],
    summary: 'The council met',
    tags: ['session_summary'],
    title: 'With summary',
  });
  await store.artifacts.create({
    content: 'Plain body. '.repeat(300),
    key: 'BRD',
    links: [],
    tags: ['session_summary'],
    title: 'Long body',
  });
  await store.artifacts.create({
    content: `${'heartbeat\n'.repeat(150)}The journal reached a ruling.\n${'Details. '.repeat(300)}`,
    delivery: delivery.id,
    key: 'BRD',
    links: [],
    tags: ['session_summary'],
    title: 'Delivery journal',
  });
  await store.artifacts.create({
    content: 'Reference material',
    key: 'BRD',
    links: [],
    tags: [],
    title: 'Not a session summary',
  });

  // The seventh calendar day back is one day before the recent window opens.
  const sevenDaysAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
  await store.transact(async (writer) => {
    await writer.updateNode(readyA.id, { updated_at: old });
    await writer.updateNode(oldFinish.id, { completed_at: old, updated_at: old });
    await writer.updateNode(weekOld.id, { completed_at: sevenDaysAgo, updated_at: sevenDaysAgo });
    await writer.updateNode(blocked.id, { updated_at: old });
    await writer.updateNode(waiting.id, { updated_at: old });
  });

  return {
    abandoned,
    blocked,
    delivery,
    done,
    first,
    motion,
    parked,
    parkedSeed,
    phase,
    plan,
    readyA,
    readyB,
    second,
    unexplained,
    waiting,
  };
}

function section(markdown: string, heading: string): string {
  return markdown.split(`## ${heading}\n`)[1]?.split('\n## ')[0] ?? '';
}

function listedIds(body: string): string[] {
  return [...body.matchAll(/^- (?:#\d+ )?(BRD-[asqd]?\d+)\b/gm)].flatMap((match) =>
    match[1] === undefined ? [] : [match[1]],
  );
}

const line = (markdown: string, id: string) =>
  markdown.split('\n').find((text) => text.startsWith(`- ${id} `)) ?? '';

describe.each(sqliteOnly)('packed page ($name)', (backend) => {
  let ids: Awaited<ReturnType<typeof seedBoard>>;
  const fixture = sharedSeededStore(backend, async (store) => {
    ids = await seedBoard(store);
  });

  test('reads sessions, finishes, seeds, decisions, deliveries, and since dates from the store', async () => {
    const engine = new LocalEngine(fixture.store);
    const page = await engine.packedPage({ project: 'BRD', timeZone: 'UTC' });
    const markdown = page.markdown;
    expect(page.shortened).toBe(false);
    expect(section(markdown, 'Project')).toContain('Keep the park open.');
    expect(section(markdown, 'Initiatives and phases')).toContain('Finish the courtyard.');
    expect(listedIds(section(markdown, 'Recent sessions'))).toEqual([
      'BRD-a8',
      'BRD-a7',
      'BRD-a6',
      'BRD-a5',
      'BRD-a4',
      'BRD-a3',
      'BRD-a2',
      'BRD-a1',
    ]);
    expect(markdown).toMatch(/^- BRD-a8 .*\n {2}- Body: heartbeat heartbeat .*…$/mu);
    expect(markdown).not.toContain('The journal reached a ruling.');
    expect(markdown).toMatch(/^- BRD-a7 .*\n {2}- Body: Plain body\. .*…$/mu);
    expect(markdown).not.toContain('Body must not render');
    expect(listedIds(section(markdown, 'Finished recently'))).toEqual([
      ids.abandoned.id,
      ids.done.id,
    ]);
    expect(section(markdown, 'Finished recently')).toContain('The venue closed');
    expect(line(markdown, ids.motion.id)).toMatch(/: in_progress since \d{4}-\d{2}-\d{2}, today/u);
    expect(line(markdown, ids.blocked.id)).toMatch(/: blocked since \d{4}-\d{2}-\d{2}, today/u);
    expect(line(markdown, ids.waiting.id)).toContain(': awaiting; last changed 2026-01-01,');
    expect(section(markdown, 'In motion')).toContain('Waiting for the permit');
    expect(line(markdown, ids.parked.id)).toMatch(
      /parked since \d{4}-\d{2}-\d{2}, today; reason: Wait for next season$/u,
    );
    expect(listedIds(section(markdown, 'Seeds waiting for triage'))).toEqual([
      ids.first.id,
      ids.second.id,
      ids.parkedSeed.id,
      ids.unexplained.id,
    ]);
    expect(markdown).toContain('After approval');
    expect(markdown).not.toContain('First reason');
    expect(line(markdown, ids.unexplained.id)).not.toContain('reason');
    expect(listedIds(section(markdown, 'Decisions and deliveries'))).toEqual([
      'BRD-q1',
      ids.delivery.id,
    ]);
  });

  test('caps prose at the SQL seam one code point past each limit, and backfills only six sessions outside the window', async () => {
    await fixture.store.packedPage.read('BRD', async (_workingSet, queries) => {
      const sessions = await queries.sessions({
        from: '2100-01-01T00:00:00.000Z',
        until: '2100-01-08T00:00:00.000Z',
      });
      expect(sessions.rows.map((row) => row.id)).toEqual([
        'BRD-a8',
        'BRD-a7',
        'BRD-a6',
        'BRD-a5',
        'BRD-a4',
        'BRD-a3',
      ]);
      expect(sessions.rows[0]?.body).toHaveLength(1501);
      expect(sessions.rows[1]?.body).toHaveLength(1501);
      expect(sessions.rows[2]?.body).toBeNull();
      expect(sessions.rows[2]?.summary).toBe('The council met');
      expect((await queries.readyDescriptions([ids.readyA.id])).get(ids.readyA.id)).toHaveLength(
        301,
      );
      expect((await queries.seeds('new')).rows[0]?.text).toHaveLength(401);
      const decision = (await queries.decisions()).rows[0];
      expect(decision?.options).toHaveLength(8);
      expect(decision?.recommendedExcerpt).toHaveLength(81);
    });
  });

  test('a session spelled with a zone offset is in the window by its instant', async () => {
    const source = await backend.make();
    const target = await backend.make();
    try {
      await createProject(source.store, { key: 'BRD', name: 'Board' });
      for (let i = 0; i < 8; i++) {
        await source.store.artifacts.create({
          content: 'Session',
          key: 'BRD',
          links: [],
          tags: ['session_summary'],
          title: `Session ${i}`,
        });
      }
      const document = structuredClone(await source.store.export());
      const stamps = [
        // Six inside the window, newest last.
        ...Array.from({ length: 6 }, (_, i) => `2026-11-15T0${i}:00:00.000Z`),
        // 01:00Z, before the window opens at 05:00Z, though its text sorts after.
        '2026-11-14T06:00:00.000+05:00',
        // 22:00Z, before the window closes at midnight, though its text sorts after.
        '2026-11-21T03:00:00.000+05:00',
      ];
      for (const artifact of document.artifacts) {
        artifact.created_at = stamps[artifact.seq - 1] ?? artifact.created_at;
      }
      await target.store.import(documentSource(document), { dryRun: false, mode: 'fresh' });
      await target.store.packedPage.read('BRD', async (_workingSet, queries) => {
        const sessions = await queries.sessions({
          from: '2026-11-14T05:00:00.000Z',
          until: '2026-11-21T00:00:00.000Z',
        });
        expect(sessions.rows.map((row) => row.id).toSorted()).toEqual(
          ['BRD-a1', 'BRD-a2', 'BRD-a3', 'BRD-a4', 'BRD-a5', 'BRD-a6', 'BRD-a8'].toSorted(),
        );
      });
    } finally {
      await source.close();
      await target.close();
    }
  });

  test('a summary of only tabs and line breaks counts as no summary, so the body is read', async () => {
    const made = await backend.make();
    try {
      await createProject(made.store, { key: 'BRD', name: 'Board' });
      await made.store.artifacts.create({
        content: 'The north gate is open.',
        key: 'BRD',
        links: [],
        summary: '\t\n',
        tags: ['session_summary'],
        title: 'Recorded session',
      });
      await made.store.packedPage.read('BRD', async (_workingSet, queries) => {
        const [session] = (
          await queries.sessions({
            from: '2000-01-01T00:00:00.000Z',
            until: '2999-01-01T00:00:00.000Z',
          })
        ).rows;
        expect(session?.summary).toBeNull();
        expect(session?.body).toBe('The north gate is open.');
      });
    } finally {
      await made.close();
    }
  });
});

describe('packed page derivation', () => {
  let ids: Awaited<ReturnType<typeof seedBoard>>;
  const fixture = sharedSeededStore({ make: sqliteInstance, name: 'sqlite' }, async (store) => {
    ids = await seedBoard(store);
  });

  test('orders containers, motion, the ready queue, and going cold, and counts delivery members', async () => {
    const engine = new LocalEngine(fixture.store);
    const { markdown } = await engine.packedPage({ project: 'BRD', timeZone: 'UTC' });
    expect(listedIds(section(markdown, 'Initiatives and phases'))).toEqual([
      ids.plan.id,
      ids.phase.id,
      'BRD-3',
    ]);
    expect(line(markdown, 'BRD-3')).toContain('no tasks yet');
    expect(listedIds(section(markdown, 'In motion'))).toEqual([
      ids.motion.id,
      ids.waiting.id,
      ids.blocked.id,
    ]);
    expect(section(markdown, 'In motion')).toContain(`waits on ${ids.readyA.id}`);
    expect(listedIds(section(markdown, 'Ready to start'))).toEqual(
      (await engine.next({ project: 'BRD' })).items.map((item) => item.id),
    );
    expect(listedIds(section(markdown, 'Ready to start'))).toEqual([ids.readyB.id, ids.readyA.id]);
    expect(listedIds(section(markdown, 'Parked'))).toEqual([ids.parked.id]);
    expect(listedIds(section(markdown, 'Going cold'))).toEqual([ids.readyA.id, ids.blocked.id]);
    expect(line(markdown, ids.delivery.id)).toContain(': agreed; 1 task: 1 ready;');
  });
});

test('each unfinished task that is not current says so on its line, and a finished one does not', async () => {
  const fixture = await sqliteInstance();
  try {
    const { store } = fixture;
    const e = new LocalEngine(store);
    await e.create({ key: 'BRD', name: 'Board', type: 'project' });
    await e.create({ parent: 'BRD', title: 'Plan', type: 'initiative' });
    await e.create({ parent: 'BRD-1', title: 'Phase', type: 'phase' });
    for (const title of ['Ready', 'Checked', 'Started', 'Parked', 'Done']) {
      await e.create({ parent: 'BRD-2', title, type: 'task' });
    }
    await e.start({ id: 'BRD-5' });
    await e.park({ id: 'BRD-6' });
    await e.start({ id: 'BRD-7' });
    await e.done({ id: 'BRD-7' });
    const page = async () => (await e.packedPage({ project: 'BRD', timeZone: 'UTC' })).markdown;
    expect(await page()).not.toContain('not checked');

    await e.guidanceOpen({
      drafts: [addingRule('one')],
      project: 'BRD',
      reason: 'The first rule',
      session: 'author',
      title: 'Start',
    });
    await approveGuidanceChange(fixture, 'BRD-c1');
    await checkTaskAsRead(e, 'BRD-4');
    const markdown = await page();
    const said = ['BRD-4', 'BRD-5', 'BRD-6', 'BRD-7'].map((id) =>
      line(markdown, id).includes('; not checked'),
    );
    expect(said).toEqual([false, true, true, false]);
    expect(section(markdown, 'Ready to start')).toMatch(/ BRD-3 .*, not_groomed; not checked;/u);
  } finally {
    await fixture.close();
  }
});

test('the core read takes a smaller budget and refuses a missing or unknown time zone', async () => {
  const fixture = await sqliteInstance();
  try {
    await seedBoard(fixture.store);
    const engine = new LocalEngine(fixture.store);
    const page = await packedPageOf(fixture.store, 'BRD', { budget: 3600, timeZone: 'UTC' });
    expect(page.bytes).toBeLessThanOrEqual(3600);
    expect(page.shortened).toBe(true);
    expect(page.markdown).toContain('Shortened');
    expect(page.markdown).toContain('Keep the park open.');
    expect(page.markdown.match(/^## /gm)).toHaveLength(10);
    expect((await errorOf(packedPageOf(fixture.store, 'BRD', { timeZone: '' }))).message).toBe(
      'this report needs the caller timezone (tz)',
    );
    expect(
      (await errorOf(packedPageOf(fixture.store, 'BRD', { timeZone: 'Mars/Olympus' }))).code,
    ).toBe('validation');
    expect(
      (
        await errorOf(
          engine.packedPage({ project: 'BRD' } as { project: string; timeZone: string }),
        )
      ).code,
    ).toBe('validation');
    await engine.archive({ id: 'OTH' });
    for (const project of ['OTH', 'UNK']) {
      expect(await errorOf(engine.packedPage({ project, timeZone: 'UTC' }))).toEqual(
        await errorOf(engine.overview({ project })),
      );
    }
  } finally {
    await fixture.close();
  }
});
