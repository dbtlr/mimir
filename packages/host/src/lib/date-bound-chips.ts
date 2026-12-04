import type { ListDateBounds } from '../api/browse-queries';
import { dayOf } from './work-page';

/*
 * The date bounds a link carries onto a list (ADR 0013, MMR-725 refinement),
 * each as its own removable chip: "Since 20 November", "Until 24 November".
 * The Artifacts, Tasks, and Seeds lists show them the same way.
 */

/** A carried date bound as its chip: the URL key it removes, its words, and its date. */
export type DateBoundChip = {
  key: 'atOrAfter' | 'atOrBefore';
  lead: 'Since' | 'Until';
  value: string;
};

const BARE_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ZONED_INSTANT = /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/i;

/**
 * "20 November", or "20 November 2025" outside `year`. A bare date is named as
 * written; a zoned instant by its calendar day in `zone`. Anything else shows as is.
 */
function dateLabel(value: string, zone: string, year: string): string {
  const bare = BARE_DATE.test(value);
  const at = Date.parse(bare ? `${value}T00:00:00.000Z` : value);
  if (Number.isNaN(at) || (!bare && !ZONED_INSTANT.test(value))) {
    return value;
  }
  // The instant itself is formatted, never a day string rebuilt from its parts.
  const timeZone = bare ? 'UTC' : zone;
  const inYear =
    new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric' }).format(at) === year;
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    timeZone,
    ...(inYear ? {} : { year: 'numeric' }),
  }).format(at);
}

/** The chips a URL's date bounds show, Since before Until. A date outside this year in `zone` names its year. */
export function dateBoundChips(
  bounds: ListDateBounds,
  { zone, now = Date.now() }: { zone: string; now?: number },
): DateBoundChip[] {
  const thisYear = dayOf(now, zone).slice(0, 4);
  const chips: DateBoundChip[] = [];
  if (bounds.atOrAfter !== undefined) {
    chips.push({
      key: 'atOrAfter',
      lead: 'Since',
      value: dateLabel(bounds.atOrAfter, zone, thisYear),
    });
  }
  if (bounds.atOrBefore !== undefined) {
    chips.push({
      key: 'atOrBefore',
      lead: 'Until',
      value: dateLabel(bounds.atOrBefore, zone, thisYear),
    });
  }
  return chips;
}
