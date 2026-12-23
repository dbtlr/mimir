/**
 * Writes a scratch store whose guidance is in every state the console draws,
 * to look at and to take screenshots of.
 *
 * Run: `bun run fixtures:guidance [target-file]` (default
 * `.dev/fixtures/guidance/store.sqlite` from the repository root), then serve
 * it with `MIMIR_DATA_DIR=<target directory> bun run dev:ui`. It never
 * replaces a store: remove the last one first.
 *
 * The board's past rides a moved clock (`setSystemTime`), so the lists, the
 * check that has not come back, and the history have ages.
 */
import { setSystemTime } from 'bun:test';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { LocalEngine, buildSqliteStore } from '@mimir/core';

import { seedGuidanceConsole } from '../e2e/guidance-board';

const DEFAULT_TARGET = '.dev/fixtures/guidance/store.sqlite';
const HOUR = 60 * 60_000;

const target = resolve(Bun.argv[2] ?? DEFAULT_TARGET);
if (existsSync(target)) {
  console.error(`${target} exists. Remove it first, or name another file.`);
  process.exitCode = 1;
} else {
  mkdirSync(dirname(target), { recursive: true });
  const now = Date.now();
  const { close, store } = await buildSqliteStore(target);
  try {
    const board = await seedGuidanceConsole({
      agent: new LocalEngine(store.withCaller('device:laptop')),
      at: (hoursAgo) => {
        setSystemTime(new Date(now - hoursAgo * HOUR));
      },
      key: 'MMR',
      name: 'Mimir',
      operator: new LocalEngine(store.withCaller('console')),
    });
    for (const [state, id] of Object.entries(board)) {
      console.log(`${id.padEnd(8)} ${state}`);
    }
    console.log(`\nserve it: MIMIR_DATA_DIR=${dirname(target)} bun run dev:ui`);
  } finally {
    setSystemTime();
    await close();
  }
}
