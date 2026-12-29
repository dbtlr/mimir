import type { EngineTree } from '@mimir/contract';

import { sharedPathOf } from './ancestry';
import { projectSegments, sectionOfPath } from './project-sidebar';
import { nodeIdOf } from './record-url';

/*
 * Desktop project navigation: from 1024 the
 * sidebar beside a project page lists the project's views and an outline
 * of its initiatives and their phases. This module reads, from the route and
 * the project's tree, which view is selected and which outline row is the page
 * or holds it.
 */

/** A project's views, in the sidebar's order. */
export type ProjectView =
  | 'work'
  | 'brief'
  | 'tasks'
  | 'seeds'
  | 'guidance'
  | 'artifacts'
  | 'details';

/** A view's route: Work, Brief, and Details are `/p/KEY` and its `?tab=`; the rest their own paths. */
export function projectViewTarget(projectKey: string, view: ProjectView) {
  const params = { key: projectKey };
  switch (view) {
    case 'work': {
      return { params, to: '/p/$key' } as const;
    }
    case 'brief':
    case 'details': {
      return { params, search: { tab: view }, to: '/p/$key' } as const;
    }
    default: {
      return { params, to: `/p/$key/${view}` } as const;
    }
  }
}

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

function rowOf(node: EngineTree): OutlineRow {
  return {
    children: node.children.filter(isContainer).map(rowOf),
    id: node.id,
    status: node.status,
    title: node.title,
  };
}

/** Initiatives and phases in tree order, including finished ones. */
export function projectOutlineOf(tree: EngineTree): OutlineRow[] {
  return tree.children.filter(isContainer).map(rowOf);
}

/** The last container on the path holds this record or is the page itself. */
function outlineLocation(path: EngineTree[], page: boolean): ProjectLocation {
  const containers = path.filter(isContainer);
  const branch = containers[0];
  const row = containers.at(-1);
  if (row === undefined || branch === undefined) {
    return {};
  }
  return { branch: branch.id, outline: { id: row.id, mark: page ? 'page' : 'holds' } };
}

/**
 * Where the page at `pathname` sits in its project. `tab` is `/p/KEY`'s
 * `?tab=`; `tree` the project's tree, which places a node or a holder once
 * it has loaded; `holder` the record an artifact or delivery page names as
 * the one it sits under (`useHolder`). A delivery has no view of its own.
 */
export function projectLocationOf({
  pathname,
  nodeType,
  tab,
  tree,
  holder,
}: {
  pathname: string;
  nodeType?: EngineTree['type'] | undefined;
  tab?: string | undefined;
  tree?: EngineTree | undefined;
  holder?: string | undefined;
}): ProjectLocation {
  const parts = projectSegments(pathname);
  if (parts === undefined) {
    return {};
  }
  const { key, segment } = parts;
  if (segment === undefined) {
    const value = tab === 'brief' || tab === 'details' ? tab : 'work';
    return { view: { page: true, value } };
  }
  const section = sectionOfPath(pathname);
  if (section !== undefined) {
    return { view: { page: true, value: section } };
  }
  // Opened from Details, which stays selected without being the page.
  if (segment === 'workflow') {
    return { view: { page: false, value: 'details' } };
  }
  const pathTo = (id: string | undefined) =>
    id === undefined || tree === undefined ? [] : (sharedPathOf(tree, [id]) ?? []);
  const kind = /^([sabdgc])\d+$/.exec(segment)?.[1];
  switch (kind) {
    case 's': {
      return { view: { page: false, value: 'seeds' } };
    }
    case 'b': {
      return { view: { page: false, value: 'brief' } };
    }
    case 'c':
    case 'g': {
      return { view: { page: false, value: 'guidance' } };
    }
    case 'a': {
      return {
        ...outlineLocation(pathTo(holder), false),
        view: { page: false, value: 'artifacts' },
      };
    }
    case 'd': {
      return outlineLocation(pathTo(holder), false);
    }
    default: {
      break;
    }
  }
  const path = pathTo(nodeIdOf(key, segment));
  if ((path.at(-1)?.type ?? nodeType) === 'task') {
    return { ...outlineLocation(path, false), view: { page: false, value: 'tasks' } };
  }
  return outlineLocation(path, true);
}
