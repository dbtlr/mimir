import { plugin } from '@loomcli/core';
import type { Middleware, Plugin } from '@loomcli/core';
import { LIST_FACET_NAMES, LIST_ONLY_FACET_NAMES } from '@mimir/contract';
import { isMember } from '@mimir/helpers';
import { tableColumnNeedsRecords } from '@mimir/render';

import { MimirUsageError } from './failures';
import { splitColumns } from './parse';
import type { ColumnVerb } from './parse';
import type { Grammar } from './ports';

function checkColumns(columns: readonly string[], verb: ColumnVerb): void {
  if (columns.includes('content')) {
    throw new MimirUsageError(
      "'content' is an artifact column",
      "use 'mimir get KEY-aN --col content -f records' for the artifact body",
    );
  }
  const recordsOnly = [
    ...new Set(
      columns.filter(
        (col) =>
          (isMember(col, LIST_FACET_NAMES) &&
            (verb === 'list' || !isMember(col, LIST_ONLY_FACET_NAMES)) &&
            tableColumnNeedsRecords(col)) ||
          (verb === 'get' && col === 'items'),
      ),
    ),
  ];
  if (recordsOnly.length > 0) {
    const names = recordsOnly.map((column) => `'${column}'`).join(', ');
    const availability = recordsOnly.length === 1 ? 'is unavailable' : 'are unavailable';
    throw new MimirUsageError(
      `${names} ${availability} in the table format`,
      "use '-f records' to show the requested columns",
    );
  }
}

/** Check explicit columns after Loom picks a view and before the action reads any records. */
export function nodeTableColumns(grammar: Grammar): Plugin {
  const check: Middleware<Plugin> = async (context) => {
    const { command, request, view } = context;
    const [verb] = command.path;
    const col = request?.options.col;
    if (view === 'table' && Array.isArray(col) && col.length > 0) {
      const id = request?.args.id;
      const kind =
        verb === 'get' && typeof id === 'string' && request?.options.since === undefined
          ? grammar.idKind(id)
          : undefined;
      if (kind === 'artifact') {
        if (splitColumns(col).includes('content')) {
          throw new MimirUsageError(
            "'content' is unavailable in the table format",
            "use '-f records' for the artifact body",
          );
        }
      } else if (
        verb === 'list' ||
        verb === 'next' ||
        (verb === 'get' && (kind === 'node' || kind === 'project'))
      ) {
        checkColumns(splitColumns(col), verb);
      }
    }
    await context.next();
  };
  return plugin('@mimir/cli/node-table-columns', {
    middleware: { activate: 'always', load: () => Promise.resolve({ default: check }) },
  });
}
