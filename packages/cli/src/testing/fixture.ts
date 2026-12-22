/**
 * A small board the parity cases read: two projects, a hierarchy,
 * tasks in every common state, an artifact, and a seed. Test-only.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { LocalEngine } from '@mimir/core';
import type { DoctorFinding, GitPort, Store } from '@mimir/core';
import { createTestStore } from '@mimir/core/testing';

import { createApp } from '../app';
import { freezeClock } from './clock';
import { engineWork } from './work';

export type ParityBoard = {
  store: Store;
  engine: LocalEngine;
  /**
   * A new Loom CLI over the board, its clone bound to `bound` and reporting `origin`, and its
   * failures reading `argv` as the run's words, when given.
   */
  app: (bound?: string, argv?: readonly string[], origin?: string) => ReturnType<typeof createApp>;
  /** Findings a doctor case adds to a clean diagnosis; clear them after the case. */
  findings: DoctorFinding[];
  /** A scratch directory the cases may write files into. */
  dir: string;
  /** The store's records as they stand, which `parityBoard` copies into a new board. */
  image: () => Uint8Array;
  close: () => Promise<void>;
};

/** A clone that remembers what is written to its git config, bound to `bound` at the start. */
export function writableClone(bound: string | undefined, origin?: string): GitPort {
  let config = bound;
  return {
    originUrl: () => Promise.resolve(origin),
    readConfig: () => Promise.resolve(config),
    writeConfig: (_key, value) => {
      config = value;
      return Promise.resolve(true);
    },
  };
}

/** A git clone stub whose config binds it to `bound`, or leaves it unbound. */
export function boundClone(bound: string | undefined) {
  return {
    originUrl: () => Promise.resolve(undefined),
    readConfig: () => Promise.resolve(bound),
    writeConfig: () => Promise.resolve(false),
  };
}

/** The records every board starts with. */
async function seedBoard(engine: LocalEngine): Promise<void> {
  await engine.create({
    description: 'The work-state store.',
    key: 'MMR',
    name: 'mimir',
    remote: 'git@github.com:dbtlr/mimir.git',
    type: 'project',
  });
  await engine.create({ key: 'XX', name: 'other', type: 'project' });
  const initiative = await engine.create({ parent: 'MMR', title: 'Platform', type: 'initiative' });
  const phase = await engine.create({
    parent: initiative.id,
    target: '2026-11',
    title: 'Skeleton',
    type: 'phase',
  });
  const store1 = await engine.create({
    description: 'Open the store once.\n\nKeep it open.',
    groomed: true,
    parent: phase.id,
    priority: 'p1',
    size: 'small',
    summary: 'one store per run',
    title: 'Wire the store',
    type: 'task',
  });
  const views = await engine.create({ parent: phase.id, title: 'Render views', type: 'task' });
  const ship = await engine.create({
    parent: phase.id,
    priority: 'p0',
    title: 'Ship it',
    type: 'task',
  });
  const blocked = await engine.create({ parent: phase.id, title: 'Wait on review', type: 'task' });
  const finished = await engine.create({ parent: phase.id, title: 'Spike', type: 'task' });
  await engine.create({ parent: phase.id, priority: 'p2', title: 'Tidy docs', type: 'task' });
  await engine.annotate({ content: 'First pass.\nSecond line.', id: store1.id });
  await engine.annotate({ content: 'Settled; one; store.', id: store1.id });
  await engine.tag({ ids: [store1.id, views.id], tags: ['alpha'] });
  await engine.depend({ id: views.id, on: [store1.id] });
  await engine.start({
    harness: 'codex',
    id: ship.id,
    session: 'main-session',
    workerHarness: 'claude',
    workerSession: 'task-worker-session',
  });
  await engine.block({ id: blocked.id, reason: 'needs a reviewer' });
  await engine.start({ id: finished.id });
  await engine.done({ id: finished.id });
  await engine.attach({
    content: '# Notes\n\nThe body.',
    links: [store1.id],
    project: 'MMR',
    summary: 'design notes',
    tags: ['design'],
    title: 'Store notes',
  });
  await engine.seedCreate({
    description: 'Ask the other board for a hook.',
    kind: 'feature',
    project: 'MMR',
    requester: 'XX',
    title: 'A hook',
  });
  const other = await engine.create({ parent: 'XX', title: 'Elsewhere', type: 'initiative' });
  const otherPhase = await engine.create({ parent: other.id, title: 'Far', type: 'phase' });
  await engine.create({ parent: otherPhase.id, title: 'Not ours', type: 'task' });
}

/**
 * A new board: seeded, or with `image` a copy of the board whose `image` it
 * is. A copy has its own store, directory, and findings, so a write to it
 * reaches no other board.
 */
export async function parityBoard(image?: Uint8Array): Promise<ParityBoard> {
  const { close, image: imageOf, store } = await createTestStore(image);
  const findings: DoctorFinding[] = [];
  const engine = new LocalEngine(store);
  if (image === undefined) {
    await seedBoard(engine);
  }
  const dir = mkdtempSync(join(tmpdir(), 'mimir-parity-'));
  let currentBound: string | undefined;
  let currentOrigin: string | undefined;
  let currentArgv: readonly string[] = [];
  const git: GitPort = {
    originUrl: () => Promise.resolve(currentOrigin),
    readConfig: () => Promise.resolve(currentBound),
    writeConfig: (_key, value) => {
      currentBound = value;
      return Promise.resolve(true);
    },
  };
  let cachedApp: ReturnType<typeof createApp> | undefined;
  return {
    app: (bound, argv, origin) => {
      currentBound = bound;
      currentOrigin = origin;
      currentArgv = argv ?? [];
      cachedApp ??= createApp({
        argv: () => currentArgv,
        git,
        machine: { cwd: dir },
        work: engineWork(() => Promise.resolve(engine), findings),
      });
      return cachedApp;
    },
    close: () => {
      rmSync(dir, { force: true, recursive: true });
      return close();
    },
    dir,
    engine,
    findings,
    image: imageOf,
    store,
  };
}

/** A board at the frozen instant, what readying it returned, and a `close` that releases it and thaws the clock. */
export type FrozenBoard<T> = { board: ParityBoard; value: T; close: () => Promise<void> };

/**
 * Freeze the clock, open a board with `open`, and ready it with `ready`. A
 * fault in either closes what opened and thaws the clock before it rethrows,
 * so no setup fault leaves the process clock frozen for later test files.
 */
export async function frozenBoard<T>(
  ready: (board: ParityBoard) => Promise<T>,
  open: () => Promise<ParityBoard> = parityBoard,
): Promise<FrozenBoard<T>> {
  freezeClock(true);
  let board: ParityBoard | undefined;
  try {
    board = await open();
    const value = await ready(board);
    const opened = board;
    return {
      board: opened,
      close: async () => {
        try {
          await opened.close();
        } finally {
          freezeClock(false);
        }
      },
      value,
    };
  } catch (error) {
    try {
      await board?.close();
    } finally {
      freezeClock(false);
    }
    throw error;
  }
}
