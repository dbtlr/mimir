import type { BriefTheme } from '@mimir/contract';
import type { ComponentProps, ReactNode } from 'react';

import { cn } from '../../lib/cn';

/*
 * The console chrome's icons (MMR-715): one 24px grid, one stroke weight, drawn
 * in `currentColor`. They are decoration; the control that holds one carries
 * the name. The default size follows the icon button: 22px on a phone, 18px
 * from `md` up.
 */
function Icon({ className, children, ...props }: ComponentProps<'svg'>) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn('size-[22px] shrink-0 md:size-[18px]', className)}
      {...props}
    >
      {children}
    </svg>
  );
}

type IconProps = { className?: string };

export function MenuIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M4 6.5h16M4 12h16M4 17.5h16" />
    </Icon>
  );
}

/** A frozen (archived) project's mark: six arms with a chevron near each tip. */
export function SnowflakeIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9M9.5 4.5 12 6.5l2.5-2M9.5 19.5l2.5-2 2.5 2M4.5 10.6l3.1.6-1 3M19.5 13.4l-3.1-.6 1-3M6.6 7.8l1 3-3.1.6M17.4 16.2l-1-3 3.1-.6" />
    </Icon>
  );
}

export function SearchIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <circle cx="10.5" cy="10.5" r="6" />
      <path d="m15 15 5 5" />
    </Icon>
  );
}

/** The inbox's tray: a tray with its open lip, where unread briefs collect (MMR-869). */
export function InboxIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M3 14.25 5.7 6.45A2.25 2.25 0 0 1 7.8 4.95h8.4a2.25 2.25 0 0 1 2.1 1.5l2.7 7.8V18a2.25 2.25 0 0 1-2.25 2.25H5.25A2.25 2.25 0 0 1 3 18z" />
      <path d="M3 14.25h4.8l1.5 2.25h5.4l1.5-2.25H21" />
    </Icon>
  );
}

export function RefreshIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M20 7v5h-5M4 17v-5h5M6.1 8.2A7 7 0 0 1 18.7 7M17.9 15.8A7 7 0 0 1 5.3 17" />
    </Icon>
  );
}

export function MoonIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M20.5 13.2A8.5 8.5 0 1 1 10.8 3.5a6.6 6.6 0 0 0 9.7 9.7Z" />
    </Icon>
  );
}

export function SunIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2m0 15v2M2.5 12h2m15 0h2M5.3 5.3l1.4 1.4m10.6 10.6 1.4 1.4m0-13.4-1.4 1.4M6.7 17.3l-1.4 1.4" />
    </Icon>
  );
}

export function MoreIcon({ className }: IconProps) {
  return (
    <Icon className={className} fill="currentColor" stroke="none">
      <circle cx="5.5" cy="12" r="1.6" />
      <circle cx="12" cy="12" r="1.6" />
      <circle cx="18.5" cy="12" r="1.6" />
    </Icon>
  );
}

export function CloseIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M6 6l12 12M18 6 6 18" />
    </Icon>
  );
}

/** Filter: three lines narrowing downward, the list page's Filter chip (MMR-724). */
export function FilterIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M4 7h16M7 12h10M10 17h4" />
    </Icon>
  );
}

/** Plus: a new record, the Seeds list's File a seed (MMR-725). */
export function PlusIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M12 5v14M5 12h14" />
    </Icon>
  );
}

export function SettingsIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
      <circle cx="15" cy="7" r="2" />
      <circle cx="9" cy="17" r="2" />
    </Icon>
  );
}

export function ChevronDownIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="m6 9 6 6 6-6" />
    </Icon>
  );
}

export function ChevronLeftIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="m15 6-6 6 6 6" />
    </Icon>
  );
}

export function ChevronRightIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="m9 6 6 6-6 6" />
    </Icon>
  );
}

/** A link that leaves the console: an arrow out to the top right (Open in T3, a pull request). */
export function ExternalIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M8 16 16 8m-7 0h7v7" />
    </Icon>
  );
}

/*
 * Key glyphs for a key hint (the jump palette's footer), drawn on the same
 * grid rather than taken from the system font, so they match its weight.
 */

export function ArrowUpIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M12 19V5m-6 6 6-6 6 6" />
    </Icon>
  );
}

export function ArrowDownIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M12 5v14m-6-6 6 6 6-6" />
    </Icon>
  );
}

export function EnterKeyIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M19 5v7a3 3 0 0 1-3 3H5m4-4-4 4 4 4" />
    </Icon>
  );
}

export function CommandKeyIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M9 9V6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V9Z" />
    </Icon>
  );
}

/**
 * A brief piece's lens glyph. A function, not a module-level table: JSX built
 * at import runs before the bundled JSX runtime is initialized in the host's
 * server build, which then fails to start.
 */
function lensPath(lens: BriefTheme): ReactNode {
  switch (lens) {
    case 'forgotten': {
      return <path d="M3.75 12a8.25 8.25 0 1 0 2.4-5.85M3 3.75v3.9h3.9M12 7.5v4.8l3 1.95" />;
    }
    case 'momentum': {
      return <path d="M3 18l6-6 3.75 3.75L21 7.5M15 7.5h6v6" />;
    }
    case 'next_direction': {
      return <path d="M4.5 21v-8.25a5.25 5.25 0 0 1 5.25-5.25H19.5M15 3l4.5 4.5-4.5 4.5" />;
    }
    case 'opportunity': {
      return (
        <path d="M12 2.7l2.25 7.05 7.05 2.25-7.05 2.25L12 21.3 9.75 14.25 2.7 12l7.05-2.25z" />
      );
    }
    case 'outdated': {
      return (
        <>
          <rect x="3.75" y="5.25" width="16.5" height="15" rx="2.25" />
          <path d="M3.75 9.75h16.5M8.25 3v4.5M15.75 3v4.5M9 13.5l6 4.5M15 13.5l-6 4.5" />
        </>
      );
    }
    case 'seed_pattern': {
      return (
        <>
          <circle cx="6" cy="17.25" r="3" />
          <circle cx="18" cy="17.25" r="3" />
          <circle cx="12" cy="6.75" r="3" />
        </>
      );
    }
    case 'urgent': {
      return (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7.2v5.7M12 16.65v.15" />
        </>
      );
    }
    default: {
      const unexpected: never = lens;
      return unexpected;
    }
  }
}

/** A brief piece's lens glyph (ADR 0048), 16 square: its piece names the lens beside it. */
export function LensIcon({ lens, className }: IconProps & { lens: BriefTheme }) {
  return <Icon className={cn('size-4 md:size-4', className)}>{lensPath(lens)}</Icon>;
}
