import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { FeedCard } from '../components/patterns/feed/card';
import { FeedPreview } from '../components/patterns/feed/feed-preview';
import { PreviewOpenProvider } from '../components/patterns/feed/preview-open';
import { nodeLink } from '../lib/record-url';
import { ShellColumns } from '../routes/shell';
import { renderInRouter } from './router';
import { stubViewport } from './viewport';
import type { Viewport } from './viewport';

/*
 * The shell and an open preview drawer (ADR 0019, MMR-873 refinement): the
 * drawer lies over the page, and the shell learns it is open only so the
 * Notice host keeps a toast 20 short of its 520. That the page moves nothing
 * is a real browser's to check (e2e/preview-drawer.test.ts); here the Notice
 * host's width rule is read from the DOM.
 */

afterEach(() => {
  vi.unstubAllGlobals();
});

async function renderShellWithFeed(viewport: Viewport, sidebar = true) {
  stubViewport(viewport);
  return renderInRouter(
    <PreviewOpenProvider>
      <ShellColumns sidebar={sidebar ? <aside aria-label="Project">Sidebar</aside> : undefined}>
        <main>
          <FeedPreview
            preview={() => ({ lead: <span>Ready</span>, open: nodeLink('MMR-1'), title: 'A task' })}
          >
            <FeedCard previewKey="MMR-1" lead={<span>Ready</span>} title="A task" />
          </FeedPreview>
        </main>
      </ShellColumns>
    </PreviewOpenProvider>,
  );
}

const toastRegionClasses = () =>
  document.querySelector('[data-slot="toast-region"]')?.className.split(/\s+/) ?? [];

describe('the shell while a preview drawer is open', () => {
  it('narrows a toast to end 20 short of the 520 drawer, past the sidebar, until it closes', async () => {
    await renderShellWithFeed('desktop');
    expect(toastRegionClasses()).not.toContain('md:max-w-[calc(100vw-16rem-560px)]');
    await userEvent.click(screen.getByRole('button', { name: 'A task' }));
    expect(toastRegionClasses()).toContain('md:max-w-[calc(100vw-16rem-560px)]');
    await userEvent.click(screen.getByRole('button', { name: 'Close preview' }));
    expect(toastRegionClasses()).not.toContain('md:max-w-[calc(100vw-16rem-560px)]');
  });

  it('narrows a toast by the drawer alone where no sidebar is beside the page', async () => {
    await renderShellWithFeed('tablet', false);
    await userEvent.click(screen.getByRole('button', { name: 'A task' }));
    expect(toastRegionClasses()).toContain('md:max-w-[calc(100vw-560px-var(--frame-inset-left))]');
  });

  it('keeps a toast’s place on a phone, where the preview is a bottom sheet', async () => {
    await renderShellWithFeed('phone', false);
    await userEvent.click(screen.getByRole('button', { name: 'A task' }));
    expect(toastRegionClasses().filter((name) => name.startsWith('md:max-w-'))).toEqual([]);
  });
});
