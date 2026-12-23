import type { ReactElement } from 'react';

import type { FoldDay } from '../components/patterns/feed/day-fold';
import { dayBefore, dayOf, shippedTime } from './work-page';

/*
 * A list's rows folded by the day they happened: the Tasks list's finished work and the Artifacts list share
 * one grouping and one way of naming a day.
 */

/** "Today", "Yesterday", or "Sunday, 22 November": a fold's day, named in UTC so no zone moves it. */
export function foldLabel(day: string, today: string): string {
  if (day === today) {
    return 'Today';
  }
  if (day === dayBefore(today)) {
    return 'Yesterday';
  }
  const parts = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
    weekday: 'long',
  }).formatToParts(Date.parse(`${day}T00:00:00.000Z`));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? '';
  return `${part('weekday')}, ${part('day')} ${part('month')}`;
}

/** An instant's day as prose names it: "18 December", with the year when it is not this one. */
export function dayName(at: Date, zone: string, now = Date.now()): string {
  const year = dayOf(at.getTime(), zone).slice(0, 4);
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    timeZone: zone,
    year: year === dayOf(now, zone).slice(0, 4) ? undefined : 'numeric',
  }).format(at);
}

/**
 * An instant as a record's facts read it, in the timeline's voice: "Today,
 * 14:52", "Yesterday, 09:05", "23 November, 09:14", with the year when it is
 * not this one, in `zone` and 24-hour time.
 */
export function dayAndTime(at: Date, zone: string, now = Date.now()): string {
  const day = dayOf(at.getTime(), zone);
  const today = dayOf(now, zone);
  const time = shippedTime(at, zone);
  if (day === today) {
    return `Today, ${time}`;
  }
  if (day === dayBefore(today)) {
    return `Yesterday, ${time}`;
  }
  return `${dayName(at, zone, now)}, ${time}`;
}

/** An instant beside a state's word: the time alone today ("14:20"), else its day too ("yesterday, 16:10"). */
export function momentName(at: Date, zone: string, now = Date.now()): string {
  const both = dayAndTime(at, zone, now);
  return both.startsWith('Today, ')
    ? shippedTime(at, zone)
    : both.replace(/^Yesterday/u, 'yesterday');
}

/** The same instant inside a sentence: "at 14:20", "yesterday at 16:10", "on 23 November at 09:14". */
export function momentPhrase(at: Date, zone: string, now = Date.now()): string {
  const name = momentName(at, zone, now);
  if (!name.includes(', ')) {
    return `at ${name}`;
  }
  const phrase = name.replace(', ', ' at ');
  return phrase.startsWith('yesterday') ? phrase : `on ${phrase}`;
}

/**
 * `items` folded by the day `at` falls on in `zone`, newest day first. Rows
 * keep the order `items` gives them within a day; the days sort on their own,
 * so an item out of order never opens an older day first.
 */
export function foldByDay<T>(
  items: readonly T[],
  {
    zone,
    at,
    row,
    now = Date.now(),
  }: {
    zone: string;
    /** When the item happened. */
    at: (item: T) => Date;
    /** The item's row, keyed by its record's ID. */
    row: (item: T) => ReactElement;
    now?: number;
  },
): FoldDay[] {
  const today = dayOf(now, zone);
  const days = new Map<string, T[]>();
  for (const item of items) {
    const day = dayOf(at(item).getTime(), zone);
    const bucket = days.get(day);
    if (bucket === undefined) {
      days.set(day, [item]);
    } else {
      bucket.push(item);
    }
  }
  const newestFirst = [...days.entries()].toSorted(([a], [b]) => b.localeCompare(a));
  return newestFirst.map(([day, dayItems]) => ({
    count: dayItems.length,
    key: day,
    label: foldLabel(day, today),
    rows: dayItems.map(row),
  }));
}
