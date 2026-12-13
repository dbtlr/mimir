import { useState } from 'react';

import { AuthoringSheet } from './authoring-sheet';
import { ActionButton } from './ui/action-button';

/**
 * New task: opens the authoring sheet (MMR-227) pre-filled to the project, or
 * to `home` when the page is a container or is narrowed to one (MMR-975). In a record header it is the
 * container's main action, the one solid button (MMR-726), or the page outline
 * while another surface holds the primary action (`outline`, ADR 0050, MMR-974);
 * in an empty frontier it is a quiet outline.
 */
export function NewTaskButton({
  projectKey,
  offline,
  home,
  main = false,
  outline = false,
}: {
  projectKey: string;
  offline?: boolean;
  /** A container id to file into — the sheet opens with it as the home. */
  home?: string;
  /** The record header's main action. */
  main?: boolean;
  /** The main action steps back to the page outline; the same button, so an open sheet stays. */
  outline?: boolean;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      {main ? (
        <ActionButton
          size="header"
          variant={outline ? 'pageOutline' : 'action'}
          aria-haspopup="dialog"
          disabled={offline === true}
          onClick={() => setOpen(true)}
        >
          New task
        </ActionButton>
      ) : (
        <button
          type="button"
          aria-label="New task"
          aria-haspopup="dialog"
          disabled={offline === true}
          onClick={() => setOpen(true)}
          className="rounded border border-line bg-well-850 px-3 py-1.5 text-xs font-medium whitespace-nowrap text-ink transition-colors hover:bg-well-800 hover:text-ink-bright focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40"
        >
          +<span className="hidden sm:inline"> New task</span>
        </button>
      )}

      <AuthoringSheet
        open={open}
        onOpenChange={setOpen}
        projectKey={projectKey}
        offline={offline}
        prefill={home === undefined ? undefined : { home }}
      />
    </>
  );
}
