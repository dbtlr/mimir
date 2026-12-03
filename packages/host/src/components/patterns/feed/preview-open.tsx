import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';

/*
 * Whether a desktop preview drawer is open (ADR 0019, MMR-873 refinement), for
 * the shell's Notice host alone: while it is, a toast ends clear of the
 * drawer. The page makes no room for the drawer, which lies over it.
 */

type PreviewOpen = { open: boolean; setOpen: (open: boolean) => void };

const PreviewOpenContext = createContext<PreviewOpen | null>(null);

/** Mount once in the shell, above every page that may open a preview. */
export function PreviewOpenProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const value = useMemo(() => ({ open, setOpen }), [open]);
  return <PreviewOpenContext.Provider value={value}>{children}</PreviewOpenContext.Provider>;
}

/** Whether a desktop preview drawer is open; false outside a provider. */
export function useDesktopPreviewOpen(): boolean {
  return useContext(PreviewOpenContext)?.open ?? false;
}

/** Tells the shell a desktop preview drawer is open while `open` holds. Only an open drawer reports. */
export function useReportDesktopPreview(open: boolean): void {
  const setOpen = useContext(PreviewOpenContext)?.setOpen;
  useEffect(() => {
    if (setOpen === undefined || !open) {
      return undefined;
    }
    setOpen(true);
    return () => {
      setOpen(false);
    };
  }, [open, setOpen]);
}
