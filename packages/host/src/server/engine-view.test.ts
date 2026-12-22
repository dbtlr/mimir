import { describe, expect, test } from 'bun:test';

import { MimirError } from '@mimir/contract';
import type { Engine } from '@mimir/contract';
import {
  createInitiative,
  createPhase,
  createProject,
  createTask,
  LocalEngine,
  updateProject,
} from '@mimir/core';
import { createTestStore } from '@mimir/core/testing';

import { createEngineView, createEngineViews } from './engine-view';
import type { ViewSchemas } from './engine-view';
import { resolveKindSettings } from './kind-settings';
import { createNotifier } from './notifier';
import type { Actor, MutationMarks } from './notifier';

/** Marks that record the order of what a view tells the notifier. */
function recorder() {
  const told: string[] = [];
  const marks: MutationMarks = {
    began: (actor) => void told.push(`began:${actor}`),
    failed: (actor) => void told.push(`failed:${actor}`),
    succeeded: (actor) => void told.push(`succeeded:${actor}`),
  };
  return { marks, told };
}

/** A stand-in Engine whose methods answer from a table and keep their `this`. */
function fakeEngine(answers: Record<string, () => Promise<unknown>>) {
  const engine = {
    console: {
      inbox: () => answers.consoleInbox!(),
      review: () => answers.review!(),
      task: () => answers.consoleTask!(),
    },
    create: () => answers.create!(),
    createOutline: () => answers.createOutline!(),
    getNode: () => answers.getNode!(),
    inbox: () => answers.inbox!(),
    inboxDismiss: () => answers.inboxDismiss!(),
    inboxRead: () => answers.inboxRead!(),
    overturn: () => answers.overturn!(),
    triage: () => answers.triage!(),
  };
  return engine as unknown as Engine;
}

describe('an Engine view', () => {
  test('a mutation is marked began, then succeeded, and returns the Engine result untouched', async () => {
    const result = { id: 'MMR-1' };
    const { marks, told } = recorder();
    const view = createEngineView(fakeEngine({ create: async () => result }), 'other', marks);
    const answered: unknown = await view.create({ key: 'MMR', name: 'x', type: 'project' });
    expect(answered).toBe(result);
    expect(told).toEqual(['began:other', 'succeeded:other']);
  });

  test('a mutation that fails is marked failed and rejects with its own error', async () => {
    const refusal = new MimirError('not_found', 'MMR-9 does not exist');
    const { marks, told } = recorder();
    const view = createEngineView(
      fakeEngine({
        overturn: async () => {
          throw refusal;
        },
      }),
      'operator',
      marks,
    );
    const outcome = await view.overturn({ id: 'MMR-q9' }).catch((error: unknown) => error);
    expect(outcome).toBe(refusal);
    expect(told).toEqual(['began:operator', 'failed:operator']);
  });

  test('a query tells the notifier nothing', async () => {
    const { marks, told } = recorder();
    const view = createEngineView(
      fakeEngine({ getNode: async () => ({}), review: async () => ({}) }),
      'other',
      marks,
    );
    await view.getNode({ id: 'MMR-1' });
    await view.console.review({ timeZone: 'UTC' });
    expect(told).toEqual([]);
  });

  test('a mutation that writes only attention marks tells the notifier nothing', async () => {
    const { marks, told } = recorder();
    const entry = { id: 1 };
    const view = createEngineView(
      fakeEngine({
        consoleInbox: async () => [entry],
        inbox: async () => [entry],
        inboxDismiss: async () => entry,
        inboxRead: async () => entry,
      }),
      'other',
      marks,
    );
    const listed: unknown = await view.inbox({});
    expect(listed).toEqual([entry]);
    await view.inboxRead({ id: 'MMR-1' });
    await view.inboxDismiss({ id: 'MMR-1' });
    const page: unknown = await view.console.inbox({});
    expect(page).toEqual([entry]);
    expect(told).toEqual([]);
  });

  test('triage is marked: its notes can put a task back in the inbox', async () => {
    const { marks, told } = recorder();
    const view = createEngineView(fakeEngine({ triage: async () => ({}) }), 'other', marks);
    await view.triage({ board: 'MMR' });
    expect(told).toEqual(['began:other', 'succeeded:other']);
  });

  test.each([
    [
      'an outline preview',
      (view: Engine, dry: boolean) =>
        view.createOutline({ entries: [], parent: 'MMR-1', preview: dry }),
    ],
    [
      'a triage dry run',
      (view: Engine, dry: boolean) => view.triage({ board: 'MMR', dryRun: dry }),
    ],
  ] as const)('%s writes nothing, so it is no cause of a change', async (_name, call) => {
    const { marks, told } = recorder();
    const answers = { createOutline: async () => ({}), triage: async () => ({}) };
    const view = createEngineView(fakeEngine(answers), 'other', marks);
    await call(view, true);
    expect(told).toEqual([]);
    await call(view, false);
    expect(told).toEqual(['began:other', 'succeeded:other']);
  });

  test('a notifier that throws never changes the write result or error', async () => {
    const throwing: MutationMarks = {
      began: () => {
        throw new Error('notifier fault');
      },
      failed: () => {
        throw new Error('notifier fault');
      },
      succeeded: () => {
        throw new Error('notifier fault');
      },
    };
    const refusal = new Error('write refused');
    const ok = createEngineView(fakeEngine({ create: async () => 'made' }), 'other', throwing);
    const made: unknown = await ok.create({ key: 'MMR', name: 'x', type: 'project' });
    expect(made).toBe('made');
    const bad = createEngineView(
      fakeEngine({
        create: async () => {
          throw refusal;
        },
      }),
      'other',
      throwing,
    );
    expect(
      await bad.create({ key: 'MMR', name: 'x', type: 'project' }).catch((e: unknown) => e),
    ).toBe(refusal);
  });
});

describe('the views by consumer', () => {
  test.each([
    ['console', 'operator'],
    ['t3', 'operator'],
    ['device', 'other'],
    ['accessGrant', 'other'],
    ['agentRuns', 'other'],
  ] as const)('a write through the %s view is the %s actor', async (consumer, actor) => {
    const { marks, told } = recorder();
    const views = createEngineViews(() => fakeEngine({ create: async () => ({}) }), marks);
    const found = views[consumer];
    const view = typeof found === 'function' ? found('laptop') : found;
    await view.create({ key: 'MMR', name: 'x', type: 'project' });
    expect(told).toEqual([`began:${actor}`, `succeeded:${actor}`]);
  });

  test('each caller has one view, built over its own Engine', () => {
    const callers: string[] = [];
    const views = createEngineViews((caller) => {
      callers.push(caller);
      return fakeEngine({});
    }, recorder().marks);
    expect(views.t3).toBe(views.console);
    expect(views.device('laptop')).toBe(views.device('laptop'));
    expect(views.device('phone')).not.toBe(views.device('laptop'));
    // A grant and a device of one name are two callers.
    expect(views.accessGrant('laptop')).not.toBe(views.device('laptop'));
    expect(callers).toEqual([
      'console',
      'agent-run',
      'device:laptop',
      'device:phone',
      'grant:laptop',
    ]);
  });
});

describe('a namespace of the Engine', () => {
  test('a mutation in a nested namespace is marked, and a query in it is not', async () => {
    const engine = {
      extra: { change: async () => 'changed', look: async () => 'looked' },
    } as unknown as Engine;
    const { marks, told } = recorder();
    const view = createEngineView(engine, 'other', marks, {
      flat: {},
      namespaces: {
        extra: { change: { kind: 'mutation' }, look: { kind: 'query' } },
        // The map is typed for the contract's namespaces; a test names its own.
      } as unknown as ViewSchemas['namespaces'],
    });
    const nested = (view as unknown as { extra: Record<string, () => Promise<string>> }).extra;
    expect(await nested.look!()).toBe('looked');
    expect(told).toEqual([]);
    expect(await nested.change!()).toBe('changed');
    expect(told).toEqual(['began:other', 'succeeded:other']);
  });
});

describe('views over a real Engine', () => {
  test('a write through each view is withheld or reported by who made it', async () => {
    const fixture = await createTestStore();
    try {
      const { store } = fixture;
      await createProject(store, { key: 'VEW', name: 'View' });
      const initiative = await createInitiative(store, { projectId: 'VEW', title: 'Plan' });
      const phase = await createPhase(store, { parentId: initiative.id, title: 'Phase' });
      const first = await createTask(store, { parentId: phase.id, title: 'First' });
      const second = await createTask(store, { parentId: phase.id, title: 'Second' });
      await updateProject(store, 'VEW', { briefed: true });
      const brief = await store.briefs.save({
        model: 'writer',
        pageReadAt: '2026-09-03T08:00:00.000Z',
        pieces: [
          {
            action_prompt: null,
            action_statement: null,
            brief: 'The work moved.',
            related_records: [first.id],
            theme: 'momentum',
            title: 'Momentum',
          },
        ],
        project: 'VEW',
        savedAt: '2026-09-03T08:05:00.000Z',
      });
      const engine = new LocalEngine(store);
      let time = 1;
      const timers: (() => void)[] = [];
      const logs: string[] = [];
      const notifier = createNotifier({
        channels: [],
        clearTimer: () => {},
        log: (line) => void logs.push(line),
        monotonicNow: () => time++,
        reads: {
          inbox: () => engine.inbox({}),
          kindSettings: () => resolveKindSettings({ list: async () => [] } as never),
          review: (input) => engine.console.review(input),
        },
        setTimer: (run) => timers.push(run),
        wallNow: () => 0,
      });
      await notifier.boot();
      const as = (actor: Actor) => createEngineView(engine, actor, notifier.marks);
      const closeWindow = async () => {
        timers.splice(0).forEach((run) => run());
        for (let turn = 0; turn < 60; turn += 1) {
          await Promise.resolve();
          await Bun.sleep(0);
        }
      };
      await as('operator').block({ id: first.id, on: 'you', reason: 'Console help' });
      // An agent's inbox call and brief read in the operator's window make the agent no cause
      // of the change.
      await as('other').inbox({});
      await as('other').markBriefRead({ id: brief.id });
      await closeWindow();
      const lines = () =>
        logs.map((line) => {
          const { time: _time, ...rest } = JSON.parse(line) as { time: string };
          return rest;
        });
      expect(lines()).toEqual([{ event: 'needs_you_withheld', ids: first.id }]);
      await as('other').block({ id: second.id, on: 'you', reason: 'Agent help' });
      await closeWindow();
      expect(lines().at(-1)).toEqual({
        count: 2,
        event: 'needs_you_event',
        ids: second.id,
        kind: 'blocked',
        target: `/p/VEW/${second.id.split('-')[1]}`,
      });
      notifier.close();
    } finally {
      await fixture.close();
    }
  });
});
