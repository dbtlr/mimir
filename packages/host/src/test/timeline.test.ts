import { describe, expect, it } from 'vitest';

import { buildFeed, describeTransition, transitionParts } from '../lib/timeline';
import type { HistoryEntry } from '../lib/timeline';

const started: HistoryEntry = {
  at: new Date('2026-06-02T09:00:00.000Z'),
  caller: null,
  from: 'todo',
  kind: 'lifecycle',
  reason: null,
  to: 'in_progress',
};
const parked: HistoryEntry = {
  at: new Date('2026-06-04T09:00:00.000Z'),
  caller: null,
  from: 'none',
  kind: 'hold',
  reason: 'waiting on Saga',
  to: 'parked',
};

describe('buildFeed', () => {
  it('merges the creation anchor, transitions, and notes oldest-first', () => {
    const feed = buildFeed(
      new Date('2026-06-01T10:00:00.000Z'),
      [parked, started],
      [{ content: 'looked into the facet', createdAt: new Date('2026-06-03T09:00:00.000Z') }],
    );

    expect(feed.map((item) => item.variant)).toStrictEqual([
      'created',
      'transition',
      'annotation',
      'transition',
    ]);
    expect(feed.map((item) => item.at.toISOString())).toStrictEqual([
      '2026-06-01T10:00:00.000Z',
      '2026-06-02T09:00:00.000Z',
      '2026-06-03T09:00:00.000Z',
      '2026-06-04T09:00:00.000Z',
    ]);
  });

  it('is just the creation anchor when there is no history or notes', () => {
    const createdAt = new Date('2026-06-01T10:00:00.000Z');
    expect(buildFeed(createdAt, undefined, undefined)).toStrictEqual([
      { at: createdAt, sort: createdAt.getTime(), variant: 'created' },
    ]);
  });
});

test('names reservation and cancellation transitions', () => {
  expect(describeTransition({ ...started, to: 'queued' })).toStrictEqual({ label: 'Queued' });
  expect(describeTransition({ ...started, from: 'queued', to: 'todo' })).toStrictEqual({
    label: 'Unqueued',
  });
});

test('names staging, its return, and completion from staged', () => {
  expect(describeTransition({ ...started, from: 'under_review', to: 'staged' })).toStrictEqual({
    label: 'Staged',
  });
  expect(describeTransition({ ...started, from: 'staged', to: 'in_progress' })).toStrictEqual({
    label: 'Changes requested',
  });
  expect(describeTransition({ ...started, from: 'staged', to: 'done' })).toStrictEqual({
    label: 'Completed',
  });
});

test('names explicit session ownership reassignment', () => {
  expect(describeTransition({ ...started, from: '{}', kind: 'assignment', to: '{}' }).label).toBe(
    'Session assignment changed',
  );
});

test('shows both sides of a worker reassignment, each session its role and its handle', () => {
  const before = {
    harness: 'codex',
    session: 'conversation',
    worker_harness: 'claude',
    worker_session: 'first',
  };
  const after = { ...before, worker_session: 'second' };
  const parts = transitionParts({
    ...started,
    from: JSON.stringify(before),
    kind: 'assignment',
    to: JSON.stringify(after),
  });
  expect(parts.detail).toBeUndefined();
  expect(parts.handles).toStrictEqual([]);
  expect(parts.reassigned).toStrictEqual({
    from: [
      { handle: 'codex/conversation', role: 'Main' },
      { handle: 'claude/first', role: 'Worker' },
    ],
    to: [
      { handle: 'codex/conversation', role: 'Main' },
      { handle: 'claude/second', role: 'Worker' },
    ],
  });
});

test('an assignment side with no session is empty, and one that does not parse keeps its text', () => {
  expect(
    transitionParts({ ...started, from: '{}', kind: 'assignment', to: 'not json' }).reassigned,
  ).toStrictEqual({ from: [], to: 'not json' });
});

test('a start carries its sessions as a role and a handle, a handle with no harness alone', () => {
  expect(
    transitionParts({
      ...started,
      handles: { session: 'conversation', worker_harness: 'claude', worker_session: 'build' },
    }).handles,
  ).toStrictEqual([
    { handle: 'conversation', role: 'Main' },
    { handle: 'claude/build', role: 'Worker' },
  ]);
});
