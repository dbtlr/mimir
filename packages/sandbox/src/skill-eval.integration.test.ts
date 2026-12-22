import { expect, test } from 'bun:test';
import { rejects } from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { application } from '../../cli/src/application';
import { recordedPairing } from '../../core/src/credentials';
import { SQLITE_FILE } from '../../core/src/store-sqlite/index';
import { agentCommand, verifyCodexNetwork } from './skill-eval';
import { exportStore, withEvalSandbox } from './skill-eval-sandbox';
import { SCENARIOS } from './skill-eval-scenarios';
import { parseCodexStream, transcriptCalls } from './skill-eval-transcript';

const enabled = process.env.MIMIR_SANDBOX_LIFECYCLE_TEST === '1';

test.skipIf(!enabled)(
  'a failed evaluation retains the host evidence and closes the pairing and listener',
  async () => {
    const scenario = SCENARIOS.find((s) => s.name === 'solo-start');
    if (!scenario?.bind) {
      throw new Error('missing bound scenario');
    }
    const { bind, files } = scenario;
    const root = await mkdtemp(join(tmpdir(), 'mimir-eval-test-'));
    const binary = fileURLToPath(new URL('../../../dist/mimir', import.meta.url));
    const config = join(root, 'config', 'mimir');
    const credentials = join(config, 'credentials.toml');
    let origin: string | undefined;
    try {
      const run = withEvalSandbox({ binary, files, harness: 'codex', root }, async (sandbox) => {
        expect(recordedPairing(credentials)?.origin).toBe('http://mimir.invalid');
        origin = sandbox.board.listener;
        expect(origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
        expect(sandbox.env.HTTP_PROXY).toBe(origin);
        const args = agentCommand('codex', 'test', undefined, root, sandbox.binary);
        expect(args).toContain('allow_login_shell=false');
        const profile = args.find((arg) => arg.startsWith('permissions.eval='));
        const parsed = Bun.TOML.parse(profile ?? '') as {
          permissions: {
            eval: { network: { domains: Record<string, string>; allow_local_binding: boolean } };
          };
        };
        expect(parsed.permissions.eval.network.domains).toEqual({ 'mimir.invalid': 'allow' });
        expect(parsed.permissions.eval.network.allow_local_binding).toBe(
          process.platform === 'linux',
        );
        let visits = 0;
        const other = Bun.serve({
          fetch: () => {
            visits++;
            return new Response('other service');
          },
          hostname: '127.0.0.1',
          port: 0,
        });
        try {
          const refused = await fetch(new URL('/health', other.url), { proxy: origin });
          expect(refused.status).toBe(403);
          expect(visits).toBe(0);
        } finally {
          await other.stop(true);
        }
        const ids = await scenario.setup(sandbox.mimir);
        await sandbox.mimir(['bind', bind]);
        if (Bun.which('codex')) {
          await verifyCodexNetwork(sandbox);
        }
        const before = await exportStore(sandbox, 'store-before');

        const command = `mimir start ${ids.started} --harness codex --session eval-solo-session`;
        await sandbox.mimir(command.split(' ').slice(1));
        await writeFile(join(config, 'config.toml'), '[host]\n');
        const after = await exportStore(sandbox, 'store-after');
        expect(after).not.toEqual(before);
        const transcript = parseCodexStream(
          JSON.stringify({
            item: { command, type: 'command_execution' },
            type: 'item.completed',
          }),
        );
        const evidence = {
          calls: transcriptCalls(transcript, application.inspect().root),
          ids,
          storeAfter: after,
          storeChanged: true,
          transcript,
          work: sandbox.work,
        };
        for (const check of scenario.checks) {
          expect(await check.test(evidence), check.name).toBe(true);
        }
        throw new Error('interrupted after grading');
      });
      await rejects(run, /interrupted after grading/);
      expect(existsSync(join(root, 'store-after.json'))).toBe(true);
      expect(existsSync(join(root, 'data', 'mimir', SQLITE_FILE))).toBe(false);
      expect(existsSync(credentials)).toBe(false);
      await rejects(fetch(`${origin}/health`, { proxy: '' }));
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  },
  // 60 s: install, pair and run a scenario through the compiled candidate.
  60_000,
);
