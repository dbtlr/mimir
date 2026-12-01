import { useQuery } from '@tanstack/react-query';

import { POLL_MS } from '../api/queries';
import { treeQuery } from '../api/shell-queries';
import { taskContainer } from './task-list';

/**
 * The container a Tasks URL's `in` names, read from the project tree (ADR
 * 0013, MMR-801 refinement). The tree is read, and polled, only when `in` is set. Until it
 * has landed the list and the Filter sheet's reads `wait`, rather than read
 * every task and then narrow; `failed` says the tree read failed with nothing
 * cached. Once it has landed, an `in` the tree cannot read as an initiative or
 * phase of the project has no `container`, and narrows nothing.
 */
export function useTaskContainer(project: string, id: string | undefined) {
  const tree = useQuery({
    ...treeQuery(project),
    enabled: id !== undefined,
    // Unlike the tree's other readers, this one decides which rows show, so it
    // polls as the list does: a phase moved elsewhere moves its tasks with it.
    refetchInterval: POLL_MS,
  });
  const unread = id !== undefined && tree.data === undefined;
  return {
    container: taskContainer(tree.data, id),
    failed: unread && tree.isError,
    tree,
    waiting: unread,
  };
}
