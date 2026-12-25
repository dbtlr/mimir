import { Outlet, useRouterState } from '@tanstack/react-router';
import { useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode, RefObject } from 'react';

import { AttentionAlert } from '../components/attention-alert';
import { BrandMark } from '../components/brand-mark';
import { JumpPaletteProvider, TopBarJumpTo } from '../components/jump-palette';
import {
  PreviewOpenProvider,
  useDesktopPreviewOpen,
} from '../components/patterns/feed/preview-open';
import { NoticeHost } from '../components/patterns/notice';
import { WayLink } from '../components/patterns/way-link';
import { ProjectDrawer, ProjectSidebar } from '../components/project-sidebar';
import { PushHealer } from '../components/push-healer';
import { PwaUpdateBanner } from '../components/pwa-update-banner';
import { PwaUpdateProvider } from '../components/pwa-update-provider';
import { SeedCaptureProvider } from '../components/seed-capture';
import { TopBarMore } from '../components/top-bar-more';
import { VersionFooter } from '../components/version-footer';
import { useCurrentProjectKey, useRememberCurrentProject } from '../lib/current-project';
import { focusMain } from '../lib/focus-main';
import { SIDEBAR_BESIDE, isSettingsPath, sidebarContextOf } from '../lib/project-sidebar';
import { useDropTrailingSlash } from '../lib/trailing-slash';
import { useMediaQuery } from '../lib/use-media-query';
import { useTheme } from '../lib/use-theme';
import { useOpenerFocus } from '../lib/walkthrough-mark';

/** The element's height in pixels, kept as it resizes (the top bar grows under a status bar). */
function useHeight(element: RefObject<HTMLElement | null>): number {
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const node = element.current;
    if (node === null) {
      return undefined;
    }
    const measure = () => {
      setHeight(node.getBoundingClientRect().height);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }, [element]);
  return height;
}

/**
 * The first stop for a keyboard: jumps past the top bar and the sidebar to the
 * page's `<main>`, which takes focus.
 */
function SkipLink() {
  return (
    <a
      href="#main"
      onClick={(event) => {
        event.preventDefault();
        focusMain();
      }}
      className="sr-only focus-visible:not-sr-only focus-visible:absolute focus-visible:top-2 focus-visible:frame-left-2 focus-visible:z-50 focus-visible:rounded focus-visible:bg-well-850 focus-visible:px-3 focus-visible:py-1.5 focus-visible:text-meta focus-visible:text-ink-bright focus-visible:inset-ring focus-visible:inset-ring-accent"
    >
      Skip to content
    </a>
  );
}

/**
 * The app shell: a slim top bar (brand, Needs
 * you, the "…" menu), the sidebar (the page's project, Settings on its pages,
 * or All projects outside both), and the routed surface. Jump to leads the
 * sidebar, and sits in the top bar only where no sidebar is beside the page
 * (MMR-729). At every width Settings, the theme switch, and the update action
 * sit in the "…" menu (MMR-715, MMR-733).
 */
export function Shell() {
  return (
    <PwaUpdateProvider>
      <PreviewOpenProvider>
        <ShellContent />
      </PreviewOpenProvider>
    </PwaUpdateProvider>
  );
}

function ShellContent() {
  const { theme, toggle } = useTheme();
  useOpenerFocus();
  const desktop = useMediaQuery(SIDEBAR_BESIDE);
  useRememberCurrentProject();
  useDropTrailingSlash();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  // With no project there is nothing to frame: Home at / handles
  // creating the first one. The remembered project only decides that a project
  // exists; the sidebar's context comes from the page (MMR-505).
  const framed = useCurrentProjectKey() !== undefined;
  // Settings is framed with no project too: pairing a device comes first.
  const context = framed || isSettingsPath(pathname) ? sidebarContextOf(pathname) : undefined;
  const sidebarShown = context !== undefined && desktop;
  const topBar = useRef<HTMLElement>(null);
  // The phone's toasts sit under the top bar, at its measured height.
  const topBarHeight = useHeight(topBar);
  const footer = useRef<HTMLElement>(null);
  // The desktop's toasts sit 20 above the content area, past the version footer's strip.
  const footerHeight = useHeight(footer);
  const shellStyle: CSSProperties & Record<'--top-bar-height' | '--version-footer-height', string> =
    {
      '--top-bar-height': `${String(topBarHeight)}px`,
      '--version-footer-height': `${String(footerHeight)}px`,
    };
  return (
    <SeedCaptureProvider>
      <JumpPaletteProvider>
        <PushHealer />
        {/* The frame is the viewport, and a page scrolls inside its own main.
        Positioned and clipped, it holds what a page draws past it, such as
        screen-reader-only text (absolute, 1px) deep in a scroller, which
        would otherwise lay out against the document and stretch it, so a
        wheel over the top bar scrolled the frame. `clip`, not `hidden`, so
        no script or focus can scroll the frame itself either. */}
        <div
          data-slot="shell"
          className="relative flex h-dvh flex-col overflow-clip"
          style={shellStyle}
        >
          <SkipLink />
          {/* Solid well-950, the top bar's own ground, which the browser chrome
          also takes (theme-color): a translucent bar here let the status bar
          fade into it. The safe-area pad keeps the bar's ground under a status
          bar that overlays the page. */}
          <header
            ref={topBar}
            className="z-20 flex items-center gap-2 border-b border-line bg-well-950 frame-px-4 pt-[calc(0.5rem+env(safe-area-inset-top))] pb-2 max-lg:frame-px-2 max-md:flex-wrap max-md:gap-[4px] max-md:pr-[calc(8px+var(--frame-inset-right))] max-md:pl-[calc(8px+var(--frame-inset-left))] max-md:[&>button]:size-[44px]"
          >
            {context !== undefined && !desktop && <ProjectDrawer context={context} />}
            <WayLink
              link={{ to: '/' }}
              className="flex min-h-11 items-center gap-2 rounded text-ink-bright focus-visible:outline-2 focus-visible:outline-accent max-md:ml-[4px] max-md:h-[44px] max-md:min-h-0 max-md:max-w-max max-md:min-w-[44px] max-md:flex-1 max-md:basis-[44px] max-md:flex-wrap max-md:content-start max-md:overflow-hidden max-md:gap-x-[8px] max-md:gap-y-0 max-md:before:mr-[-8px] max-md:before:h-[44px] max-md:before:w-0 max-md:before:content-[''] md:min-h-9"
            >
              <BrandMark />
              <span className="sr-only">Mimir</span>
            </WayLink>
            <div className="ml-auto flex shrink-0 items-center gap-1 max-md:gap-[4px] max-md:[&>button]:size-[44px]">
              {!sidebarShown && <TopBarJumpTo />}
              <AttentionAlert />
              <TopBarMore theme={theme} onToggleTheme={toggle} />
            </div>
          </header>
          <ShellColumns sidebar={sidebarShown ? <ProjectSidebar context={context} /> : undefined}>
            <PwaUpdateBanner />
            {/* The routed page takes a notched phone's side insets (DESIGN.md, The
            frame's side insets), so every page's gutter starts past them; the
            banner and the footer take them inside their own grounds, and an
            in-page band that runs edge to edge cancels them (`frame-bleed-*`). */}
            <div data-slot="shell-page" className="flex min-h-0 flex-1 flex-col frame-page-x">
              <Outlet />
            </div>
            <VersionFooter ref={footer} />
          </ShellColumns>
        </div>
      </JumpPaletteProvider>
    </SeedCaptureProvider>
  );
}

/**
 * The sidebar beside the routed surface, and the Notice host. An open preview
 * drawer lies over the page, so nothing here
 * moves for it; the shell learns it is open only so a toast keeps clear of it.
 */
export function ShellColumns({
  sidebar,
  children,
}: {
  /** The sidebar, when it sits beside the page. */
  sidebar: ReactNode;
  children: ReactNode;
}) {
  const previewOpen = useDesktopPreviewOpen();
  const sidebarShown = sidebar !== undefined && sidebar !== null;
  return (
    <>
      <div className="flex min-h-0 flex-1">
        {sidebarShown && <div className="flex shrink-0">{sidebar}</div>}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col not-first:away-from-left-edge">
          {children}
        </div>
      </div>
      {/* The Notice host shows every toast the console raises: bottom-left on a desktop, clear
        of a sheet's footer on the right, of the sidebar, and of an open preview drawer, and on a
        phone at the top, under the top bar and clear of a bottom sheet's footer. */}
      <NoticeHost offsetPastSidebar={sidebarShown} clearOfPanel={previewOpen} />
    </>
  );
}
