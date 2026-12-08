import { toast } from './patterns/notice';

/**
 * The undo Notice (MMR-125) that Archive project, in a project's More, raises
 * once the archive lands: `Archived <title>` with an inline Undo (ADR 0019,
 * the MMR-736 refinement's rule 4). Deliberately the ONLY safety on archive:
 * there is no confirm dialog on either side; Undo unarchives.
 *
 * `duration` overrides the toast's five-second default. Archive project in a
 * project's More (MMR-794) passes a longer window: it may still be the nearest
 * recovery affordance at the moment of archive, so it holds longer than a
 * passing confirmation would.
 */
export function archivedUndoToast(
  title: string,
  onUnarchive: () => void,
  options?: { duration?: number },
): void {
  // The project's name is ink-bright 600 in the Notice's ink line (DESIGN.md, Toast).
  toast(
    <>
      Archived <b>{title}</b>
    </>,
    {
      action: { label: 'Undo', onClick: onUnarchive },
      duration: options?.duration,
    },
  );
}
