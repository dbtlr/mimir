import { dayBefore, dayOf, shippedTime } from './work-page';

/*
 * The inbox's words (ADR 0048; ADR 0013, MMR-869 refinement): a row's detail
 * line under its project's name, and the page head's summary sentence.
 */

/**
 * "4 pieces, written 07:02" for a brief written today in `zone`; an older one
 * names its day first: "written yesterday, 07:05", "written 28 November, 07:03",
 * with the year when it is not this one. The time is 24-hour, as Shipped's is.
 */
export function briefDetail(
  brief: { pieces: number; savedAt: Date },
  zone: string,
  now = Date.now(),
): string {
  const pieces = `${brief.pieces.toLocaleString('en-US')} ${brief.pieces === 1 ? 'piece' : 'pieces'}`;
  return `${pieces}, written ${writtenWhen(brief.savedAt, zone, now)}`;
}

function writtenWhen(at: Date, zone: string, now: number): string {
  const day = dayOf(at.getTime(), zone);
  const today = dayOf(now, zone);
  const time = shippedTime(at, zone);
  if (day === today) {
    return time;
  }
  if (day === dayBefore(today)) {
    return `yesterday, ${time}`;
  }
  const date = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    timeZone: zone,
    year: day.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric',
  }).format(at);
  return `${date}, ${time}`;
}

/** The page head's one sentence: "3 unread briefs, newest first."; one brief has no order to name. */
export function briefSummary(count: number): string {
  return count === 1
    ? '1 unread brief.'
    : `${count.toLocaleString('en-US')} unread briefs, newest first.`;
}
