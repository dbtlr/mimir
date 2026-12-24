import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test';

import type { EngineInput } from '@mimir/contract';

import { LocalEngine } from './engine';
import { errorOf, sqliteOnly } from './testing/conformance';
import type { Instance } from './testing/conformance';
import { approveGuidanceChange } from './testing/guidance';

const session = 'agent-1';
const FIRST = '2026-01-01T00:00:00.000Z';
const SECOND = '2026-02-01T00:00:00.000Z';

/** A new rule, as a change drafts it. */
const adding = (title: string) =>
  ({
    action: 'add',
    applies_to: 'Everything',
    kind: 'principle',
    title,
    why: 'It matters',
    wording: 'Do it.',
  }) as const;

describe.each(sqliteOnly)('guidance reads ($name)', (backend) => {
  let f: Instance;
  let e: LocalEngine;

  // g1 is in force at v2 with a draft in the open GDN-c4; g2 is retired; g3 is proposed and free.
  beforeAll(async () => {
    f = await backend.make();
    e = new LocalEngine(f.store);
    const opening = (drafts: EngineInput<'guidanceOpen'>['drafts'], project = 'GDN') =>
      e.guidanceOpen({ drafts, project, reason: 'r', session, title: 't' });
    await e.create({ key: 'GDN', name: 'Guidance', type: 'project' });
    await e.create({ key: 'OLD', name: 'Archived', type: 'project' });
    await opening([adding('Old')], 'OLD');
    await e.archive({ id: 'OLD' });
    await opening([adding('First'), adding('Second')]);
    setSystemTime(new Date(FIRST));
    await approveGuidanceChange(f, 'GDN-c1');
    await opening([
      {
        action: 'reword',
        base_version: 1,
        replaces: 'GDN-g2',
        rule: 'GDN-g1',
        title: 'First, again',
      },
      { action: 'retire', base_version: 1, rule: 'GDN-g2' },
    ]);
    setSystemTime(new Date(SECOND));
    await approveGuidanceChange(f, 'GDN-c2');
    setSystemTime();
    await opening([adding('Third')]);
    await e.guidanceDecline({ id: 'GDN-c3', reason: 'No', revision: 1 });
    await opening([{ action: 'reword', base_version: 2, rule: 'GDN-g1', title: 'Drafted' }]);
  });
  afterAll(async () => {
    await f.close();
  });

  test('a rule in force answers with that version, its holder, and nothing it was not asked for', async () => {
    const rule = await e.getGuidanceRule({ id: 'GDN-g1' });
    expect(rule).toMatchObject({
      current_version: 2,
      held_by: 'GDN-c4',
      retired_at: null,
      state: 'in_force',
      version: {
        applies_to: 'Everything',
        change_id: 'GDN-c2',
        replaces: 'GDN-g2',
        settled_at: new Date(SECOND),
        title: 'First, again',
        version: 2,
      },
    });
    for (const field of ['draft', 'history', 'versions']) {
      expect(rule).not.toHaveProperty(field);
    }
    expect(JSON.stringify(rule)).not.toContain('Drafted');
  });

  test('a rule that is not in force answers with its state and no text', async () => {
    expect(await e.getGuidanceRule({ id: 'GDN-g2' })).toMatchObject({
      current_version: 1,
      held_by: null,
      retired_at: new Date(SECOND),
      state: 'retired',
      version: null,
    });
    expect(await e.getGuidanceRule({ draft: true, id: 'GDN-g3' })).toMatchObject({
      current_version: null,
      draft: null,
      state: 'proposed',
      version: null,
    });
  });

  test('an earlier version, the draft, and the history are each asked for', async () => {
    const asked = { draft: true, history: true, id: 'GDN-g1', version: 1 };
    const rule = await e.getGuidanceRule(asked);
    expect(rule.version).toMatchObject({ settled_at: new Date(FIRST), title: 'First', version: 1 });
    expect(rule.draft).toMatchObject({ rule: 'GDN-g1', state: 'held', title: 'Drafted' });
    expect(rule.versions?.map(({ version }) => version)).toEqual([2, 1]);
    expect(rule.history?.map(({ change_id, to_value }) => [change_id, to_value])).toEqual([
      ['GDN-c1', 'added'],
      ['GDN-c2', 'added'],
      ['GDN-c4', 'added'],
    ]);
    expect((await e.getGuidanceRule({ id: 'GDN-g2', version: 1 })).version?.title).toBe('Second');
    expect(await errorOf(e.getGuidanceRule({ id: 'GDN-g1', version: 9 }))).toMatchObject({
      code: 'not_found',
      message: "GDN-g1 v9 doesn't exist",
    });
  });

  test('a change adds its history and removed drafts only when asked', async () => {
    const change = await e.getGuidanceChange({ id: 'GDN-c1' });
    expect(change.lifecycle).toBe('approved');
    expect(change.drafts.map(({ rule, state }) => [rule, state])).toEqual([
      ['GDN-g1', 'closed'],
      ['GDN-g2', 'closed'],
    ]);
    expect(change).not.toHaveProperty('history');
    expect(change).not.toHaveProperty('removed_drafts');
    const whole = await e.getGuidanceChange({ history: true, id: 'GDN-c1' });
    expect(whole.history).toHaveLength(3);
    expect(whole.removed_drafts).toEqual([]);
  });

  test('an id of another kind is refused, and an unknown or archived one is not found', async () => {
    for (const id of ['GDN', 'GDN-1', 'GDN-c1', 'nonsense']) {
      expect((await errorOf(e.getGuidanceRule({ id }))).code).toBe('validation');
    }
    expect((await errorOf(e.getGuidanceChange({ id: 'GDN-g1' }))).code).toBe('validation');
    for (const read of [
      e.getGuidanceRule({ id: 'GDN-g9' }),
      e.getGuidanceRule({ id: 'OLD-g1' }),
      e.getGuidanceChange({ id: 'GDN-c9' }),
      e.getGuidanceChange({ id: 'OLD-c1' }),
      e.guidanceRules({ project: 'OLD' }),
      e.guidanceChanges({ project: 'ZZZ' }),
    ]) {
      expect((await errorOf(read)).code).toBe('not_found');
    }
  });

  test('no other read shows guidance', async () => {
    const found = await e.search({ project: 'GDN', query: 'First' });
    const page = await e.packedPage({ project: 'GDN', timeZone: 'UTC' });
    const overview = await e.overview({ project: 'GDN' });
    expect(found.items).toEqual([]);
    expect(JSON.stringify([page, overview])).not.toMatch(/First|Drafted|GDN-[cg]\d/);
  });
});
