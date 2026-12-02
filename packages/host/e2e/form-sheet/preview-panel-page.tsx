import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from '@tanstack/react-router';
import { useState } from 'react';

import { PreviewPanel, PreviewRelation } from '../../src/components/patterns/feed/preview-panel';
import type { Preview } from '../../src/components/patterns/feed/preview-panel';

const params = new URLSearchParams(globalThis.location.search);

// `?text=200` doubles the root font size, as an operator's 200% text setting does.
if (params.get('text') === '200') {
  document.documentElement.style.fontSize = '200%';
}

/** `?title=long` sets a title that wraps to many lines; the default wraps to one or two. */
const LONG_TITLE =
  'Move the installation’s remote store onto the new replication protocol without dropping a write that arrived while the old one drained, and say so in the status line';

const PREVIEW: Preview = {
  action: { label: 'Start', name: 'Start MMR-762', onAction: () => undefined },
  age: '3d',
  facts: [
    { label: 'Phase', value: 'Console polish' },
    { label: 'Parent', value: <PreviewRelation id="MMR-717" title="The feed's preview panel" /> },
    {
      label: 'Depends on',
      value: (
        <>
          <PreviewRelation id="MMR-811" title="One shared hook for the scroll cue" />
          <PreviewRelation id="MMR-720" title="The preview panel" />
        </>
      ),
    },
    { label: 'Size', value: 'Small' },
    { label: 'Delivery', value: 'MMR-d2' },
  ],
  id: 'MMR-762',
  lead: 'Ready',
  open: { to: '/' },
  project: 'Mimir',
  reason: (
    <>
      <strong>Ready to start.</strong> Nothing it depends on is open, and it sits first in its
      phase, so it is the next task to pick up. Its acceptance criteria name a Chromium check at a
      landscape phone viewport.
    </>
  ),
  text: 'The preview panel fits its content up to 88% of the visible viewport. Its header and footer stay put while the body scrolls between them, and a long title at a large text size can take that room.',
  title: params.get('title') === 'long' ? LONG_TITLE : 'A long preview title can crowd the footer',
};

function PreviewRoot() {
  const [open, setOpen] = useState(true);
  return (
    <main className="p-4">
      <button
        type="button"
        onClick={() => {
          setOpen(true);
        }}
      >
        Show preview
      </button>
      <PreviewPanel
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        preview={PREVIEW}
        shownKey="MMR-762"
      />
    </main>
  );
}

const router = createRouter({
  history: createMemoryHistory(),
  routeTree: createRootRoute({ component: PreviewRoot }),
});

/**
 * The preview panel open on one task's preview, under a bare memory router for
 * Open's link, with a body long enough to scroll, `?title=long` for a title
 * that wraps to many lines, and `?text=200` for 200% text (e2e/preview-panel.test.ts).
 */
export function PreviewPanelPage() {
  return <RouterProvider router={router} />;
}
