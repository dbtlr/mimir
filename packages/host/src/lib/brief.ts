import type { BriefTheme, EngineBrief } from '@mimir/contract';

import { dayBefore, dayOf, shippedTime } from './work-page';

/*
 * How a project page names and dates its daily brief (ADR 0048, ADR 0019
 * MMR-868 refinement), in the reader's zone and 24-hour time.
 */

/** Each lens's name, as a piece's lead shows it. */
export const LENS_NAMES: Record<BriefTheme, string> = {
  forgotten: 'Forgotten',
  momentum: 'Momentum',
  next_direction: 'What comes next',
  opportunity: 'Opportunity',
  outdated: 'Out of date',
  seed_pattern: 'Pattern in seeds',
  urgent: 'Urgent',
};

/** How many days back a brief is named by its weekday: within the week, today included. */
const WEEKDAY_SPAN = 6;

/** A day's weekday or its date: "Thursday" within the week, else "28 November" (with the year when it is not this one). */
function dayName(at: Date, zone: string, now: number): { name: string; weekday: boolean } {
  const day = dayOf(at.getTime(), zone);
  const today = dayOf(now, zone);
  let earliest = today;
  for (let back = 0; back < WEEKDAY_SPAN; back += 1) {
    earliest = dayBefore(earliest);
  }
  if (day >= earliest && day <= today) {
    return {
      name: new Intl.DateTimeFormat('en-GB', { timeZone: zone, weekday: 'long' }).format(at),
      weekday: true,
    };
  }
  return {
    name: new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'long',
      timeZone: zone,
      year: day.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric',
    }).format(at),
    weekday: false,
  };
}

/** A brief named by its day: "Thursday's brief", or "The brief of 28 November" past the week. */
export function briefName(at: Date, zone: string, now = Date.now()): string {
  const { name, weekday } = dayName(at, zone, now);
  return weekday ? `${name}'s brief` : `The brief of ${name}`;
}

/** The desktop header's meta line: when, by which model, and from the board as it stood when. */
export function briefWritten(brief: EngineBrief, zone: string): string {
  const saved = shippedTime(brief.saved_at, zone);
  const page = shippedTime(brief.page_read_at, zone);
  return `Written at ${saved} by ${brief.model}, from the board as it stood at ${page}.`;
}

/** The day a brief was written: "Thursday" within the week, else "28 November". */
export function briefDay(brief: EngineBrief, zone: string, now = Date.now()): string {
  return dayName(brief.saved_at, zone, now).name;
}

/** A phone's meta row: "Thursday, written 07:02". */
export function briefDayWritten(brief: EngineBrief, zone: string, now = Date.now()): string {
  return `${dayName(brief.saved_at, zone, now).name}, written ${shippedTime(brief.saved_at, zone)}`;
}

/**
 * When a brief with no pieces found nothing: "this morning" for today's,
 * else its day ("on Thursday", "on 28 November").
 */
export function briefMorning(savedAt: Date, zone: string, now = Date.now()): string {
  if (dayOf(savedAt.getTime(), zone) === dayOf(now, zone)) {
    return 'this morning';
  }
  return `on ${dayName(savedAt, zone, now).name}`;
}

/** The strip's lead, naming the previous brief by the day it was written: "Since Wednesday's brief". */
export function stripLead(previousSavedAt: Date, zone: string, now = Date.now()): string {
  const { name, weekday } = dayName(previousSavedAt, zone, now);
  return weekday ? `Since ${name}'s brief` : `Since the brief of ${name}`;
}

/** One count of the strip, in words: "7 tasks finished", "1 session", "5 new seeds". */
export function stripCount(kind: 'tasks' | 'sessions' | 'seeds', count: number): string {
  const one = count === 1;
  switch (kind) {
    case 'tasks': {
      return `${String(count)} ${one ? 'task' : 'tasks'} finished`;
    }
    case 'sessions': {
      return `${String(count)} ${one ? 'session' : 'sessions'}`;
    }
    case 'seeds': {
      return `${String(count)} new ${one ? 'seed' : 'seeds'}`;
    }
    default: {
      const unexpected: never = kind;
      return unexpected;
    }
  }
}
