import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import type { EngineInput } from '@mimir/contract';

import { LocalEngine } from './engine';
import { errorOf, sqliteInstance, withoutStamp } from './testing/conformance';
import type { Instance } from './testing/conformance';
import { approveGuidanceChange, checkTaskAsRead, readForCheck } from './testing/guidance';
import { addingRule } from './testing/guidance-board';

/*
 * The verbs that need a task check (docs/schema/task-checks.md, "Where a check is
 * needed"), each deciding in its own transaction. Which standing holds which verb is a
 * pure table in guidance/task-standing.test.ts, and the race of a start is in store-sqlite.
 */

const TASK = 'AUR-3';
const project = 'AUR';

let fixture: Instance;
let agent: LocalEngine;

async function approve(...drafts: EngineInput<'guidanceDraft'>['draft'][]): Promise<void> {
  const opening = { drafts, project, reason: 'r', session: 'author', title: 't' };
  await approveGuidanceChange(fixture, (await agent.guidanceOpen(opening)).id);
}
const retireFirst = { action: 'retire', base_version: 1, rule: 'AUR-g1' } as const;
const edit = () => agent.update({ id: TASK, title: 'Read TSV' });
const board = async () => withoutStamp(await fixture.store.export());

/** Run a verb that must be refused, and return why once the board is seen to be as it was. */
async function refused(verb: () => Promise<unknown>) {
  const before = await board();
  const { code, hint, message } = await errorOf(verb());
  expect(await board()).toEqual(before);
  return { code, hint, message };
}

const HINT =
  'read how AUR-3 stands with get (column or view guidance), compare the title and description it gives with the rules, and record a check with check, or check_task over MCP';

beforeEach(async () => {
  fixture = await sqliteInstance();
  agent = new LocalEngine(fixture.store.withCaller('device:laptop'));
  await agent.create({ key: project, name: 'Aurora', type: 'project' });
  await agent.create({ parent: project, title: 'Plan', type: 'initiative' });
  await agent.create({ parent: 'AUR-1', title: 'Phase', type: 'phase' });
  await agent.create({ parent: 'AUR-2', title: 'Read CSV', type: 'task' });
});
afterEach(() => fixture.close());

/** Each standing, how a task gets there, and what the refusal says it lacks, or null for none. */
const STANDINGS: [string, () => Promise<unknown>, string | null][] = [
  ['in a project with no rule', async () => undefined, null],
  [
    'whose last rule was retired',
    async () => {
      await approve(addingRule('one'));
      await approve(retireFirst);
    },
    null,
  ],
  ['never checked', () => approve(addingRule('one')), 'never checked'],
  [
    'checked and current',
    async () => {
      await approve(addingRule('one'));
      await checkTaskAsRead(agent, TASK);
    },
    null,
  ],
  [
    'with changed rules',
    async () => {
      await approve(addingRule('one'), addingRule('two'));
      await checkTaskAsRead(agent, TASK);
      await approve(retireFirst, addingRule('three'));
    },
    'rules changed since its check: AUR-g1 retired, AUR-g3 new',
  ],
  [
    'edited',
    async () => {
      await approve(addingRule('one'));
      await checkTaskAsRead(agent, TASK);
      await edit();
    },
    'edited since its check',
  ],
  [
    'edited, with a changed rule',
    async () => {
      await approve(addingRule('one'));
      await checkTaskAsRead(agent, TASK);
      await edit();
      await approve(addingRule('two'));
    },
    'edited since its check; rules changed since its check: AUR-g2 new',
  ],
];

describe.each(STANDINGS)('a task %s', (_name, stand, lacks) => {
  test('is started from the queue or refused, and is queued either way', async () => {
    await stand();
    await agent.queue({ harness: 't3', id: TASK, session: 's' });
    const start = () => agent.start({ host: 'laptop', id: TASK });
    if (lacks !== null) {
      expect(await refused(start)).toEqual({
        code: 'conflict',
        hint: HINT,
        message: `AUR-3 needs a check against the rules before start: ${lacks}`,
      });
      await checkTaskAsRead(agent, TASK);
    }
    expect((await start()).lifecycle).toBe('in_progress');
  });

  test('is reopened from abandoned or refused in the same way', async () => {
    await stand();
    await agent.abandon({ id: TASK, reason: 'Not now' });
    const reopen = () => agent.reopen({ id: TASK, reason: 'Wanted after all' });
    if (lacks !== null) {
      expect(await refused(reopen)).toEqual({
        code: 'conflict',
        hint: HINT,
        message: `AUR-3 needs a check against the rules before reopen: ${lacks}`,
      });
      await checkTaskAsRead(agent, TASK);
    }
    expect((await reopen()).lifecycle).toBe('in_progress');
  });
});

test('a done task is reopened, and a task under review returned, whatever the rules say', async () => {
  await agent.start({ id: TASK });
  await agent.submit({ id: TASK });
  await approve(addingRule('one'));
  expect((await agent.return({ id: TASK })).lifecycle).toBe('in_progress');
  await agent.done({ id: TASK });
  expect((await agent.reopen({ id: TASK })).lifecycle).toBe('in_progress');
});

test('a check read before an approval or an edit does not let the start through', async () => {
  await approve(addingRule('one'));
  for (const write of [() => approve(addingRule('two')), edit]) {
    const read = await readForCheck(agent, TASK);
    await write();
    expect((await refused(() => agent.checkTask({ ...read, session: 's' }))).code).toBe('conflict');
    expect((await refused(() => agent.start({ id: TASK }))).code).toBe('conflict');
  }
});

const ids = (tasks: readonly { id: string }[]) => tasks.map(({ id }) => id);

test('the first task in every order stays first when it is out of date, and its start is refused', async () => {
  for (const title of ['Second', 'Reserved', 'Reserved second']) {
    await agent.create({ parent: 'AUR-2', title, type: 'task' });
  }
  const reserved = ['AUR-5', 'AUR-6'];
  const delivery = await agent.deliveryCreate({ phase: 'AUR-2', tasks: reserved, title: 'd' });
  await approve(addingRule('one'));
  for (const id of [TASK, 'AUR-4', ...reserved]) {
    await checkTaskAsRead(agent, id);
  }
  await edit();
  await agent.update({ id: 'AUR-5', title: 'Edited' });

  const next = await agent.next({ project });
  const within = await agent.next({ delivery: delivery.id, project });
  const overview = await agent.overview({ project });
  expect([ids(next.items), ids(overview.next.tasks)]).toEqual([
    [TASK, 'AUR-4'],
    [TASK, 'AUR-4'],
  ]);
  expect(ids(within.items)).toEqual(reserved);
  for (const [first] of [next.items, within.items]) {
    expect(first?.guidance?.state).toBe('outdated');
    expect((await refused(() => agent.start({ id: first?.id ?? '' }))).code).toBe('conflict');
  }
  expect((await agent.start({ id: 'AUR-4' })).lifecycle).toBe('in_progress');
});
