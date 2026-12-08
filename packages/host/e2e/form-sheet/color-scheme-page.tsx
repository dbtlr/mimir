import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from '@tanstack/react-router';

import { AppearancePage } from '../../src/routes/settings-appearance';

/**
 * The console's theme switch, the real Appearance page, beside parts the
 * browser draws itself: a native date picker, a native select, and a scrolling
 * box, whose scrollbar the browser draws where `scrollbar-color` is not honored (e2e/color-scheme.test.ts). The page runs taller
 * than the viewport, so the root scrolls and shows its own scrollbar. A bare
 * memory router holds it, since the page's back link is a router link.
 */
function ColorSchemeRoot() {
  return (
    <div className="flex min-h-[200vh] flex-col">
      <AppearancePage />
      <div className="flex flex-col gap-3 p-5">
        <input data-probe="date" type="date" defaultValue="2026-12-08" className="w-fit" />
        <select data-probe="select" defaultValue="dark" className="w-fit">
          <option value="dark">Dark</option>
          <option value="light">Light</option>
        </select>
        <div data-probe="scroller" className="h-24 w-64 overflow-y-scroll">
          <p className="h-96 text-ink">A box that runs on past its height.</p>
        </div>
      </div>
    </div>
  );
}

const router = createRouter({
  history: createMemoryHistory({ initialEntries: ['/settings/appearance'] }),
  routeTree: createRootRoute({ component: ColorSchemeRoot }),
});

export function ColorSchemePage() {
  return <RouterProvider router={router} />;
}
