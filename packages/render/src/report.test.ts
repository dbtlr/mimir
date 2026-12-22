import { expect, test } from 'bun:test';

import type { OverviewReport, SeedView, TriageReport } from '@mimir/contract';

import { leadDirection, renderOverview, renderTriageReport } from './index';

const presentation = { isTTY: false, plain: true, zone: 'UTC' };
const direction = { containers: [], count: 7, project: 'Ship it.\n\nThen rest.' };

/** An overview in which every section that points somewhere has something to point at. */
const overview: OverviewReport = {
  awaiting: { count: 0, tasks: [] },
  direction,
  hygiene: {
    blocked: 1,
    listings: { blocked: [], stale: [], untriaged: [] },
    parkedSeeds: 2,
    stale: 1,
    untriaged: 3,
  },
  inFlight: { count: 0, tasks: [] },
  next: { count: 0, tasks: [] },
  project: { distribution: {}, id: 'ENG', status: 'new' },
  provisionalDecisions: 4,
  scratchpads: { count: 0, scratchpads: [] },
  sessions: { entries: [], shown: 0 },
};

const triage: TriageReport = {
  board: 'ENG',
  dryRun: false,
  failures: [],
  parked: 2,
  readyToResolve: [] as SeedView[],
  untriaged: [],
  upstreamResolutions: [
    {
      alreadyRecorded: false,
      annotated: true,
      blocked: true,
      lifecycle: 'resolved',
      reason: null,
      task: 'ENG-4',
      upstream: 'ENG-s1',
    },
  ],
};

test('a reader without the mimir command is pointed at none, and loses no fact', () => {
  const reader = { ...presentation, commands: false };
  const report = { ...overview, direction: leadDirection(direction, 'ENG', false) };
  const text = renderOverview(report, reader);
  for (const fact of [
    '(opening only — the full direction is on ENG)',
    '7 more with direction',
    'provisional decisions (4)',
    '3 untriaged seeds',
    '1 blocked',
    '1 stale',
    '2 parked seeds',
  ]) {
    expect(text).toContain(fact);
  }
  const triaged = renderTriageReport(triage, reader);
  expect(triaged).toContain('2 parked seeds');
  expect(triaged).toContain('ENG-s1 -> ENG-4 resolved   annotated · blocked');
  expect(`${text}${triaged}`).not.toContain('mimir ');
});

test('a reader with the command still gets each pointer', () => {
  const report = { ...overview, direction: leadDirection(direction, 'ENG') };
  const text = renderOverview(report, presentation) + renderTriageReport(triage, presentation);
  expect(text.match(/mimir [a-z]+/g)).toEqual([
    'mimir get',
    'mimir get',
    'mimir decisions',
    'mimir triage',
    'mimir list',
    'mimir list',
    'mimir seeds',
    'mimir seeds',
    'mimir unblock',
  ]);
});
