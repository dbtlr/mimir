import { expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseJson } from '@mimir/helpers';

import { createApp } from './app';
import { boundClone } from './testing/fixture';
import { runArgv } from './testing/run';
import { closedWork } from './testing/work';

const routing = fileURLToPath(new URL('../../../.agents/routing.md', import.meta.url));

test('session routing uses only a valid local binding at the event cwd, even from a plugin cache', async () => {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'mimir-plugin-')));
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      env: { GIT_CONFIG_NOSYSTEM: '1', HOME: cwd, PATH: process.env.PATH },
    }).trim();
  try {
    git('init', '--quiet');
    expect(git('rev-parse', '--absolute-git-dir')).toBe(join(cwd, '.git'));
    const app = createApp({ git: boundClone('TEST'), work: closedWork });
    const launch = async (...options: string[]) => {
      const result = await runArgv(app, ['plugin-start', routing, ...options], {
        stdin: JSON.stringify({ cwd, hookEventName: 'SessionStart' }),
      });
      expect(result.exitCode, result.stderr).toBe(0);
      return parseJson<{
        hookSpecificOutput: { additionalContext: string };
        injectSteps: [{ systemMessage: { systemMessage: string } }];
      }>(result.stdout);
    };
    expect((await launch()).hookSpecificOutput.additionalContext).toContain('Mimir routing is off');
    git('config', '--local', 'mimir.project', 'bad input');
    expect((await launch()).hookSpecificOutput.additionalContext).toContain('Mimir routing is off');
    git('config', '--local', 'mimir.project', 'SHF');
    const context = (await launch()).hookSpecificOutput.additionalContext;
    expect(context).toContain('SHF');
    expect(context).toContain('work-board');
    expect(context).toContain(join(dirname(routing), 'skills'));
    expect((await launch('--antigravity')).injectSteps[0].systemMessage.systemMessage).toBe(
      context,
    );
  } finally {
    rmSync(cwd, { force: true, recursive: true });
  }
});
