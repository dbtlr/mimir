import type { View } from '@loomcli/core';
import { renderProjectEcho } from '@mimir/render';
import type { DeliveryValue, ProjectReceipt } from '@mimir/render';

/**
 * The echo of a lifecycle write: what the verb left behind. A task, phase, or
 * initiative echoes like any node write and a seed like any seed write; this
 * file adds the project and the dependents an archive freed, and composes the
 * three under one set of views.
 */
import { deliveryEchoViews } from './deliveries';
import { guidanceChangeViews } from './guidance';
import type { GuidanceChangeValue } from './guidance';
import { seedEchoViews } from './seeds';
import type { SeedEcho } from './seeds';
import { recordViews } from './views';
import { nodeEchoViews } from './writes';
import type { NodeEcho } from './writes';

/** A project a verb archived or restored. */
export type ProjectEcho = ProjectReceipt & { archivedAt: string | null; key: string };

/** What a lifecycle verb echoes: a node, a seed, a project, a delivery, or a guidance change. */
export type LifecycleEcho = NodeEcho | SeedEcho | ProjectEcho | DeliveryValue | GuidanceChangeValue;

const projectViews = recordViews<ProjectEcho>({
  // A project echoes just its key and archive stamp, on one line.
  compact: true,
  ids: (echo) => echo.key,
  json: (echo) => ({ project: { archived_at: echo.archivedAt, key: echo.key } }),
  records: (echo) => renderProjectEcho(echo),
});

type Format = keyof typeof projectViews;

/** One format's view: the node, seed, or project view that matches the echo. */
function composed(format: Format): View<LifecycleEcho> {
  const node = nodeEchoViews[format];
  const seed = seedEchoViews[format];
  const project = projectViews[format];
  return {
    ...(node.mediaType === undefined ? {} : { mediaType: node.mediaType }),
    render: (echo, context) => {
      if ('delivery' in echo) {
        return deliveryEchoViews[format].render(echo, context);
      }
      if ('change' in echo) {
        return guidanceChangeViews[format].render(echo, context);
      }
      if ('node' in echo) {
        return node.render(echo, context);
      }
      return 'seed' in echo ? seed.render(echo, context) : project.render(echo, context);
    },
  };
}

export const echoViews = {
  ids: composed('ids'),
  json: composed('json'),
  jsonl: composed('jsonl'),
  records: composed('records'),
  table: composed('table'),
};
