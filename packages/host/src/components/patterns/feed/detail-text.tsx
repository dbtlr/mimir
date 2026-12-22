import type { ReactNode } from 'react';

/** A card's or an entry row's detail, after the words it opens with: bold, in ink-bright, as the item's kind reads. */
export function DetailText({
  lead,
  children,
}: {
  lead?: string | undefined;
  children?: ReactNode;
}) {
  return (
    <>
      {lead !== undefined && <b className="font-semibold text-ink-bright">{lead}</b>}
      {lead !== undefined && children !== undefined && ' '}
      {children}
    </>
  );
}
