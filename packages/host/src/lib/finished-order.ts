import type { EngineNode } from '@mimir/contract';

import { projectKeyOf } from './project-key';

/**
 * When a finished task finished: the Engine's `finishedAt` when the list read
 * carried it (an abandoned task's abandon time), else `completedAt`, else the
 * row's last change.
 */
export const finishedAtOf = (n: EngineNode): Date => n.finishedAt ?? n.completedAt ?? n.updatedAt;

const projectKeyOfNode = (n: EngineNode) => n.home?.projectKey ?? projectKeyOf(n.id);

const seqOf = (id: string) => Number(id.slice(id.lastIndexOf('-') + 1));

/**
 * The finished rows' order, mirroring the server's paging order (MMR-460):
 * newest finish first, ties by project key then seq, so a Show more window
 * appends and never lands among shown rows.
 */
export const byFinishedOrder = (a: EngineNode, b: EngineNode): number => {
  const byTime = finishedAtOf(b).getTime() - finishedAtOf(a).getTime();
  if (byTime !== 0) {
    return byTime;
  }
  const aKey = projectKeyOfNode(a);
  const bKey = projectKeyOfNode(b);
  if (aKey !== bKey) {
    return aKey < bKey ? -1 : 1;
  }
  return seqOf(a.id) - seqOf(b.id);
};
