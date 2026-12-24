import type { Distribution, PackedPage, StatusWord } from '@mimir/contract';
import { formatDay } from '@mimir/helpers';

import { validation } from '../errors';
import { SHIPPED_WINDOW_DAYS } from '../intent/work';
import type { Node } from '../model';
import { PACKED_PAGE_EXCERPTS as excerpts } from './store';
import type {
  PackedPageDecision,
  PackedPageDelivery,
  PackedPageList,
  PackedPageSeed,
  PackedPageSession,
} from './store';

type Titled = { id: string; title: string };
type Parent = Titled & { parent_id: string | null };
type Updated = Titled & { updated_at: string };
/** How an unfinished task stands against the rules, or null when there is nothing to say. */
type Standing = { standing: string | null };
type Ready = Parent &
  Standing &
  Pick<Node, 'created_at' | 'grooming' | 'priority' | 'size' | 'updated_at'> & {
    description: string | null;
  };
type Held = Parent & Standing & { at: string; reason: string | null };
type Container = Parent &
  Updated & {
    childCount: number;
    description: string | null;
    direction: string | null;
    distribution: Distribution;
    hasTasks: boolean;
    status: StatusWord;
    type: 'initiative' | 'phase';
  };
type Finished = Parent & {
  at: string;
  lifecycle: 'done' | 'abandoned';
  reason: string | null;
};
type Motion = Held & {
  awaitingOn: readonly Titled[];
  blockOwner: Node['block_owner'];
  status: StatusWord;
};

export type PackedPageRows = {
  containers: readonly Container[];
  decisions: PackedPageList<PackedPageDecision>;
  deliveries: PackedPageList<PackedPageDelivery & { members: Distribution }>;
  finished: readonly Finished[];
  motion: readonly Motion[];
  parked: readonly (Held & { lifecycle: Node['lifecycle'] })[];
  parkedSeeds: PackedPageList<PackedPageSeed>;
  project: Updated & { description: string | null; direction: string | null; status: StatusWord };
  ready: readonly Ready[];
  seeds: PackedPageList<PackedPageSeed>;
  sessions: PackedPageList<PackedPageSession>;
  stale: readonly (Updated & Standing & { status: StatusWord })[];
  parentTitles?: ReadonlyMap<string, string>;
};

type RenderOptions = { asOf: Date; budget: number; timeZone: string };

const flat = (value: string | null): string => (value ?? '').replace(/\s+/gu, ' ').trim();

const combiningMark = /^\p{M}$/u;

/**
 * The first `limit` code points, matching the stores' substr limits, marked
 * with `…` when the text ran longer. The stores keep one code point past the
 * limit, so a text they cut is marked too. A cut that would separate a letter
 * from its combining marks drops the letter as well.
 */
function clip(text: string, limit: number): string {
  if (text.length <= limit) {
    return text;
  }
  // Code points, not graphemes: the stores' substr counts code points.
  const points: string[] = [];
  for (const point of text) {
    points.push(point);
  }
  if (points.length <= limit) {
    return text;
  }
  let end = limit;
  if (combiningMark.test(points[end] ?? '')) {
    while (end > 0 && combiningMark.test(points[end - 1] ?? '')) {
      end -= 1;
    }
    end = Math.max(end - 1, 0);
  }
  return `${points.slice(0, end).join('').trimEnd()}…`;
}

function excerpt(value: string | null, limit: number): string {
  return flat(clip(value ?? '', limit));
}

/** Board prose that spans paragraphs, as a block quote, so no line of it reads as page structure. */
function quoted(value: string, limit: number, indent: string): string {
  return clip(value.trim(), limit)
    .split(/\n\s*\n/u)
    .map((paragraph) => `${indent}> ${flat(paragraph)}`)
    .join(`\n${indent}>\n`);
}

/** A task's standing against the rules as a clause of its line, or nothing. */
const standingClause = ({ standing }: Standing): string =>
  standing === null ? '' : `; ${standing}`;

/** A status tally, largest count first. */
function distributionText(distribution: Distribution): string {
  return Object.entries(distribution)
    .toSorted(([, a], [, b]) => b - a)
    .map(([word, count]) => `${count} ${word}`)
    .join(', ');
}

function field(label: string, text: string): string {
  return text === '' ? '' : `\n  - ${label}: ${text}`;
}

function dates(asOf: Date, timeZone: string) {
  const today = formatDay(asOf.getTime(), timeZone);
  const memo = new Map<string, string>();
  function day(at: string): string {
    const found = memo.get(at);
    if (found !== undefined) {
      return found;
    }
    const result = formatDay(at, timeZone);
    memo.set(at, result);
    return result;
  }
  const since = new Date(Date.parse(today) - (SHIPPED_WINDOW_DAYS - 1) * 86_400_000)
    .toISOString()
    .slice(0, 10);

  function aged(at: string): string {
    const date = day(at);
    const days = (Date.parse(today) - Date.parse(date)) / 86_400_000;
    if (!Number.isFinite(days) || days < 0) {
      return date;
    }
    return `${date}, ${days === 0 ? 'today' : `${days} day${days === 1 ? '' : 's'} ago`}`;
  }
  return { aged, day, since, today };
}

type TextLimits = {
  container: number;
  ready: number;
  reason: number;
  seed: number;
  session: number;
};
const fullText: TextLimits = {
  container: excerpts.containerDirection,
  ready: excerpts.description,
  reason: excerpts.finishedReason,
  seed: excerpts.seed,
  session: excerpts.sessionBody,
};

type List = {
  empty: string;
  label: string;
  lines: string[];
  total: number;
};
function list<T>(
  value: PackedPageList<T> | readonly T[],
  label: string,
  empty: string,
  render: (item: T, index: number) => string,
): List {
  const { rows, total } = 'rows' in value ? value : { rows: value, total: value.length };
  return { empty, label, lines: rows.map(render), total };
}

function listText(part: List, take = part.lines.length): string {
  const lines = part.lines.slice(0, take);
  const omitted = part.total - lines.length;
  if (omitted > 0) {
    lines.push(`_… ${omitted} more ${part.label}._`);
  }
  return lines.length === 0 ? part.empty : lines.join('\n');
}

/** Renders one board. The budget can shorten prose and retain prefixes of lists. */
export function renderPackedPage(rows: PackedPageRows, options: RenderOptions): PackedPage {
  const { aged, day, since, today } = dates(options.asOf, options.timeZone);
  const { project } = rows;
  const boardTitle = excerpt(project.title, excerpts.label);
  const header = [
    `# Packed page: ${project.id} — ${boardTitle}`,
    `Today is ${today} (${options.timeZone}). The recent window is the ${SHIPPED_WINDOW_DAYS} days from ${since} through today.`,
  ];
  const projectText = [
    `- Key: ${project.id}`,
    `- Title: ${boardTitle}`,
    `- Status: ${project.status}; last activity ${aged(project.updated_at)}`,
    project.direction === null
      ? `- Direction: none set.${field('Description', excerpt(project.description, excerpts.description))}`
      : `- Direction:\n\n${quoted(project.direction, excerpts.projectDirection, '  ')}`,
  ].join('\n');

  function parent(id: string | null): string {
    if (id === null) {
      return 'no parent';
    }
    const title = rows.parentTitles?.get(id);
    return title === undefined ? id : `${id} (${excerpt(title, 45)})`;
  }

  function lists(limits: TextLimits) {
    const reason = (text: string | null) => excerpt(text, Math.min(limits.reason, excerpts.reason));
    return {
      containers: list(
        rows.containers,
        'initiatives or phases',
        'No open initiatives or phases.',
        (row) => {
          const distribution = distributionText(row.distribution);
          const rollup = row.hasTasks
            ? `${row.childCount} ${row.childCount === 1 ? 'child' : 'children'} (${distribution || 'no rollup'})`
            : 'no tasks yet';
          const under = row.parent_id === null ? '' : `; under ${parent(row.parent_id)}`;
          const prose =
            row.direction === null
              ? field(
                  'Description',
                  excerpt(row.description, Math.min(limits.container, excerpts.description)),
                ) || '\n  - No direction or description.'
              : `\n  - Direction:\n\n${quoted(row.direction, limits.container, '    ')}`;
          return `- ${row.id} [${row.type}, ${row.status}] ${excerpt(row.title, excerpts.label)}: ${rollup}${under}; updated ${day(row.updated_at)}${prose}`;
        },
      ),
      decisions: list(rows.decisions, 'provisional decisions', 'None.', (row) => {
        const choices = row.options.map((item) => excerpt(item, excerpts.decisionOption));
        const alternatives = [...choices, ...(row.moreOptions ? ['…'] : [])].join(' | ');
        const recommended =
          row.recommendedExcerpt === null
            ? String(row.recommended)
            : `${row.recommended} (${excerpt(row.recommendedExcerpt, excerpts.decisionOption)})`;
        return `- ${row.id} [${row.class}] ${excerpt(row.question, excerpts.decisionQuestion)}: created ${day(row.created_at)}; delivery ${row.delivery ?? 'none'}; options: ${alternatives || 'none'}; recommended option ${recommended}${field('Why', reason(row.why))}`;
      }),
      deliveries: list(rows.deliveries, 'live deliveries', 'None.', (row) => {
        const count = Object.values(row.members).reduce((sum, value) => sum + value, 0);
        const tasks = `${count} task${count === 1 ? '' : 's'}${count === 0 ? '' : `: ${distributionText(row.members)}`}`;
        return `- ${row.id} ${excerpt(row.title, excerpts.label)}: ${row.lifecycle}; ${tasks}; hold ${row.hold}; phase ${row.phase}; branch ${excerpt(row.branch, excerpts.label) || 'none'}; updated ${day(row.updated_at)}`;
      }),
      finished: list(
        rows.finished,
        'finished tasks',
        'Nothing done or abandoned in the recent window.',
        (row) => {
          const why =
            row.lifecycle === 'abandoned'
              ? `; reason: ${excerpt(row.reason, limits.reason) || 'no reason recorded'}`
              : '';
          return `- ${row.id} ${excerpt(row.title, excerpts.label)}: ${row.lifecycle} ${aged(row.at)}; parent ${parent(row.parent_id)}${why}`;
        },
      ),
      motion: list(
        rows.motion,
        'tasks in motion',
        'Nothing in progress, under review, staged, queued, awaiting, or blocked.',
        (row) => {
          const bits = [
            row.status === 'awaiting'
              ? `awaiting; last changed ${aged(row.at)}`
              : `${row.status} since ${aged(row.at)}`,
          ];
          if (row.standing !== null) {
            bits.push(row.standing);
          }
          if (row.parent_id !== null) {
            bits.push(`parent ${row.parent_id}`);
          }
          if (row.awaitingOn.length > 0) {
            bits.push(
              `waits on ${row.awaitingOn.map((ref) => `${ref.id} (${excerpt(ref.title, 50)})`).join(', ')}`,
            );
          }
          if (row.blockOwner !== null) {
            bits.push(`blocked on ${row.blockOwner}`);
          }
          const why = reason(row.reason);
          if (why !== '') {
            bits.push(`hold reason: ${why}`);
          }
          return `- ${row.id} ${excerpt(row.title, excerpts.label)}: ${bits.join('; ')}`;
        },
      ),
      parked: list(rows.parked, 'parked tasks', 'No parked tasks.', (row) => {
        const was =
          row.lifecycle === null || row.lifecycle === 'todo' ? '' : `; was ${row.lifecycle}`;
        return `- ${row.id} ${excerpt(row.title, excerpts.label)}: parent ${parent(row.parent_id)}; parked since ${aged(row.at)}${was}${standingClause(row)}; reason: ${reason(row.reason) || 'no reason recorded'}`;
      }),
      parkedSeeds: list(rows.parkedSeeds, 'parked seeds', 'None.', (row) => {
        const who = row.requester === null ? '' : `; requested by ${row.requester}`;
        const why = reason(row.text);
        return `- ${row.id} ${excerpt(row.title, excerpts.label)}: parked${who}; created ${day(row.created_at)}${why === '' ? '' : `; reason: ${why}`}`;
      }),
      ready: list(rows.ready, 'ready tasks', 'The ready queue is empty.', (row, index) => {
        const description = limits.ready === 0 ? '' : excerpt(row.description, limits.ready);
        return `- #${index + 1} ${row.id} ${excerpt(row.title, excerpts.label)}: ${row.priority ?? 'no priority'}, ${row.size ?? 'no size'}, ${row.grooming ?? 'grooming unknown'}${standingClause(row)}; parent ${parent(row.parent_id)}; created ${day(row.created_at)}; updated ${aged(row.updated_at)}${field('Description', description)}`;
      }),
      seeds: list(rows.seeds, 'untriaged seeds', 'No untriaged seeds.', (row) => {
        const who = row.requester === null ? '' : `; requested by ${row.requester}`;
        const body = limits.seed === 0 ? '' : excerpt(row.text, limits.seed);
        return `- ${row.id} [${row.kind}]${who} created ${aged(row.created_at)}: ${excerpt(row.title, excerpts.label)}${field('Text', body)}`;
      }),
      sessions: list(rows.sessions, 'session summaries', 'No session summaries.', (row) => {
        const summary = excerpt(row.summary, excerpts.sessionSummary);
        const body = limits.session === 0 ? '' : excerpt(row.body, limits.session);
        const text = summary === '' ? field('Body', body) : field('Summary', summary);
        return `- ${row.id} (${aged(row.created_at)}) ${excerpt(row.title, excerpts.label)}${text}`;
      }),
      stale: list(
        rows.stale,
        'stale tasks',
        'No stale tasks.',
        (row) =>
          `- ${row.id} ${excerpt(row.title, excerpts.label)}: ${row.status}; last updated ${aged(row.updated_at)}${standingClause(row)}`,
      ),
    };
  }

  type Lists = ReturnType<typeof lists>;
  type ListKey = keyof Lists;
  const firstToClip = ['finished', 'parked', 'stale', 'seeds', 'parkedSeeds'] satisfies ListKey[];
  const lastToClip = [
    'containers',
    'decisions',
    'deliveries',
    'motion',
    'ready',
    'sessions',
  ] satisfies ListKey[];
  const capped = new Map<ListKey, number>();

  const shortened = new Set<string>();
  function assemble(groups: Lists): PackedPage {
    const content = (key: ListKey) => listText(groups[key], capped.get(key));
    const clipped = [...firstToClip, ...lastToClip]
      .filter((key) => (capped.get(key) ?? groups[key].lines.length) < groups[key].lines.length)
      .map((key) => `${groups[key].label} list`);
    const changes = [...shortened, ...clipped];
    const note =
      changes.length === 0 ? [] : [`_Shortened to fit the page: ${changes.join(', ')}._`];
    const sections = [
      ...header,
      ...note,
      '## Project',
      projectText,
      '## Initiatives and phases',
      content('containers'),
      '## Recent sessions',
      content('sessions'),
      '## Finished recently',
      content('finished'),
      '## In motion',
      content('motion'),
      '## Ready to start',
      content('ready'),
      '## Parked',
      content('parked'),
      '## Going cold',
      content('stale'),
      '## Seeds waiting for triage',
      ...(groups.seeds.total + groups.parkedSeeds.total === 0
        ? ['No untriaged or parked seeds.']
        : [content('seeds'), 'Parked seeds:', content('parkedSeeds')]),
      '## Decisions and deliveries',
      ...(groups.decisions.total + groups.deliveries.total === 0
        ? ['No provisional decisions or live deliveries.']
        : [
            'Provisional decisions:',
            content('decisions'),
            'Live deliveries:',
            content('deliveries'),
          ]),
    ];
    const markdown = `${sections.join('\n\n')}\n`;
    return {
      bytes: Buffer.byteLength(markdown),
      markdown,
      project: project.id,
      shortened: changes.length > 0,
    };
  }

  const limits = { ...fullText };
  let rendered = lists(limits);
  let page = assemble(rendered);
  if (page.bytes <= options.budget) {
    return page;
  }

  // Reduce excerpts before removing any rows. The direction on the project stays.
  const passes: readonly [keyof TextLimits, number, string, readonly ListKey[]][] = [
    ['session', 300, 'session bodies', ['sessions']],
    ['session', 0, 'session bodies', ['sessions']],
    ['ready', 120, 'ready descriptions', ['ready']],
    ['ready', 0, 'ready descriptions', ['ready']],
    ['seed', 120, 'seed excerpts', ['seeds']],
    ['seed', 0, 'seed excerpts', ['seeds']],
    [
      'reason',
      60,
      'reasons and decision explanations',
      ['decisions', 'finished', 'motion', 'parked', 'parkedSeeds'],
    ],
    ['container', 500, 'initiative and phase prose', ['containers']],
  ];
  for (const [key, value, label, affected] of passes) {
    limits[key] = value;
    const next = lists(limits);
    if (affected.some((name) => listText(rendered[name]) !== listText(next[name]))) {
      shortened.add(label);
      rendered = next;
      page = assemble(rendered);
      if (page.bytes <= options.budget) {
        return page;
      }
    }
  }

  // Lower a shared row cap, so the longest lists lose their tails first.
  for (const keys of [firstToClip, lastToClip]) {
    let low = -1;
    let high = Math.max(...keys.map((key) => rendered[key].lines.length));
    while (low + 1 < high) {
      const middle = Math.floor((low + high) / 2);
      for (const key of keys) {
        capped.set(key, middle);
      }
      const candidate = assemble(rendered);
      if (candidate.bytes <= options.budget) {
        low = middle;
        page = candidate;
      } else {
        high = middle;
      }
    }
    if (low >= 0) {
      return page;
    }
    for (const key of keys) {
      capped.set(key, 0);
    }
  }
  page = assemble(rendered);
  if (page.bytes <= options.budget) {
    return page;
  }
  throw validation(
    `the packed page needs at least ${page.bytes} bytes for its headings and project direction`,
  );
}
