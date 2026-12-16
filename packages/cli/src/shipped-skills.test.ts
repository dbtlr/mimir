import { expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createApp } from './app';
import { boundClone } from './testing/fixture';
import { runArgv } from './testing/run';

// `mimir skills install` writes every skill the binary carries onto the user's
// machine, so the binary ships only skills meant for every Mimir user; skills for
// agents working in this repository live in .agents/skills (MMR-1068).
test('skills install writes the mimir skill and nothing else', async () => {
  const home = mkdtempSync(join(tmpdir(), 'mimir-shipped-skills-'));
  try {
    const app = createApp({
      git: boundClone('MMR'),
      store: () => {
        throw new Error('skills install must not open the store');
      },
    });
    const run = await runArgv(app, ['skills', 'install', '--agent', 'claude'], {
      env: { HOME: home },
    });
    expect(run.exitCode).toBe(0);
    expect(readdirSync(join(home, '.claude', 'skills'))).toEqual(['mimir']);
  } finally {
    rmSync(home, { force: true, recursive: true });
  }
});
