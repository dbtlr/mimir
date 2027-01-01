import { readFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { text } from 'node:stream/consumers';

import { Command } from '@loomcli/core';
import { PROJECT_KEY_PATTERN } from '@mimir/contract';
import { parseJson } from '@mimir/helpers';

import { jsonViews } from '../render/views';

const views = jsonViews<object>({ compact: true, json: (response) => response });

/** Antigravity launches hooks in the plugin directory. Use the event's workspace on every client. */
export function pluginStartCommand(
  localBinding: (cwd: string, env: NodeJS.ProcessEnv) => Promise<string | undefined>,
) {
  return new Command('plugin-start', {
    description: 'Answer a Mimir plugin SessionStart hook.',
    hidden: true,
  })
    .argument('routing', { description: 'Routing table in the installed plugin.', required: true })
    .option('antigravity', { description: 'Emit Antigravity steps.', type: 'boolean' })
    .result<object>({ views })
    .views({ json: views.json }, { default: 'json' })
    .action(async ({ args, host, options, out }) => {
      const event = parseJson<{ cwd?: unknown } | null>(await text(host.stdin));
      const cwd = event?.cwd;
      // A client launched from a Git hook may still point at the launching repository.
      const env = { ...host.env };
      for (const key of [
        'GIT_DIR',
        'GIT_COMMON_DIR',
        'GIT_WORK_TREE',
        'GIT_IMPLICIT_WORK_TREE',
        'GIT_CONFIG',
      ]) {
        delete env[key];
      }
      const key =
        typeof cwd === 'string' && isAbsolute(cwd) ? await localBinding(cwd, env) : undefined;
      let context =
        'Mimir routing is off. Ignore Mimir skills, tools and CLI unless explicitly requested. Never infer a project from the remote or available boards.';
      if (key && PROJECT_KEY_PATTERN.test(key)) {
        const path = resolve(host.cwd, args.routing);
        const table = await readFile(path, 'utf8');
        context = [
          `Mimir is bound to ${key} in this session. Read the project's AGENTS.md if present before applying these defaults.`,
          `Load the selected skill from ${join(dirname(path), 'skills')}/<name>/SKILL.md. Use the plugin's Mimir MCP tools for board operations.`,
          table,
        ].join('\n');
      }
      await out.results(
        options.antigravity
          ? { injectSteps: [{ systemMessage: { systemMessage: context } }] }
          : { hookSpecificOutput: { additionalContext: context, hookEventName: 'SessionStart' } },
      );
    });
}
