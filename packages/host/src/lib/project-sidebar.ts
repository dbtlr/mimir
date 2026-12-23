import type { ProjectPlace } from './container-list';
import { nodeIdOf } from './record-url';

/*
 * What the sidebar and the switcher read off the route: the sidebar's context, where a project page sits in
 * its project, and which of the project's sections a page is the route of.
 */

/** A project's sections, the routes the switcher keeps when it changes project. */
export type SidebarSection = 'work' | (typeof SECTION_SEGMENTS)[number];

/** The sections with a path of their own under the project's. */
const SECTION_SEGMENTS = ['tasks', 'seeds', 'guidance', 'artifacts'] as const;

/**
 * What the sidebar frames (MMR-505): a project, on its own `/p/KEY/…` pages,
 * Settings on `/settings`, its pages, and `/pair` (MMR-733), or All projects
 * everywhere else (`/`, `/doctor`). The remembered project does
 * not set it; that only steers the bare `/tasks`, `/seeds`, `/artifacts`
 * redirects.
 */
export type SidebarContext =
  | { kind: 'all' }
  | { kind: 'project'; key: string }
  | { kind: 'settings' };

const PROJECT_PATH = /^\/p\/([^/]+)(?:\/([^/]+))?\/?$/;

/** The key and trailing segment of a `/p/KEY[/segment]` path, or undefined off a project. */
export function projectSegments(pathname: string): { key: string; segment?: string } | undefined {
  const match = PROJECT_PATH.exec(pathname);
  const key = match?.[1];
  if (key === undefined) {
    return undefined;
  }
  const segment = match?.[2];
  return segment === undefined ? { key } : { key, segment };
}

/**
 * The section whose own route a page is (`/p/MMR` is Work, `/p/MMR/tasks`
 * Tasks), or undefined on a record inside one and off a project.
 */
export function sectionOfPath(pathname: string): SidebarSection | undefined {
  const segments = projectSegments(pathname);
  if (segments === undefined) {
    return undefined;
  }
  const { segment } = segments;
  if (segment === undefined) {
    return 'work';
  }
  return SECTION_SEGMENTS.find((section) => section === segment);
}

/**
 * Where a project page sits (MMR-730): the project's own page (`/p/MMR`,
 * whatever its tab), a node's page (`/p/MMR/417`), or a page the project holds
 * that names no node (its lists, a seed, an artifact, a delivery, a rule). A held page
 * carries the `holder` it published (`useHolder`, MMR-815); the path alone
 * cannot say what holds it. Undefined off a project.
 */
export function projectPlaceOf(pathname: string, holder?: string): ProjectPlace | undefined {
  const segments = projectSegments(pathname);
  if (segments === undefined) {
    return undefined;
  }
  if (segments.segment === undefined) {
    return { kind: 'project' };
  }
  const id = nodeIdOf(segments.key, segments.segment);
  if (id !== undefined) {
    return { id, kind: 'node' };
  }
  return holder === undefined ? { kind: 'held' } : { holder, kind: 'held' };
}

/** `/pair` approves a pairing request, so it belongs to Settings' Devices. */
export function isSettingsPath(pathname: string): boolean {
  return pathname === '/settings' || pathname.startsWith('/settings/') || pathname === '/pair';
}

/** The sidebar's context for a page: its project on a project page, Settings on its pages, else All projects. */
export function sidebarContextOf(pathname: string): SidebarContext {
  if (isSettingsPath(pathname)) {
    return { kind: 'settings' };
  }
  const key = projectSegments(pathname)?.key;
  return key === undefined ? { kind: 'all' } : { key, kind: 'project' };
}

/**
 * Tailwind's `lg`: from here up the sidebar sits beside the page, and on a
 * project page it holds the project's views; below it,
 * a drawer, with the project's header and tabs on the page.
 */
export const SIDEBAR_BESIDE = '(min-width: 1024px)';
