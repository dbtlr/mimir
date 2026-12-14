import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef, useEffect, useRef, useState } from 'react';
import type { ComponentType, ReactNode, Ref } from 'react';
import { describe, expect, it } from 'vitest';

import { AlertDialog, AlertDialogContent, AlertDialogTitle } from '../components/ui/alert-dialog';
import { Dialog, DialogContent, DialogTitle } from '../components/ui/dialog';
import { Drawer, DrawerContent, DrawerTitle } from '../components/ui/drawer';

type Shell = ComponentType<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  finalFocus: () => HTMLElement | null;
  contentRef?: Ref<HTMLDivElement>;
  children: ReactNode;
}>;

const shells: [string, Shell][] = [
  [
    'an Alert Dialog',
    ({ open, onOpenChange, finalFocus, contentRef, children }) => (
      <AlertDialog open={open} onOpenChange={onOpenChange}>
        <AlertDialogContent finalFocus={finalFocus} ref={contentRef}>
          <AlertDialogTitle>Deny the device?</AlertDialogTitle>
          {children}
        </AlertDialogContent>
      </AlertDialog>
    ),
  ],
  [
    'a Dialog',
    ({ open, onOpenChange, finalFocus, contentRef, children }) => (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent finalFocus={finalFocus} ref={contentRef}>
          <DialogTitle>Give a reason</DialogTitle>
          {children}
        </DialogContent>
      </Dialog>
    ),
  ],
  [
    'a Drawer',
    ({ open, onOpenChange, finalFocus, contentRef, children }) => (
      <Drawer open={open} onOpenChange={onOpenChange}>
        <DrawerContent finalFocus={finalFocus} ref={contentRef}>
          <DrawerTitle>Edit task</DrawerTitle>
          {children}
        </DrawerContent>
      </Drawer>
    ),
  ],
];

/** Takes focus as it mounts, as the pair page's outcome does (MMR-585). */
function Outcome() {
  const message = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    message.current?.focus();
  }, []);
  return (
    <>
      <p ref={message} tabIndex={-1}>
        Denied
      </p>
      <a href="/settings/devices">Manage devices</a>
    </>
  );
}

/**
 * A confirm opened from the page whose answer replaces its opener with an outcome that takes focus,
 * so `finalFocus` finds nothing by the time the overlay closes, as on the pair page.
 */
function Page({ Shell, contentRef }: { Shell: Shell; contentRef?: Ref<HTMLDivElement> }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [decided, setDecided] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  return (
    <main>
      <button type="button">Before</button>
      {decided ? (
        <Outcome />
      ) : (
        <button
          ref={opener}
          type="button"
          onClick={() => {
            setAsking(true);
          }}
        >
          Ask
        </button>
      )}
      <button type="button">After</button>
      <Shell
        open={asking && !decided}
        onOpenChange={setAsking}
        finalFocus={() => (opener.current?.isConnected === true ? opener.current : null)}
        contentRef={contentRef}
      >
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setTimeout(() => {
              setDecided(true);
            }, 10);
          }}
        >
          Decide
        </button>
      </Shell>
    </main>
  );
}

describe('a finalFocus that finds nothing', () => {
  it.each(shells)('in %s keeps focus where the page handed it on close', async (_, Shell) => {
    render(<Page Shell={Shell} />);

    await userEvent.click(screen.getByRole('button', { name: 'Ask' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Decide' }));

    await expect(screen.findByText('Denied')).resolves.toHaveFocus();
  });

  it.each(shells)('in %s still hands its content to a caller ref', async (_, Shell) => {
    const contentRef = createRef<HTMLDivElement>();
    render(<Page Shell={Shell} contentRef={contentRef} />);

    await userEvent.click(screen.getByRole('button', { name: 'Ask' }));
    const decide = await screen.findByRole('button', { name: 'Decide' });

    expect(contentRef.current).toContainElement(decide);
  });
});
