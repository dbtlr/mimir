/**
 * `inbox`, `read`, and `dismiss`: one project's inbox, in kind order, through the Engine's `inbox`
 * method. The method runs the inbox check first, which writes entries, so the
 * MCP tool is annotated as a write like `triage`. `read` and `dismiss` mark one
 * record's entry through the Engine and never change the record.
 */
import { Command } from '@loomcli/core';
import { helpCommand } from '@loomcli/plugins/help/extension';
import { mcpCommand } from '@loomcli/plugins/mcp/extension';

import { asciiOption, scopeOption, writeHints } from '../options';
import type { Ports } from '../ports';
import { inboxViews, markViews } from '../render/inbox';
import type { InboxValue, MarkValue } from '../render/inbox';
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
          {
            command: 'inbox -f ids',
            note: 'the id read and dismiss take for each row, one a line',
          },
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

/** The two marks, one command each; neither is a uniform verb, since neither acts on a record's state. */
function markCommand(ports: Ports, verb: 'read' | 'dismiss') {
  const done = verb === 'read' ? 'read' : 'dismissed';
  return new Command(verb, {
    description:
      verb === 'read'
        ? "Mark a record's inbox entry read. The record itself does not change; a brief is marked read too."
        : "Dismiss a record's inbox entry. The record itself does not change.",
    extensions: [
      helpCommand({
        examples: [
          { command: `${verb} MMR-12`, note: 'a task, delivery, decision, or brief id' },
          { command: 'inbox -f ids', note: 'the ids the rows take' },
        ],
      }),
      mcpCommand({ annotations: writeHints }),
    ],
  })
    .argument('id', {
      description: 'The task, delivery, decision, or brief (KEY-seq, KEY-dN, KEY-qN, KEY-bN).',
      required: true,
    })
    .option('ascii', asciiOption)
    .result<MarkValue>({ views: markViews })
    .views({ records: markViews.records }, { default: 'records' })
    .action(async ({ args, host, options, out }) => {
      const engine = await ports.engine();
      const entry = await (verb === 'read'
        ? engine.inboxRead({ id: args.id })
        : engine.inboxDismiss({ id: args.id }));
      await out.results({
        entry,
        id: args.id,
        presentation: presentationOf(host, options.ascii),
        verb: done,
      });
    });
}

export const readCommand = (ports: Ports) => markCommand(ports, 'read');
export const dismissCommand = (ports: Ports) => markCommand(ports, 'dismiss');
