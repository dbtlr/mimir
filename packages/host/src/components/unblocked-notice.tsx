import type { ReactNode } from 'react';

/** A task's cleared block, said in a Notice: its ID in mono, then what else is true. */
export function UnblockedNotice({ id, children }: { id: string; children?: ReactNode }) {
  return (
    <>
      <b className="font-mono [font-size-adjust:var(--mono-adjust)]">{id}</b> is unblocked{children}
    </>
  );
}
