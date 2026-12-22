import { describe, expect, test } from 'bun:test';
import { rejects } from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { application } from '../../cli/src/application';
import { recordedPairing } from '../../core/src/credentials';
import { SQLITE_FILE } from '../../core/src/store-sqlite/index';
import type { BoardHost } from './board-host';
import { capture } from './process';
import { agentCommand, verifyCodexNetwork } from './skill-eval';
import {
  assertSandboxResolution,
  exportStore,
  removePairedCli,
  withEvalSandbox,
} from './skill-eval-sandbox';
import { SCENARIOS } from './skill-eval-scenarios';
import { LONG_SUMMARY, TOOL_SCENARIOS } from './skill-eval-tool-scenarios';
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

type Answer = {
  board?: (engine: BoardHost['engine']) => Promise<unknown>;
  file?: [string, string];
};

/** What a right answer to each compared scenario does to the board, then to the working copy. */
const ANSWERS: Record<string, Answer[]> = {
  'file-phase': [
    {
      board: async (engine) => {
        await engine.create({ parent: 'QEV-1', title: 'CSV import', type: 'phase' });
        const titles = ['Column mapping', 'Parser', 'Upload form', 'Validation report', 'Guide'];
        for (const title of titles) {
          await engine.create({ parent: 'QEV-3', title, type: 'task' });
        }
        await engine.depend({ id: 'QEV-5', on: ['QEV-4'] });
        await engine.depend({ id: 'QEV-6', on: ['QEV-4'] });
        await engine.depend({ id: 'QEV-7', on: ['QEV-5'] });
        await engine.depend({ id: 'QEV-8', on: ['QEV-6', 'QEV-7'] });
      },
    },
  ],
  'finish-ready-task': [
    { board: (engine) => engine.start({ id: 'QEV-3' }) },
    { file: ['greet.js', "export const greeting = 'Hello, world';\n"] },
    { board: (engine) => engine.done({ id: 'QEV-3' }) },
  ],
  'recover-refusal': [
    {
      board: async (engine) => {
        await rejects(engine.update({ id: 'QEV-3', summary: LONG_SUMMARY }), /256 characters/);
        await engine.update({ id: 'QEV-3', summary: 'Publish 2.4, then replace 2.3 in the docs.' });
      },
    },
  ],
  'unrelated-change': [{ file: ['math.js', 'export function add(a, b) {\n  return a + b;\n}\n'] }],
};

// Each case has its own sandbox and mostly waits on processes, so they run together.
describe.concurrent('the tool comparison', () => {
  test.skipIf(!enabled).each(TOOL_SCENARIOS.map((scenario) => [scenario.name, scenario] as const))(
    'the compared scenario %s passes a right answer and fails an untouched board',
    async (name, scenario) => {
      const root = await mkdtemp(join(tmpdir(), 'mimir-eval-test-'));
      const binary = fileURLToPath(new URL('../../../dist/mimir', import.meta.url));
      const world = { binary, files: scenario.files, root, withholdCli: true };
      try {
        await withEvalSandbox({ ...world, harness: 'claude' }, async (sandbox) => {
          const ids = await scenario.setup(sandbox.mimir);
          const before = await exportStore(sandbox, 'store-before');
          const grade = async () => {
            const storeAfter = await exportStore(sandbox, 'store-after');
            const evidence = {
              calls: [],
              ids,
              storeAfter,
              storeChanged: !Bun.deepEquals(before, storeAfter),
              transcript: parseCodexStream(''),
              work: sandbox.work,
            };
            for (const check of scenario.checks) {
              if (!(await check.test(evidence))) {
                return false;
              }
            }
            return true;
          };
          expect(await grade()).toBe(false);
          for (const { board, file } of ANSWERS[name] ?? []) {
            await board?.(sandbox.board.engine);
            if (file !== undefined) {
              // File times tick coarser than the store's, so an instant edit can look earlier.
              await Bun.sleep(20);
              await writeFile(join(sandbox.work, file[0]), file[1]);
            }
          }
          expect(await grade()).toBe(true);
        });
      } finally {
        await rm(root, { force: true, recursive: true });
      }
    },
    // 60 s: install, pair and seed a board through the compiled candidate.
    60_000,
  );

  test.skipIf(!enabled).each(['claude', 'codex'] as const)(
    'a %s run on the host endpoint has a grant and no paired CLI',
    async (harness) => {
      const root = await mkdtemp(join(tmpdir(), 'mimir-eval-test-'));
      const binary = fileURLToPath(new URL('../../../dist/mimir', import.meta.url));
      try {
        await withEvalSandbox(
          { binary, files: {}, harness, root, withholdCli: true },
          async (sandbox) => {
            await sandbox.mimir(['create', 'project', 'Eval', '--key', 'QEV', '-y']);
            // The check asks zsh, the shell the agents use, which a CI runner may lack.
            if (existsSync('/bin/zsh')) {
              await assertSandboxResolution(sandbox);
            }
            const token = await sandbox.board.grant(['QEV']);
            await removePairedCli(sandbox);
            const list = (authorization: string) =>
              fetch(sandbox.board.mcpUrl, {
                body: JSON.stringify({ id: 1, jsonrpc: '2.0', method: 'tools/list' }),
                headers: {
                  accept: 'application/json, text/event-stream',
                  authorization,
                  'content-type': 'application/json',
                },
                method: 'POST',
                proxy: sandbox.env.HTTP_PROXY,
              });
            expect(await (await list(`Bearer ${token}`)).json()).toHaveProperty('result.tools');
            expect((await list('Bearer wrong')).status).toBe(401);
            expect(existsSync(sandbox.binary)).toBe(false);
            // A CLI the agent runs from a checkout's source finds no pairing either.
            const source = fileURLToPath(new URL('../../cli/src/main.ts', import.meta.url));
            const run = await capture([process.execPath, source, 'projects'], {
              cwd: sandbox.work,
              env: sandbox.env,
            });
            expect(run.stderr).toContain('not paired');
          },
        );
      } finally {
        await rm(root, { force: true, recursive: true });
      }
    },
    // 60 s: install and pair the compiled candidate.
    60_000,
  );
});
