/**
 * `inbox`: one project's inbox, in kind order, through the Engine's `inbox`
 * method. The method runs the inbox check first, which writes entries, so the
 * MCP tool is annotated as a write like `triage`.
 */
import { Command } from '@loomcli/core';
import { helpCommand } from '@loomcli/plugins/help/extension';
import { mcpCommand } from '@loomcli/plugins/mcp/extension';

import { asciiOption, scopeOption, writeHints } from '../options';
import type { Ports } from '../ports';
import { inboxViews } from '../render/inbox';
import type { InboxValue } from '../render/inbox';
import { presentationOf } from '../render/presentation';
import { boardProject } from '../scope';

export function inboxCommand(ports: Ports) {
  return new Command('inbox', {
    description:
      "List one project's inbox in kind order: what waits on you, heaviest first. Reading it first brings the entries up to date with the board.",
    extensions: [
      helpCommand({
        examples: [
          { command: 'inbox', note: "the bound project's inbox" },
          { command: 'inbox -s XX', note: "another project's inbox" },
          { command: 'inbox -f ids', note: 'the entry ids, one a line' },
        ],
      }),
      // The check behind the read opens and ends entries, so it is not read-only.
      mcpCommand({ annotations: writeHints }),
    ],
  })
    .option('scope', scopeOption)
    .option('ascii', asciiOption)
    .result<InboxValue>({ views: inboxViews })
    .views({ table: inboxViews.table }, { default: 'table' })
    .action(async ({ host, options, out }) => {
      const project = await boardProject(ports, options.scope, 'inbox', (line) => {
        void out.print(line);
      });
      const rows = await (await ports.engine()).inbox({ project });
      await out.results({ presentation: presentationOf(host, options.ascii), rows });
    });
}
