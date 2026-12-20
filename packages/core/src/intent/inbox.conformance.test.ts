import { afterAll, beforeAll, expect, test } from 'bun:test';

import type { BriefPiece } from '@mimir/contract';

import { createInitiative, createPhase, createProject, createTask } from '../create';
import { LocalEngine } from '../engine';
import { archiveProject, blockTask, groomTasks, updateNode, updateProject } from '../mutations';
import type { Instance } from '../testing/conformance';
import { sqliteOnly } from '../testing/conformance';
import { nodeIdOf, projectIdOf } from '../testing/store';
import { inboxMembersOf } from './inbox';
import { reviewOf } from './index';

/**
 * The inbox's members across projects: the needs-you set plus unread briefs,
 * sorted by kind. One shared board is built once; every case only reads it.
 */

const PIECE: BriefPiece = {
  action_prompt: null,
  action_statement: null,
  brief: 'The work moved.',
  related_records: [],
  theme: 'momentum',
  title: 'Momentum',
};

type BoardIds = Record<
  'answers' | 'brief' | 'decision' | 'holding' | 'member' | 'plain' | 'stopped',
  string
>;
type Board = { instance: Instance; ids: BoardIds };

const sorted = (ids: Iterable<string>): string[] => [...ids].toSorted();

async function phaseOf(store: Instance['store'], key: string): Promise<string> {
  await createProject(store, { key, name: key });
  const init = await createInitiative(store, {
    projectId: await projectIdOf(store, key),
    title: 'init',
  });
  const phase = await createPhase(store, {
    parentId: await nodeIdOf(store, `${key}-${String(init.seq)}`),
    title: 'phase',
  });
  return `${key}-${String(phase.seq)}`;
}

async function taskIn(store: Instance['store'], phase: string, title: string): Promise<string> {
  const node = await createTask(store, { parentId: await nodeIdOf(store, phase), title });
  return node.id;
}

async function buildBoard(instance: Instance): Promise<Board> {
  const { store } = instance;
  const engine = new LocalEngine(store);
  const aaa = await phaseOf(store, 'AAA');
  const bbb = await phaseOf(store, 'BBB');
  const old = await phaseOf(store, 'OLD');
  const holding = await taskIn(store, aaa, 'urgent');
  await updateNode(store, holding, { priority: 'p0' });
  await blockTask(store, holding, 'need a key', 'you');
  const plain = await taskIn(store, aaa, 'plain');
  await blockTask(store, plain, 'need a key', 'you');
  const others = await taskIn(store, aaa, 'others');
  await blockTask(store, others, 'vendor', 'others');
  const answers = await taskIn(store, bbb, 'questions');
  await groomTasks(store, [answers], 'needs_answers', 'Which API?');
  // A member of a live delivery holds up that delivery's work, whatever else is true of it.
  const member = await taskIn(store, bbb, 'member');
  await blockTask(store, member, 'need a key', 'you');
  await engine.deliveryCreate({ phase: bbb, tasks: [member], title: 'run' });
  const stopped = await engine.deliveryCreate({ phase: aaa, tasks: [], title: 'stuck' });
  await engine.deliveryBlock({ id: stopped.id, reason: 'CI down' });
  const elsewhere = await engine.deliveryCreate({ phase: aaa, tasks: [], title: 'vendor' });
  await engine.deliveryBlock({ id: elsewhere.id, on: 'others', reason: 'vendor' });
  const decision = await engine.decide({
    class: 'other',
    options: ['Yes', 'No'],
    project: 'BBB',
    question: 'Proceed?',
    recommended: 1,
  });
  await updateProject(store, 'BBB', { briefed: true });
  const brief = await engine.saveBrief({
    brief: { pieces: [{ ...PIECE, related_records: [answers] }], project: 'BBB' },
    model: 'writer',
    page_read_at: new Date('2020-03-01T08:00:00.000Z'),
    project: 'BBB',
  });
  const hidden = await taskIn(store, old, 'hidden');
  await blockTask(store, hidden, 'archived', 'you');
  await archiveProject(store, 'OLD');
  return {
    ids: {
      answers,
      brief: brief.id,
      decision: decision.id,
      holding,
      member,
      plain,
      stopped: stopped.id,
    },
    instance,
  };
}

// oxlint-disable-next-line vitest/prefer-each
for (const backend of sqliteOnly) {
  let board: Board;
  beforeAll(async () => {
    board = await buildBoard(await backend.make());
  });
  afterAll(async () => {
    await board.instance.close();
  });

  test(`${backend.name}: members span the active projects in kind order and skip an archived one`, async () => {
    const members = await inboxMembersOf(board.instance.store);
    const { answers, brief, holding, member, plain, stopped } = board.ids;
    expect(members.map((m) => [m.subject, m.kind, m.project])).toEqual([
      [holding, 'blocked_holding', 'AAA'],
      [member, 'blocked_holding', 'BBB'],
      [plain, 'blocked', 'AAA'],
      [stopped, 'delivery_stopped', 'AAA'],
      ['BBB', 'decisions', 'BBB'],
      [answers, 'needs_answers', 'BBB'],
      [brief, 'brief', 'BBB'],
    ]);
    expect(members.every((m) => m.project !== 'OLD')).toBe(true);
    expect(members.find((m) => m.subject === 'BBB')?.decisions?.map((d) => d.id)).toEqual([
      board.ids.decision,
    ]);
    expect(members.find((m) => m.subject === answers)?.awaiting).toBe(false);
  });

  test(`${backend.name}: narrowing to one project keeps only its members`, async () => {
    const members = await inboxMembersOf(board.instance.store, { project: 'BBB' });
    expect(members.map((m) => m.kind)).toEqual([
      'blocked_holding',
      'decisions',
      'needs_answers',
      'brief',
    ]);
  });

  test(`${backend.name}: task and delivery members equal the review page's needs-you queue`, async () => {
    const [members, report] = await Promise.all([
      inboxMembersOf(board.instance.store),
      reviewOf(board.instance.store, new Map()),
    ]);
    expect(
      sorted(
        members
          .filter((m) =>
            ['blocked_holding', 'blocked', 'delivery_stopped', 'needs_answers'].includes(m.kind),
          )
          .map((m) => m.subject),
      ),
    ).toEqual(sorted(report.queue.filter((q) => q.kind !== 'decision').map((q) => q.id)));
  });
}
