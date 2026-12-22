import { expect, test } from 'bun:test';

import { invalidCell } from './skill-eval';
import { summarizeCells } from './skill-eval-summary';
import type { CellRun, ToolSet } from './skill-eval-summary';
import type { Observed } from './skill-eval-usage';

const observed = (inputTokens: number): Observed => ({
  boardCalls: 1,
  boardRefusals: 1,
  loading: 'ondemand',
  toolCalls: 4,
  usage: { firstTurnInputTokens: 100, inputTokens, outputTokens: 10, turns: 3 },
});

const run = (tools: ToolSet, scenario: string, fields: Partial<CellRun>): CellRun => ({
  cell: { loading: 'ondemand', tools },
  durationMs: 2000,
  harness: 'claude',
  model: 'm',
  passed: true,
  scenario,
  ...fields,
});

test('the summary sets the two tool sets of a client and mode against each other', () => {
  const summary = summarizeCells([
    run('host', 'file-phase', { observed: observed(1000) }),
    run('cli', 'file-phase', { observed: observed(4000) }),
    run('cli', 'file-phase', { observed: observed(2000), passed: false }),
    run('cli', 'finish', { observed: observed(9000) }),
    run('host', 'finish', { error: 'setup failed: no board', passed: false }),
  ]);
  expect(summary.split('\n').map((line) => line.split(/ {2,}/))).toEqual([
    ['client', 'loading', 'tools', 'file-phase', 'finish', 'passed'],
    ['claude:m', 'ondemand', 'cli', '1/2', '1/1', '2/3'],
    ['claude:m', 'ondemand', 'host', '1/1', '0/1', '1/2'],
    [''],
    [
      'client',
      'loading',
      'tools',
      'input median',
      'input total',
      'output median',
      'output total',
      'first turn',
      'turns',
      'tool calls',
      'refused',
      'seconds',
    ],
    ['claude:m', 'ondemand', 'cli', '4000', '15000', '10', '30', '100', '3', '4', '3', '2'],
    ['claude:m', 'ondemand', 'host', '1000', '1000', '10', '10', '100', '3', '4', '1', '2'],
    [''],
    [expect.stringContaining('input counts cached input')],
    ['1 of 5 runs reported no usage, so the totals miss them.'],
    [expect.stringContaining('1 runs did not finish')],
  ]);
});

test('a run whose client had no board tools, or loaded them the other way, tests nothing', () => {
  const cell = { loading: 'upfront', tools: 'host' } as const;
  expect(invalidCell(cell, { ...observed(1), loading: 'upfront' })).toBeUndefined();
  expect(invalidCell(cell, observed(1))).toBe('the client loaded its tools ondemand, not upfront');
  expect(invalidCell(cell, { ...observed(1), disconnected: 'no tools' })).toBe('no tools');
});
