import type { EngineInput } from '@mimir/contract';

import { LocalEngine } from '../engine';
import type { Instance } from './conformance';
import {
  approveGuidanceChange,
  checkGuidanceChange,
  checkTaskAsRead,
  readForCheck,
} from './guidance';

type DraftInput = EngineInput<'guidanceDraft'>['draft'];

/** A draft of a new rule whose every text names it. */
export const addingRule = (name: string, more: Partial<DraftInput> = {}): DraftInput => ({
  action: 'add',
  applies_to: `Work on ${name}`,
  kind: 'principle',
  title: `Rule ${name}`,
  why: `Because of ${name}`,
  wording: `Do ${name}.`,
  ...more,
});

/**
 * A board that holds every state guidance can be in, written through the Engine
 * and checked and ruled on by the functions of `./guidance`:
 *
 * - GDN-g1 is in force at v2, with tags, relations and both kinds of source;
 *   g2, g3, g5, g6 are in force; g4 is retired and g7 took over from it; g8 is
 *   proposed and free; g9 is proposed and held; g10 is proposed and was removed.
 * - c1 to c3 are approved, c4 withdrawn, c5 open, c6 declined, c7 open.
 * - g2 joined c5, left it, joined c6, and joined c5 again when c6 closed, so its
 *   newest draft is in the older change.
 * - c6's closed draft and c7's removed one name a `replaces` rule that stayed in
 *   force.
 * - c5 was checked twice. The operator sent it back after the first check, whose
 *   one finding was left open. The second read it before its last edit, and one
 *   of its two findings has no answer. c7 has a check that never finished,
 *   which says where it ran.
 * - c4 links two tasks and OTH's seed as the work that follows.
 * - GDN-3 was checked before c3 reworded g1, then the operator let it depart from g2, and
 *   a last check carried that. GDN-4 was never checked.
 * - OTH-g1 and OTH-c1 are a second project's, written between GDN's.
 */
export async function seedGuidanceBoard({ store }: Pick<Instance, 'store'>) {
  const console_ = new LocalEngine(store.withCaller('console'));
  const agent = new LocalEngine(store.withCaller('grant:guide'));
  const open = (drafts: DraftInput[], session: string, project = 'GDN') =>
    agent.guidanceOpen({ drafts, project, reason: 'The rules moved', session, title: 'Revise' });

  await console_.create({ key: 'GDN', name: 'Guidance', type: 'project' });
  await console_.create({ parent: 'GDN', title: 'Plan', type: 'initiative' });
  await console_.create({ parent: 'GDN-1', title: 'Phase', type: 'phase' });
  await console_.create({ parent: 'GDN-2', title: 'Task', type: 'task' });
  await console_.create({ parent: 'GDN-2', title: 'Later task', type: 'task' });
  await console_.attach({ content: 'Body', links: ['GDN-3'], title: 'Spec' });
  await console_.create({ key: 'OTH', name: 'Other', type: 'project' });
  await console_.create({ parent: 'OTH', title: 'Plan', type: 'initiative' });

  await open(
    ['one', 'two', 'three', 'four', 'five', 'six'].map((name) => addingRule(name)),
    's1',
  );
  await approveGuidanceChange({ store }, 'GDN-c1', { note: 'The first rules' });
  await open(
    [
      { action: 'retire', base_version: 1, rule: 'GDN-g4' },
      addingRule('seven', { replaces: 'GDN-g4' }),
    ],
    's1',
  );
  await approveGuidanceChange({ store }, 'GDN-c2');
  await checkTaskAsRead(agent, 'GDN-3', { relies_on: ['GDN-g7', 'GDN-g1'], session: 's1' });
  await open([addingRule('one', { kind: 'branding' })], 's9', 'OTH');
  await open(
    [{ action: 'reword', base_version: 1, rule: 'GDN-g1', title: 'Rule one, again' }],
    's2',
  );
  await approveGuidanceChange({ store }, 'GDN-c3');
  await open([addingRule('eight', { kind: 'architecture' })], 's2');
  await console_.guidanceWithdraw({ id: 'GDN-c4', reason: 'Too early' });

  await open(
    [
      { action: 'reword', base_version: 1, rule: 'GDN-g2', why: 'A first reason' },
      { action: 'retire', base_version: 1, rule: 'GDN-g3' },
      addingRule('nine', { kind: 'product', replaces: 'GDN-g3' }),
    ],
    's3',
  );
  await checkGuidanceChange({ store }, 'GDN-c5', { findings: ['g2 says two things'] });
  await agent.guidanceAnswer({
    answer: 'left_open',
    check: 1,
    finding: 1,
    id: 'GDN-c5',
    reason: 'One needs the other',
    session: 's3',
  });
  await console_.guidanceSendBack({ id: 'GDN-c5', reason: 'Take g2 out', revision: 1 });
  await agent.guidanceRemove({ id: 'GDN-c5', rule: 'GDN-g2', session: 's4' });
  await checkGuidanceChange({ store }, 'GDN-c5', { findings: ['g9 is vague', 'g3 is used'] });
  await open(
    [
      { action: 'retire', base_version: 1, rule: 'GDN-g5' },
      { action: 'reword', base_version: 1, replaces: 'GDN-g5', rule: 'GDN-g2' },
    ],
    's5',
  );
  await console_.guidanceDecline({ id: 'GDN-c6', reason: 'Both stay', revision: 1 });
  await console_.guidanceDraft({
    draft: { action: 'reword', base_version: 1, rule: 'GDN-g2', why: 'A second reason' },
    id: 'GDN-c5',
  });
  await console_.guidanceDraft({
    draft: { edit: 2, rule: 'GDN-g2', why: 'A third reason' },
    id: 'GDN-c5',
  });
  await agent.guidanceEditChange({
    id: 'GDN-c5',
    revision: 4,
    session: 's7',
    title: 'Revise again',
  });
  await console_.guidanceAnswer({ answer: 'fixed', check: 2, finding: 1, id: 'GDN-c5' });

  await open(
    [
      { action: 'retire', base_version: 1, rule: 'GDN-g6' },
      addingRule('ten', { replaces: 'GDN-g6' }),
      { action: 'reword', base_version: 2, rule: 'GDN-g1', wording: 'Do it a third way.' },
    ],
    's6',
  );
  await agent.guidanceRemove({ id: 'GDN-c7', rule: 'GDN-g10', session: 's6' });
  await agent.guidanceRemove({ id: 'GDN-c7', rule: 'GDN-g6', session: 's6' });

  await agent.guidanceStartCheck({ harness: 't3', host: 'env-1', id: 'GDN-c7', session: 's8' });

  await console_.seedCreate({ kind: 'idea', project: 'OTH', title: 'Ask' });
  await agent.guidanceFollowUps({ follow_ups: ['OTH-s1', 'GDN-4', 'GDN-3'], id: 'GDN-c4' });

  await console_.exceptTask({
    ...(await readForCheck(console_, 'GDN-3')),
    departs_from: ['GDN-g2'],
    reason: 'Until the parser moves',
  });
  await checkTaskAsRead(agent, 'GDN-3', { session: 's4' });

  // Tags and links given out of order: a document lists each in one order.
  await console_.guidanceEditRule({
    id: 'GDN-g1',
    relate: ['GDN-g10', 'GDN-g2'],
    source: ['GDN-a1', 'GDN-4', 'GDN-3'],
    tag: ['zeta', 'Draft', 'api'],
  });
  await agent.guidanceEditRule({ id: 'GDN-g4', kind: 'architecture', relate: ['GDN-g2'] });
}
