import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';

import { LocalEngine } from '../engine';
import { errorOf, sqliteOnly, withoutStamp } from '../testing/conformance';
import type { Instance } from '../testing/conformance';
import { checkGuidanceChange } from '../testing/guidance';
import { addingRule } from '../testing/guidance-board';

/*
 * A guidance change that awaits the operator, as the needs-you set and the inbox
 * show it. When a change awaits the operator is `guidance/state.test.ts`.
 */

const CHANGE = 'GDN-c1';
const BASE = Date.UTC(2026, 11, 20, 9, 0, 0);
const at = (minute: number): string => new Date(BASE + minute * 60_000).toISOString();
const clock = (minute: number): void => {
  setSystemTime(new Date(BASE + minute * 60_000));
};

describe.each(sqliteOnly)('a guidance change in the inbox ($name)', (backend) => {
  let f: Instance;
  let e: LocalEngine;

  const edit = async (title: string) => {
    const { drafts } = await e.getGuidanceChange({ id: CHANGE });
    const { edit: over = 0, rule } = drafts[0] ?? {};
    await e.guidanceDraft({ draft: { edit: over, rule, title }, id: CHANGE, session: 'author' });
  };
  const inbox = () => e.inbox({ project: 'GDN' });

  beforeEach(async () => {
    clock(0);
    f = await backend.make();
    e = new LocalEngine(f.store);
    await e.create({ key: 'GDN', name: 'Guidance', type: 'project' });
    await e.create({ parent: 'GDN', title: 'Plan', type: 'initiative' });
    await e.create({ parent: 'GDN-1', title: 'Phase', type: 'phase' });
    await e.guidanceOpen({
      drafts: [addingRule('one'), addingRule('two')],
      project: 'GDN',
      reason: 'r',
      session: 'author',
      title: 'Whole  cells',
    });
  });
  afterEach(async () => {
    setSystemTime();
    await f.close();
  });

  test('has an entry exactly while it awaits the operator', async () => {
    expect(await inbox()).toEqual([]);
    clock(1);
    await checkGuidanceChange(f, CHANGE);
    clock(2);
    expect(await inbox()).toMatchObject([
      {
        clearing: 'persistent',
        kind: 'guidance_change',
        project: 'GDN',
        started_at: at(2),
        subject: CHANGE,
        title: 'Whole cells',
      },
    ]);
    expect(await e.console.inbox({})).toMatchObject([
      { project_name: 'Guidance', rules: ['GDN-g1', 'GDN-g2'], subject: CHANGE },
    ]);
    // Reading it keeps it, and an edit ends it.
    await e.inboxRead({ id: CHANGE });
    expect(await inbox()).toMatchObject([{ read_at: at(2) }]);
    await edit('Else');
    expect(await inbox()).toEqual([]);
    await checkGuidanceChange(f, CHANGE);
    expect(await inbox()).toMatchObject([{ read_at: null }]);
    await e.guidanceApprove({ id: CHANGE, revision: 2, settled_checks: 2 });
    expect(await inbox()).toEqual([]);
  });

  test('once dismissed stays out through another clean check, and comes back when it returns', async () => {
    await checkGuidanceChange(f, CHANGE);
    clock(1);
    expect(await e.inboxDismiss({ id: CHANGE })).toMatchObject({
      dismissed_at: at(1),
      title: 'Whole cells',
    });
    clock(2);
    await checkGuidanceChange(f, CHANGE);
    expect(await inbox()).toEqual([]);
    // It left and came back with no inbox check between.
    clock(3);
    await e.guidanceSendBack({ id: CHANGE, reason: 'Say which', revision: 1 });
    clock(4);
    await checkGuidanceChange(f, CHANGE);
    clock(5);
    expect(await inbox()).toMatchObject([{ read_at: null, started_at: at(5) }]);
  });

  test('is marked without a change to any record, and only while it has an entry', async () => {
    expect(await e.inboxRead({ id: CHANGE })).toBeNull();
    await checkGuidanceChange(f, CHANGE);
    const before = withoutStamp(await f.store.export());
    clock(1);
    await e.inboxRead({ id: CHANGE });
    await e.inboxDismiss({ id: CHANGE });
    expect(withoutStamp(await f.store.export())).toEqual(before);
    expect((await errorOf(e.inboxRead({ id: 'GDN-c9' }))).code).toBe('not_found');
    expect(await errorOf(e.inboxDismiss({ id: 'GDN-g1' }))).toMatchObject({
      code: 'validation',
      hint: expect.stringContaining('guidance change'),
    });
  });

  test('needs you between blocks and questions, in its project and in no phase', async () => {
    for (const title of ['Blocked', 'Question']) {
      await e.create({ parent: 'GDN-2', title, type: 'task' });
    }
    await e.block({ id: 'GDN-3', on: 'you', reason: 'Help' });
    await e.groom({ ids: ['GDN-4'], note: 'Which?', state: 'needs_answers' });
    clock(1);
    await checkGuidanceChange(f, CHANGE);
    const { needsYou, queue } = await e.console.review({ timeZone: 'UTC' });
    expect(queue).toEqual([
      { id: 'GDN-3', kind: 'task' },
      { id: CHANGE, kind: 'guidance_change' },
      { id: 'GDN-4', kind: 'task' },
    ]);
    const row = {
      change: {
        awaiting_since: new Date(at(1)),
        id: CHANGE,
        project: 'GDN',
        revision: 1,
        rules: ['GDN-g1', 'GDN-g2'],
        seq: 1,
        title: 'Whole  cells',
      },
      kind: 'guidance_change' as const,
    };
    expect(needsYou[0]?.rows[1]).toEqual(row);
    const work = await e.console.projectWork({ project: 'GDN', timeZone: 'UTC' });
    expect(work.needsYou[1]).toEqual(row);
    for (const id of ['GDN-1', 'GDN-2']) {
      const { needsYou: rows } = await e.console.nodeWork({ id, timeZone: 'UTC' });
      expect(rows.map(({ kind }) => kind)).toEqual(['task', 'task']);
    }
    await e.archive({ id: 'GDN' });
    expect((await e.console.review({ timeZone: 'UTC' })).queue).toEqual([]);
    expect(await e.console.inbox({})).toEqual([]);
  });
});
