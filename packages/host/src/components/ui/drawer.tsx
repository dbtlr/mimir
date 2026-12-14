import {
  Drawer as SdkDrawer,
  DrawerBackdrop as SdkDrawerBackdrop,
  DrawerContent as SdkDrawerContent,
  DrawerDescription as SdkDrawerDescription,
  DrawerTitle as SdkDrawerTitle,
} from '@ui-sdk/react/drawer';
import { useEffect } from 'react';
import type { ComponentProps } from 'react';

import { cn } from '../../lib/cn';
import { useMediaQuery } from '../../lib/use-media-query';
import { mergeClassName } from './class-name';
import { OVERLAY_BACKDROP_CLASS, OVERLAY_DESCRIPTION_CLASS, OVERLAY_TITLE_CLASS } from './dialog';
import { useKeptHandoff } from './final-focus';

/*
 * The Drawer primitive (ADR 0046): the surface of the Sheet pattern (ADR 0019,
 * MMR-736). Below `md` a sheet rises from the bottom, full screen for a form;
 * from `md` up it is a panel from the right, 440px for content and 640px for
 * a form. A left drawer is the sidebar below `lg`, the Navigation drawer
 * (MMR-799), 300 wide up to 88vw on the sidebar's well-950. UI SDK fixes `side` per
 * Drawer, so `Drawer` picks it from the viewport unless the caller passes one;
 * a drawer that crosses `md` while open slides to the new edge. The preview
 * panel (MMR-720, MMR-873) is its own size: a content-sized bottom sheet capped
 * at 88% of the visible viewport, and from `md` a 520 drawer under the top bar,
 * over a lighter scrim of its own that leaves the top bar undimmed.
 */

/** Trigger and Close carry behavior only; render Close as an ActionButton. */
export { DrawerClose, DrawerTrigger } from '@ui-sdk/react/drawer';

/** Tailwind's `md` breakpoint: where a bottom sheet becomes a right panel. */
export const DRAWER_DESKTOP_QUERY = '(min-width: 768px)';

/** The edge a Drawer opens from when the caller does not set one. */
export function useDrawerSide(): 'bottom' | 'right' {
  return useMediaQuery(DRAWER_DESKTOP_QUERY) ? 'right' : 'bottom';
}

type DrawerDriver = NonNullable<ComponentProps<typeof SdkDrawer>['driver']>;

/**
 * How a Drawer moves. On a touch screen UI SDK's `auto` picks the scroll-snap
 * driver for a bottom sheet, and that driver slides even under reduced motion,
 * so reduced motion takes the pointer driver, which opens in place (ADR 0019 §8).
 */
export function useDrawerDriver(driver?: DrawerDriver): DrawerDriver {
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  return driver ?? (reducedMotion ? 'pointer' : 'auto');
}

export function Drawer({ side, driver, ...props }: ComponentProps<typeof SdkDrawer>) {
  const responsiveSide = useDrawerSide();
  const responsiveDriver = useDrawerDriver(driver);
  return <SdkDrawer side={side ?? responsiveSide} driver={responsiveDriver} {...props} />;
}

/*
 * The overlay scrim, or from `md` the preview drawer's: the same well-950 at
 * 45% with no blur, from the top bar's measured bottom, so the bar is not dimmed.
 */
const BACKDROP_CLASS = {
  overlay: '',
  preview: 'md:top-(--top-bar-height) md:bg-well-950/45 md:backdrop-blur-none',
} as const;

export function DrawerBackdrop({
  className,
  size = 'overlay',
  ...props
}: ComponentProps<typeof SdkDrawerBackdrop> & { size?: keyof typeof BACKDROP_CLASS }) {
  return (
    <SdkDrawerBackdrop
      className={mergeClassName(OVERLAY_BACKDROP_CLASS, BACKDROP_CLASS[size], className)}
      {...props}
    />
  );
}

/*
 * UI SDK sets position and translate; the panel gives size, surface, and
 * corners per edge. A bottom sheet caps at the visible viewport so the
 * on-screen keyboard never covers a field; a form sheet fills that height.
 * The panel is well-850, so a well-950 control on it reads by its ground as
 * well as its edge (DESIGN.md, Color roles); the Navigation drawer keeps the
 * sidebar's well-950 instead, where the Jump to field is the well-850 one.
 * In light the panel casts the ramp's overlay shadow and in dark none (MMR-939);
 * a sheet with its own light elevation scopes it to its side, which outranks it.
 */
const PANEL_CLASS =
  'group/drawer flex flex-col gap-3 overflow-y-auto border-line bg-well-850 p-4 text-ink outline-none light:shadow-overlay ' +
  'data-[side=bottom]:max-h-[min(88dvh,var(--visual-viewport-height,100dvh))] data-[side=bottom]:w-full data-[side=bottom]:rounded-t-xl data-[side=bottom]:border-t data-[side=bottom]:pb-[max(1rem,env(safe-area-inset-bottom))] ' +
  'data-[side=left]:h-dvh data-[side=left]:w-[300px] data-[side=left]:max-w-[88vw] data-[side=left]:border-r data-[side=left]:away-from-right-edge ' +
  'data-[side=right]:h-dvh data-[side=right]:border-l data-[side=right]:away-from-left-edge';

const SIZE_CLASS = {
  content: 'data-[side=right]:w-[min(100vw,440px)]',
  form: 'data-[side=bottom]:h-[var(--visual-viewport-height,100dvh)] data-[side=bottom]:max-h-none data-[side=bottom]:rounded-none data-[side=bottom]:border-t-0 data-[side=right]:w-[min(100vw,640px)]',
  // The sidebar below `lg` (MMR-799): its own well-950 surface and 12 padding, clear of the phone's insets.
  navigation:
    'gap-0 bg-well-950 p-3 frame-px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))]',
  // The drawer starts at the top bar's measured bottom, where its scrim starts.
  // It drops UI SDK's inline `will-change: translate` at rest: while that hint
  // holds its layer, Chromium keeps the pixels it rastered mid-slide, so the
  // right drawer leaves stale marks in the viewport's last column and the
  // bottom sheet's hairlines spread over 2 to 3 rows. The slide composites
  // without the hint. The Content and Form sheets keep it: at rest after their
  // slide they show no such marks in 24 captures (e2e/right-sheet-columns.test.ts,
  // MMR-913).
  preview:
    'will-change-auto! ' +
    'data-[side=bottom]:max-h-[calc(var(--visual-viewport-height,100dvh)*0.88)] data-[side=bottom]:border-sheet-seam light:data-[side=bottom]:elevation-sheet-up ' +
    'data-[side=right]:mt-(--top-bar-height) data-[side=right]:h-[calc(100dvh-var(--top-bar-height,0px))] data-[side=right]:w-[min(100vw,520px)] data-[side=right]:border-ink-ghost light:data-[side=right]:border-line-bright light:data-[side=right]:shadow-panel',
} as const;

/**
 * The bar that shows a bottom sheet can be dragged down; hidden on other edges,
 * and on a form sheet, which fills the screen and closes from its top bar.
 */
function DrawerGrip() {
  return (
    <div
      aria-hidden="true"
      className="mx-auto -mt-1 hidden h-1 w-10 shrink-0 rounded-full bg-ink-faint group-data-[side=bottom]/drawer:block group-data-[size=form]/drawer:hidden group-data-[size=preview]/drawer:mt-2"
      data-slot="drawer-grip"
    />
  );
}

/*
 * A tap on the scrim keeps focus in the drawer, so closing returns it as
 * `finalFocus` says. UI SDK 0.1.0-beta.25 closes on a touch press outside only
 * after the tap's compatibility `mousedown`, whose default focuses the page
 * around the in-place backdrop and viewport, and a close that starts with focus
 * outside skips `finalFocus`. A mouse press outside fires no `mousedown`.
 */
function keepFocusOnScrimPress(event: MouseEvent) {
  const part =
    event.target instanceof Element
      ? event.target.closest(
          '[data-slot="drawer-content"], [data-slot="drawer-viewport"], [data-slot="drawer-backdrop"]',
        )
      : null;
  if (part !== null && part.getAttribute('data-slot') !== 'drawer-content') {
    event.preventDefault();
  }
}

export function DrawerContent({
  children,
  className,
  size = 'content',
  finalFocus: given,
  ref: givenRef,
  ...props
}: ComponentProps<typeof SdkDrawerContent> & { size?: keyof typeof SIZE_CLASS }) {
  const { finalFocus, ref } = useKeptHandoff(given, givenRef);
  useEffect(() => {
    // Each drawer adds its own listener: the browser keeps one copy of a shared one.
    const keep = (event: MouseEvent) => keepFocusOnScrimPress(event);
    document.addEventListener('mousedown', keep, true);
    return () => document.removeEventListener('mousedown', keep, true);
  }, []);
  return (
    <SdkDrawerContent
      className={mergeClassName(PANEL_CLASS, SIZE_CLASS[size], className)}
      data-size={size}
      finalFocus={finalFocus}
      ref={ref}
      {...props}
    >
      {(state) => (
        <>
          <DrawerGrip />
          {typeof children === 'function' ? children(state) : children}
        </>
      )}
    </SdkDrawerContent>
  );
}

export function DrawerTitle({ className, ...props }: ComponentProps<typeof SdkDrawerTitle>) {
  return <SdkDrawerTitle className={mergeClassName(OVERLAY_TITLE_CLASS, className)} {...props} />;
}

export function DrawerDescription({
  className,
  ...props
}: ComponentProps<typeof SdkDrawerDescription>) {
  return (
    <SdkDrawerDescription
      className={mergeClassName(OVERLAY_DESCRIPTION_CLASS, className)}
      {...props}
    />
  );
}

/** The row of answers at the foot of a Drawer, pinned down when the body is short. */
export function DrawerFooter({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('mt-auto flex justify-end gap-2 pt-1', className)} {...props} />;
}
