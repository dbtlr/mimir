/**
 * `next`: the ready tasks of one project, in rank order, through the Engine's
 * `next` read and the shared query grammar.
 */
import { Command } from '@loomcli/core';
import { helpCommand } from '@loomcli/plugins/help/extension';
import { mcpCommand } from '@loomcli/plugins/mcp/extension';

import { MimirUsageError } from '../failures';
import { asciiOption, colOption, readHints, scopeOption, text, tzOption } from '../options';
import type { Ports } from '../ports';
import { filterOptions, nodeQueryOptions, readNodeSet } from '../query';
import { nodeSetViews } from '../render/node-set';
import type { NodeSetValue } from '../render/node-set';

const filters = filterOptions('tasks');

export function nextCommand(ports: Ports) {
  return new Command('next', {
    description: 'List the ready tasks of one project in rank order.',
    extensions: [
      helpCommand({
        examples: [
          { command: 'next -s MMR', note: 'what to work on next in project MMR' },
          { command: 'next -q auth', note: 'ready tasks whose titles contain auth' },
          { command: 'next -p p0', note: 'the highest-priority ready tasks' },
          {
            command: 'next --delivery MMR-d1 --within',
            note: 'members ready counting only waits inside the delivery',
          },
          { command: 'next --format json', note: 'structured output for scripts' },
        ],
      }),
      mcpCommand({ annotations: readHints, view: 'records' }),
    ],
  })
    .option('scope', scopeOption)
    .option('delivery', text('List ready members of this delivery, in rank order.', 'KEY-dN'))
    .option('within', {
      description: 'Count only waits inside the delivery; name the outside waits ignored.',
      type: 'boolean',
    })
    .option('query', nodeQueryOptions.query)
    .option('priority', nodeQueryOptions.priority)
    .option('size', nodeQueryOptions.size)
    .option('is', filters.is)
    .option('not-is', filters['not-is'])
    .option('eq', filters.eq)
    .option('not-eq', filters['not-eq'])
    .option('in', filters.in)
    .option('not-in', filters['not-in'])
    .option('has', filters.has)
    .option('missing', filters.missing)
    .option('before', filters.before)
    .option('on', filters.on)
    .option('after', filters.after)
    .option('at-or-before', filters['at-or-before'])
    .option('at-or-after', filters['at-or-after'])
    .option('tz', tzOption)
    .option('limit', nodeQueryOptions.limit)
    .option('col', colOption)
    .option('ascii', asciiOption)
    .result<NodeSetValue>({ views: nodeSetViews })
    .views({ table: nodeSetViews.table }, { default: 'table' })
    .action(({ host, options, out }) => {
      // Refused before the store opens, here and in the MCP tool alike (ADR 0042, MMR-755).
      if (options.within && options.delivery === undefined) {
        throw new MimirUsageError('--within needs --delivery KEY-dN');
      }
      return readNodeSet(
        ports,
        { host, options, out },
        'next',
        (project) =>
          options.delivery === undefined
            ? `No ready tasks in ${project} — mimir list --status awaiting -s ${project} shows what's queued`
            : `No ready members in ${options.delivery} — mimir get ${options.delivery} lists its members`,
        (query) => (engine, project) =>
          engine.next({
            ...query,
            delivery: options.delivery,
            project,
            ...(options.within ? { within: true } : {}),
          }),
        // A delivery id names its project, so `next --delivery` needs no -s or binding.
        // Any id's key will do: the Engine then refuses an id of the wrong kind in its
        // own words, rather than the CLI reporting a missing project.
        options.delivery === undefined ? undefined : ports.grammar.projectKey(options.delivery),
      );
    });
}
