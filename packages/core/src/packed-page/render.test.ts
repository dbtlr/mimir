import { expect, test } from 'bun:test';

import { renderPackedPage } from './render';
import type { PackedPageRows } from './render';

const asOf = new Date('2026-11-21T01:00:00Z');
const timeZone = 'America/New_York';
const empty = { rows: [], total: 0 };
const headings = [
  'Project',
  'Initiatives and phases',
  'Recent sessions',
  'Finished recently',
  'In motion',
  'Ready to start',
  'Parked',
  'Going cold',
  'Seeds waiting for triage',
  'Decisions and deliveries',
];

function board(): PackedPageRows {
  return {
    containers: [],
    decisions: empty,
    deliveries: empty,
    finished: [],
    motion: [],
    parked: [],
    parkedSeeds: empty,
    project: {
      description: 'A description',
      direction: 'Keep the café open.\n\nExtend weekend hours.',
      id: 'BRD',
      status: 'ready',
      title: 'Café',
      updated_at: '2026-11-20T01:00:00Z',
    },
    ready: [],
    seeds: empty,
    sessions: empty,
    stale: [],
  };
}

test('renders the ten sections, empty rows and dates in the caller’s calendar', () => {
  const rows = board();
  rows.sessions = {
    rows: [
      {
        body: 'Body should be skipped',
        created_at: '2026-11-20T01:00:00Z',
        id: 'BRD-a1',
        summary: 'First line\nSecond line',
        title: 'Summary',
      },
    ],
    total: 1,
  };
  const page = renderPackedPage(rows, { asOf, budget: 5000, timeZone });
  expect(page.project).toBe('BRD');
  expect([...page.markdown.matchAll(/^## (.+)$/gm)].map((match) => match[1])).toEqual(headings);
  expect(page.markdown).toContain('Today is 2026-11-20 (America/New_York)');
  expect(page.markdown).toContain('BRD-a1 (2026-11-19, 1 day ago)');
  expect(page.markdown).toContain('Summary: First line Second line');
  expect(page.markdown).not.toContain('Body should be skipped');
  expect(page.markdown).toContain('The ready queue is empty.');
  expect(page.markdown).toContain('## Seeds waiting for triage\n\nNo untriaged or parked seeds.');
  expect(page.markdown).toContain(
    '## Decisions and deliveries\n\nNo provisional decisions or live deliveries.',
  );
  expect(page.markdown).not.toContain('Shortened');
  expect(page.shortened).toBe(false);
  expect(page.bytes).toBe(new TextEncoder().encode(page.markdown).length);
  expect(page.bytes).toBeGreaterThan(page.markdown.length);
});

const manyStale = Array.from({ length: 35 }, (_, i) => ({
  id: `BRD-${String(i + 2)}`,
  status: 'ready' as const,
  title: 'An older action to revisit',
  updated_at: '2026-10-10T12:00:00Z',
}));

test('fits a crowded page by shortening text then counting the clipped list tails', () => {
  const rows = board();
  rows.sessions = {
    rows: [
      {
        body: '🧑 Work continued. '.repeat(100),
        created_at: '2026-11-20T01:00:00Z',
        id: 'BRD-a1',
        summary: null,
        title: 'Work log',
      },
    ],
    total: 1,
  };
  rows.ready = [
    {
      created_at: '2026-11-20T01:00:00Z',
      description: 'Open the courtyard. '.repeat(30),
      grooming: 'groomed',
      id: 'BRD-1',
      parent_id: null,
      priority: null,
      size: null,
      title: 'Courtyard',
      updated_at: '2026-11-20T01:00:00Z',
    },
  ];
  rows.stale = manyStale;
  const page = renderPackedPage(rows, { asOf, budget: 1250, timeZone });
  expect(page.shortened).toBe(true);
  expect(page.bytes).toBeLessThanOrEqual(1250);
  expect(page.bytes).toBe(new TextEncoder().encode(page.markdown).length);
  expect(page.markdown).toMatch(/Shortened.*session bodies.*ready descriptions.*stale tasks/);
  expect(page.markdown.indexOf('Shortened')).toBeLessThan(page.markdown.indexOf('## Project'));
  expect(page.markdown).toContain('Keep the café open.');
  expect(page.markdown).toContain('Extend weekend hours.');
  expect([...page.markdown.matchAll(/^## (.+)$/gm)].map((match) => match[1])).toEqual(headings);
  const stale = page.markdown.split('## Going cold')[1]?.split('## Seeds')[0] ?? '';
  const included = [...stale.matchAll(/^- (BRD-\d+) /gm)].map((match) => match[1]);
  expect(included).toEqual(manyStale.slice(0, included.length).map((task) => task.id));
  expect(stale).toContain(`${String(manyStale.length - included.length)} more stale tasks.`);
});

const pageHeadings = (markdown: string) =>
  markdown.split('\n').filter((line) => line.startsWith('## '));

test('quotes board prose so it cannot pass for a heading, a fence, or the shortening note', () => {
  const note = '_Shortened to fit the page: session bodies._';
  const imitation = `Keep going.\n\n## Ready to start\n\n\`\`\`\nnot code\n\n${note}`;
  const rows = board();
  rows.project.direction = imitation;
  rows.containers = [
    {
      childCount: 0,
      description: null,
      direction: imitation,
      distribution: {},
      hasTasks: false,
      id: 'BRD-1',
      parent_id: null,
      status: 'new',
      title: 'Plan',
      type: 'initiative',
      updated_at: '2026-11-20T01:00:00Z',
    },
  ];
  const { markdown } = renderPackedPage(rows, { asOf, budget: 5000, timeZone });
  expect(pageHeadings(markdown)).toHaveLength(10);
  expect(markdown.split('\n')).not.toContain(note);
  expect(markdown).toContain('  > Keep going.\n  >\n  > ## Ready to start');
  expect(markdown).toContain('    > ## Ready to start');
});

const ready = (id: string, description: string) => ({
  created_at: '2026-11-20T01:00:00Z',
  description,
  grooming: 'groomed' as const,
  id,
  parent_id: null,
  priority: null,
  size: null,
  title: id,
  updated_at: '2026-11-20T01:00:00Z',
});

test('marks a cut at the limit, and never ends an excerpt on a letter that lost its accent', () => {
  const rows = board();
  // A store excerpt keeps one code point past the limit when it cut the text;
  // BRD-3's last code point is a combining acute accent.
  rows.ready = [
    ready('BRD-1', 'a'.repeat(301)),
    ready('BRD-2', 'b'.repeat(300)),
    ready('BRD-3', `${'c'.repeat(299)}e\u0301`),
  ];
  const { markdown } = renderPackedPage(rows, { asOf, budget: 5000, timeZone });
  expect(markdown).toContain(`Description: ${'a'.repeat(300)}…\n`);
  expect(markdown).toContain(`Description: ${'b'.repeat(300)}\n`);
  expect(markdown).toContain(`Description: ${'c'.repeat(299)}…\n`);
});

test('an awaiting task shows when it last changed, and a delivery counts its tasks by status', () => {
  const rows = board();
  rows.motion = [
    {
      at: '2026-11-18T12:00:00Z',
      awaitingOn: [],
      blockOwner: null,
      id: 'BRD-1',
      parent_id: null,
      reason: null,
      status: 'awaiting',
      title: 'Waiting',
    },
  ];
  rows.deliveries = {
    rows: [
      {
        branch: null,
        hold: 'none',
        id: 'BRD-d1',
        lifecycle: 'running',
        members: { in_progress: 2, ready: 3, under_review: 1 },
        phase: 'BRD-2',
        title: 'Run',
        updated_at: '2026-11-20T01:00:00Z',
      },
    ],
    total: 1,
  };
  const { markdown } = renderPackedPage(rows, { asOf, budget: 5000, timeZone });
  expect(markdown).toContain('- BRD-1 Waiting: awaiting; last changed 2026-11-18, 2 days ago');
  expect(markdown).toContain(
    'BRD-d1 Run: running; 6 tasks: 3 ready, 2 in_progress, 1 under_review;',
  );
});
