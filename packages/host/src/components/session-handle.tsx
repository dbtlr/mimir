import { Fragment } from 'react';

import type { AssignmentSide, SessionHandle as Session } from '../lib/timeline';

/*
 * A session as the record timeline and a task's preview name it (DESIGN.md,
 * Type): its role is a name, set in sans `ink-dim`; its handle is an
 * identifier, set in 13 mono in the ink of the line around it.
 */

/** One session: "Main" in sans, then `claude-code/7f3a` in mono. */
export function SessionHandle({ session }: { session: Session }) {
  return (
    <>
      <span className="text-ink-dim">{session.role}</span>{' '}
      <span className="font-mono text-meta">{session.handle}</span>
    </>
  );
}

/** Sessions on one line, joined by a middle dot. */
export function SessionHandles({ sessions }: { sessions: readonly Session[] }) {
  return sessions.map((session, index) => (
    <Fragment key={session.role}>
      {index > 0 && ' · '}
      <SessionHandle session={session} />
    </Fragment>
  ));
}

/** One side of a reassignment: its sessions, "Unassigned", or an unreadable snapshot's text in mono. */
function Side({ side }: { side: AssignmentSide }) {
  if (typeof side === 'string') {
    return <span className="font-mono text-meta">{side}</span>;
  }
  return side.length === 0 ? 'Unassigned' : <SessionHandles sessions={side} />;
}

/** A session reassignment's two sides: "Main codex/a → Main codex/a · Worker claude/b". */
export function SessionReassignment({ from, to }: { from: AssignmentSide; to: AssignmentSide }) {
  return (
    <>
      <Side side={from} /> → <Side side={to} />
    </>
  );
}
