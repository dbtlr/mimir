import type { EngineTree } from '@mimir/contract';

import { ancestorsOf, subtreeOf } from './ancestry';
import { nodeIdOf } from './record-url';

/*
 * Desktop project navigation (ADR 0050, MMR-970 refinement): from 1024 the
 * sidebar beside a project page lists the project's six views and an outline
 * of its initiatives and their phases. This module reads, from the route and
 * the project's tree, which view is selected and which outline row is the page
 * or holds it.
 */

/** A project's six views, in the sidebar's order. */
export type ProjectView = 'work' | 'brief' | 'tasks' | 'seeds' | 'artifacts' | 'details';

/** An outline row: an initiative and its phases, or a phase. */
export type OutlineRow = {
  id: string;
  title: string;
  status: EngineTree['status'];
  /** The row's own container children; empty for a phase. */
  children: OutlineRow[];
};

/** Where a project page sits in the project's navigation. */
export type ProjectLocation = {
  /**
   * The selected view. `page` when the page is that view's own route; a record
   * the view lists (a task under Tasks) selects it without being its page.
   */
  view?: { value: ProjectView; page: boolean };
  /** The outline row that is the page, or that holds the record the page shows. */
  outline?: { id: string; mark: 'page' | 'holds' };
  /** The top-level outline row whose branch holds `outline`, revealed on arrival. */
  branch?: string;
};

const isContainer = (node: EngineTree): boolean => node.type !== 'task';

function rowOf(node: EngineTree, depth: number): OutlineRow {
  return {
    children: depth === 0 ? node.children.filter(isContainer).map((n) => rowOf(n, 1)) : [],
    id: node.id,
    status: node.status,
    title: node.title,
  };
}

/**
 * The project's outline: its initiatives in tree order, finished ones
 * included, each with its phases. Tasks are never rows.
 */
export function projectOutlineOf(tree: EngineTree): OutlineRow[] {
  return tree.children.filter(isContainer).map((node) => rowOf(node, 0));
}

/**
 * The outline row that is `id` or holds it, with the top-level row whose
 * branch it sits in; undefined when the project itself holds it.
 */
function outlineRowFor(
  tree: EngineTree,
  id: string,
): { row: string; branch: string; self: boolean } | undefined {
  const above = ancestorsOf(tree, id);
  const node = subtreeOf(tree, id);
  if (above === undefined || node === undefined || node.id === tree.id) {
    return undefined;
  }
  // The outline holds two levels of containers: the project's and theirs. The
  // row is the deepest container of the first two steps from the project.
  const rows: EngineTree[] = [];
  for (const step of [...above, node].slice(0, 2)) {
    if (!isContainer(step)) {
      break;
    }
    rows.push(step);
  }
  const row = rows.at(-1);
  const branch = rows[0];
  if (row === undefined || branch === undefined) {
    return undefined;
  }
  return { branch: branch.id, row: row.id, self: row.id === node.id };
}

const SEGMENT = /^\/p\/([^/]+)(?:\/([^/]+))?\/?$/;

/**
 * Where the page at `pathname` sits in its project. `tab` is `/p/KEY`'s
 * `?tab=`; `tree` the project's tree, which places a node or a holder once
 * it has loaded; `holder` the record an artifact or delivery page names as
 * the one it sits under (`useHolder`). A delivery has no view of its own.
 */
export function projectLocationOf({
  pathname,
  tab,
  tree,
  holder,
}: {
  pathname: string;
  tab?: string | undefined;
  tree?: EngineTree | undefined;
  holder?: string | undefined;
}): ProjectLocation {
  const match = SEGMENT.exec(pathname);
  const key = match?.[1];
  if (key === undefined) {
    return {};
  }
  const segment = match?.[2];
  if (segment === undefined) {
    const value = tab === 'brief' || tab === 'details' ? tab : 'work';
    return { view: { page: true, value } };
  }
  if (segment === 'tasks' || segment === 'seeds' || segment === 'artifacts') {
    return { view: { page: true, value: segment } };
  }
  const held = (id: string | undefined): Omit<ProjectLocation, 'view'> => {
    const found = id === undefined || tree === undefined ? undefined : outlineRowFor(tree, id);
    return found === undefined
      ? {}
      : { branch: found.branch, outline: { id: found.row, mark: 'holds' } };
  };
  const kind = /^([sabd])\d+$/.exec(segment)?.[1];
  switch (kind) {
    case 's': {
      return { view: { page: false, value: 'seeds' } };
    }
    case 'b': {
      return { view: { page: false, value: 'brief' } };
    }
    case 'a': {
      return { ...held(holder), view: { page: false, value: 'artifacts' } };
    }
    case 'd': {
      return held(holder);
    }
    default: {
      break;
    }
  }
  const id = nodeIdOf(key, segment);
  const node = id === undefined || tree === undefined ? undefined : subtreeOf(tree, id);
  if (id === undefined || node === undefined || tree === undefined) {
    return {};
  }
  if (node.type === 'task') {
    return { ...held(id), view: { page: false, value: 'tasks' } };
  }
  const found = outlineRowFor(tree, id);
  if (found === undefined) {
    return {};
  }
  return {
    branch: found.branch,
    outline: { id: found.row, mark: found.self ? 'page' : 'holds' },
  };
}
