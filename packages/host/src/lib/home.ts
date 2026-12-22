import type { NowTask, ReviewReport } from '../api/view-queries';
import type { ShippedDay } from '../components/patterns/feed/shipped-summary';
import { counted } from './inbox-words';
import type { SeedShow } from './seed-list';
import type { TaskPreset } from './task-list';
import { dayBefore, dayOf } from './work-page';

/*
 * The pure derivations behind Home: the page
 * title's day, the summary sentence under it, Now's cap and its count, the
 * Shipped week and its counts by project, and the spare-minute rows.
 */

/**
 * When a Now card's status began: a review's or a stage's submit, else the
 * start. Null when the submit's logged time could not be read as an instant
 * (an imported board, MMR-841): the card shows no time rather than the start's.
 */
export function statusSince(row: NowTask): Date | null {
  const submitted = row.task.status === 'under_review' || row.task.status === 'staged';
  return submitted ? row.submittedAt : row.startedAt;
}

/** How many Now cards Home shows: four on a phone, six from 768 up. */
const NOW_CAP = { desktop: 6, phone: 4 } as const;

/** "Monday, 23 November": the day `now` falls on in `zone`. */
export function homeDay(zone: string, now = Date.now()): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    timeZone: zone,
    weekday: 'long',
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? '';
  return `${part('weekday')}, ${part('day')} ${part('month')}`;
}

/** What the summary sentence counts. */
export type HomeCounts = {
  /** The inbox entries on the badge; undefined until the inbox read lands. */
  entries: number | undefined;
  /** The cards that need you, whether or not an entry for them is on the badge. */
  cards: number;
  /** The tasks in Now. */
  running: number;
  /** The tasks shipped in the last seven days. */
  shipped: number;
};

/** The work clause: what runs, and what shipped this week. */
function workClause({ running, shipped }: Pick<HomeCounts, 'running' | 'shipped'>): string {
  const runs =
    running === 0
      ? 'nothing is running'
      : `${counted(running, 'task')} ${running === 1 ? 'is' : 'are'} running`;
  let landed = 'nothing has shipped this week';
  if (shipped > 0) {
    // After a count of running tasks, "tasks" is already said.
    const what = running === 0 ? counted(shipped, 'task') : shipped.toLocaleString('en-US');
    landed = `${what} ${shipped === 1 ? 'has' : 'have'} shipped this week`;
  }
  return `${runs}, and ${landed}`;
}

/** Upper-cases a clause's first letter, for one that opens a sentence. */
function opening(clause: string): string {
  return clause.charAt(0).toUpperCase() + clause.slice(1);
}

/**
 * The one sentence under Home's title: what the inbox holds on the badge, then
 * what runs and what shipped this week. Each clause names its own part, so a
 * mixed page says plainly which parts are quiet; a page where nothing is on the
 * badge, needs you, runs, or shipped reads as a quiet week.
 */
export function homeSummary({ cards, entries, running, shipped }: HomeCounts): string {
  const work = workClause({ running, shipped });
  if (entries !== undefined && entries > 0) {
    const want = entries === 1 ? 'wants' : 'want';
    return `${counted(entries, 'entry', 'entries')} in your inbox ${want} attention. ${opening(work)}.`;
  }
  const quiet = entries === 0 && cards === 0 && running === 0 && shipped === 0;
  return quiet ? `A quiet week: ${work}.` : `${opening(work)}.`;
}

/** How many of `total` Now cards Home shows at this width. */
export function nowShown(total: number, { desktop }: { desktop: boolean }): number {
  return Math.min(total, desktop ? NOW_CAP.desktop : NOW_CAP.phone);
}

/** Now's head count: "6 of 9" when the cap hides cards, else the plain count. */
export function nowCount(total: number, width: { desktop: boolean }): number | string {
  const shown = nowShown(total, width);
  return shown < total ? `${String(shown)} of ${String(total)}` : total;
}

/**
 * The seven `YYYY-MM-DD` days ending today in `zone`, oldest first: the window
 * Shipped counts and the Tasks list's finished-in-the-last-7-days preset reads,
 * so the two count the same tasks.
 */
export function lastSevenDays(
  zone: string,
  now = Date.now(),
): { days: string[]; first: string; today: string } {
  const today = dayOf(now, zone);
  const days = [today];
  while (days.length < 7) {
    days.unshift(dayBefore(days[0] ?? today));
  }
  return { days, first: days[0] ?? today, today };
}

/** One project's shipped count. */
export type ShippedProject = { key: string; name: string; count: number };

/** The Shipped week: seven days oldest first, today last, and the counts by project. */
export type ShippedWeek = {
  days: ShippedDay[];
  byProject: ShippedProject[];
  total: number;
};

/** A `YYYY-MM-DD` day's weekday, long and short, named in UTC so no zone moves it. */
export function weekday(day: string, style: 'long' | 'short'): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: style }).format(
    Date.parse(`${day}T00:00:00.000Z`),
  );
}

/**
 * What shipped in the seven days ending today in `zone`: a done task. An
 * abandoned task is in the report's finished rows but did not ship. Projects
 * are counted most first, ties in the project list's order, and named as the
 * project list names them.
 */
export function shippedWeek({
  rows,
  projects,
  zone,
  now = Date.now(),
}: {
  rows: ReviewReport['shipped'];
  projects: ReviewReport['projects'];
  zone: string;
  now?: number;
}): ShippedWeek {
  const { days: window } = lastSevenDays(zone, now);
  const inWindow = new Set(window);
  const week = rows.filter(
    (row) => row.task.status === 'done' && inWindow.has(dayOf(row.finishedAt.getTime(), zone)),
  );
  const perProject = new Map<string, number>();
  for (const row of week) {
    perProject.set(row.project, (perProject.get(row.project) ?? 0) + 1);
  }
  const order = new Map(projects.map((project, index) => [project.key, index]));
  const names = new Map(projects.map((project) => [project.key, project.name]));
  const byProject = [...perProject.entries()]
    .map(([key, count]) => ({ count, key, name: names.get(key) ?? key }))
    .toSorted(
      (a, b) =>
        b.count - a.count ||
        (order.get(a.key) ?? Infinity) - (order.get(b.key) ?? Infinity) ||
        a.key.localeCompare(b.key),
    );
  const days = shippedDays(
    week.map((row) => row.finishedAt),
    zone,
    now,
  );
  return { byProject, days, total: week.length };
}

/**
 * The Shipped chart's seven days, oldest first and today last, each counting
 * the instants in `finished` that fall on it in `zone`; an instant outside the
 * window counts nowhere.
 */
export function shippedDays(
  finished: readonly Date[],
  zone: string,
  now = Date.now(),
): ShippedDay[] {
  const { days: window, today } = lastSevenDays(zone, now);
  const perDay = new Map(window.map((day) => [day, 0]));
  for (const at of finished) {
    const day = dayOf(at.getTime(), zone);
    const count = perDay.get(day);
    if (count !== undefined) {
      perDay.set(day, count + 1);
    }
  }
  return window.map((day) =>
    day === today
      ? { count: perDay.get(day) ?? 0, name: 'today', short: 'Today' }
      : { count: perDay.get(day) ?? 0, name: weekday(day, 'long'), short: weekday(day, 'short') },
  );
}

/**
 * The one project every key names, or undefined when they span projects or
 * there are none: a section opens one project's list only when it holds that
 * project's work alone (MMR-724, MMR-725), since the lists are per project.
 */
export function oneProject(keys: readonly string[]): string | undefined {
  const [first] = keys;
  return first !== undefined && keys.every((key) => key === first) ? first : undefined;
}

/**
 * Where a spare-minute row leads: the Needs you page, a Tasks preset or a
 * Seeds view in one project, the lists being per project, or a project's
 * Record health (a scoped page's, MMR-727). A Tasks preset may be `in` an
 * initiative or phase (MMR-801).
 */
export type MinuteDoor =
  | { list: 'needs-you' }
  | { list: 'tasks'; project: string; show: TaskPreset; in?: string }
  | { list: 'seeds'; project: string; show: SeedShow }
  | { list: 'doctor'; project: string };

/**
 * One spare-minute row: what it counts, how many, and the list it opens when
 * all of it is one project's. `key` names that project on a page that spans
 * projects (Home, MMR-941); a scoped page's rows leave it out, since the
 * scope names the project.
 */
export type MinuteRow = {
  name: string;
  count: number;
  door?: MinuteDoor;
  key?: string;
};

/** A door to `show` in the one project `keys` share, named by its key, or none when they span projects. */
function doorTo(
  keys: readonly string[],
  to: { list: 'tasks'; show: TaskPreset } | { list: 'seeds'; show: SeedShow },
): Pick<MinuteRow, 'door' | 'key'> {
  const project = oneProject(keys);
  return project === undefined ? {} : { door: { ...to, project }, key: project };
}

type ProjectCount =
  | 'toGroom'
  | 'untriaged'
  | 'runnable'
  | 'goingCold'
  | 'waitingOnOthers'
  | 'findings';

/**
 * What can wait for a spare minute, across projects: the `cards` that need you,
 * then a scoped page's rows in its order, with Home's own Ready to start and
 * Doctor findings (MMR-753).
 */
export function minuteRows(report: ReviewReport, cards: number): MinuteRow[] {
  const sum = (count: ProjectCount) =>
    report.projects.reduce((n, project) => n + project[count], 0);
  const holding = (count: ProjectCount) =>
    report.projects.filter((project) => project[count] > 0).map((project) => project.key);
  return [
    { count: cards, door: { list: 'needs-you' }, name: 'Everything that needs you' },
    {
      count: sum('toGroom'),
      name: 'To groom',
      ...doorTo(holding('toGroom'), { list: 'tasks', show: 'to-groom' }),
    },
    {
      count: sum('untriaged'),
      name: 'Seeds to triage',
      ...doorTo(holding('untriaged'), { list: 'seeds', show: 'to-triage' }),
    },
    {
      count: sum('runnable'),
      name: 'Ready to start',
      ...doorTo(holding('runnable'), { list: 'tasks', show: 'ready' }),
    },
    {
      count: sum('goingCold'),
      name: 'Going cold',
      ...doorTo(holding('goingCold'), { list: 'tasks', show: 'going-cold' }),
    },
    {
      count: sum('waitingOnOthers'),
      name: 'Waiting on others',
      ...doorTo(holding('waitingOnOthers'), { list: 'tasks', show: 'waiting-on-others' }),
    },
    { count: sum('findings'), name: 'Doctor findings' },
  ];
}
