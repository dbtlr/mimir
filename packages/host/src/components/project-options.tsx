import type { EngineNode } from '@mimir/contract';
import { useState } from 'react';
import type { ReactNode } from 'react';

import { usePinProject } from '../api/shell-mutations';
import { cn } from '../lib/cn';
import { STATUS_META } from '../lib/status';
import { SnowflakeIcon } from './ui/icons';
import { StatusMark } from './ui/state-mark';

/*
 * The parts of the project switcher's rows (MMR-497): a project's content,
 * its pin, and the pin's write.
 */

/** A project's needs-you count, plain, since the inbox's is the one that asks for attention; nothing at zero. */
export function NeedsYouCount({ count }: { count: number }) {
  if (count <= 0) {
    return null;
  }
  return (
    <span
      aria-label={`${String(count)} ${count === 1 ? 'needs you' : 'need you'}`}
      className="shrink-0 text-meta leading-5 font-normal text-ink-dim"
    >
      {count.toLocaleString('en-US')}
    </span>
  );
}

/** The mark of a frozen project: the icon set's snowflake, not the ❄ character, which some fonts draw as a colour emoji. */
export function Snowflake() {
  return <SnowflakeIcon className="size-3 text-ink-dim md:size-3" />;
}

/** The one 12-wide column a row's leading mark (dot, snowflake, or tiles) sits centred in, so the text after it lines up. */
export function LeadingMark({ children }: { children: ReactNode }) {
  return (
    <span aria-hidden="true" className="flex w-3 shrink-0 justify-center">
      {children}
    </span>
  );
}

/**
 * What a project list says in place of rows, or undefined when it has rows or
 * nothing to say. A read that failed or is loading speaks before a search, so a
 * search never reports no match for projects that have not arrived.
 */
export function projectListMessage(input: {
  query: string;
  hasRows: boolean;
  failed: boolean;
  loading: boolean;
}): string | undefined {
  const { query, hasRows, failed, loading } = input;
  if (hasRows) {
    return undefined;
  }
  if (failed) {
    return 'Couldn’t load the projects.';
  }
  if (loading) {
    return 'Loading projects…';
  }
  const typed = query.trim();
  return typed === '' ? undefined : `No project matches “${typed}”.`;
}

/**
 * A project row's content: its status (or snowflake), key, title, and
 * needs-you count. The dot and the snowflake are aria-hidden, so a screen
 * reader hears the status in words at the end (MMR-808, as MMR-807 did for
 * the sidebar's rows). A pinned row says so after it.
 */
export function ProjectRowContent({
  project,
  needsYou,
}: {
  project: EngineNode;
  needsYou: number;
}) {
  const frozen = project.archivedAt != null;
  return (
    <>
      <LeadingMark>{frozen ? <Snowflake /> : <StatusMark status={project.status} />}</LeadingMark>
      <span
        className={cn(
          'w-10 shrink-0 font-mono text-meta font-bold [font-size-adjust:var(--mono-adjust)]',
          frozen ? 'text-ink-dim' : 'text-ink-bright',
        )}
      >
        {project.id}
      </span>{' '}
      {/* The spaces part the row's accessible name; flex layout drops them visually. */}
      <span className={cn('min-w-0 flex-1 truncate', frozen && 'text-ink-dim')}>
        {project.title}
      </span>
      {/* No count, no space: it would otherwise stray into the name before the status. */}
      {needsYou > 0 && (
        <>
          {' '}
          <NeedsYouCount count={needsYou} />
        </>
      )}
      <span className="sr-only">, {projectStatusWord(project)}</span>
      {project.pinned === true && <span className="sr-only">, pinned</span>}
    </>
  );
}

/** What a screen reader hears in place of a project's dot or snowflake. */
export function projectStatusWord(project: EngineNode): string {
  return project.archivedAt != null ? 'Archived' : STATUS_META[project.status].label;
}

/**
 * The pin a project row carries: a pointer-only affordance, since the keyboard
 * pins from the search box (Alt+P). It holds no focusable control, so focus
 * stays in the search box, and its click stops at the pin, so it does not
 * open the row. Shown on hover or highlight from `md` up, and always once
 * pinned; a 44 tap target on a phone, 28 from `md` up.
 */
export function PinToggle({
  pinned,
  pinnable,
  onToggle,
}: {
  pinned: boolean;
  pinnable: boolean;
  onToggle: () => void;
}) {
  return (
    <span
      aria-hidden="true"
      data-pin=""
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
      className={cn(
        'flex size-7 shrink-0 items-center justify-center rounded text-ink-dim transition-colors hover:text-ink-bright max-md:size-11',
        !pinned &&
          'md:opacity-0 md:group-data-[highlighted]/row:opacity-100 md:group-hover/row:opacity-100',
        pinned && 'text-accent',
        !pinnable && 'opacity-40',
      )}
    >
      <svg
        width="13"
        height="13"
        viewBox="0 0 24 24"
        fill={pinned ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
      </svg>
    </span>
  );
}

/**
 * Toggle a project's pin, announcing the change politely. Archived projects
 * cannot be written, and nothing saves offline; `toggle` says whether it wrote.
 */
export function usePinToggle(offline: boolean): {
  announcement: string;
  toggle: (project: EngineNode) => boolean;
} {
  const pin = usePinProject();
  const [announcement, setAnnouncement] = useState('');
  const toggle = (project: EngineNode) => {
    if (offline || project.archivedAt != null) {
      return false;
    }
    const next = project.pinned !== true;
    pin.mutate({ key: project.id, pinned: next });
    setAnnouncement(`${next ? 'Pinned' : 'Unpinned'} ${project.id}`);
    return true;
  };
  return { announcement, toggle };
}
