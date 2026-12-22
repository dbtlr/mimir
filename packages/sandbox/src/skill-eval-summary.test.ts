import { expect, test } from 'bun:test';

import { untested } from './skill-eval';
import { summarizeTools } from './skill-eval-summary';
import type { Loading, ToolRun } from './skill-eval-summary';
import type { Observed } from './skill-eval-usage';

const observed = (inputTokens: number): Observed => ({
  boardCalls: 1,
  boardRefusals: 1,
  loading: 'ondemand',
  toolCalls: 4,
  usage: { firstTurnInputTokens: 100, inputTokens, outputTokens: 10, turns: 3 },
});

const run = (loading: Loading, scenario: string, fields: Partial<ToolRun>): ToolRun => ({
  durationMs: 2000,
  harness: 'claude',
  loading,
  model: 'm',
  passed: true,
  scenario,
  ...fields,
});

test('the summary sets the two loading modes of a client against each other', () => {
  const summary = summarizeTools([
    run('ondemand', 'file-phase', { observed: observed(1000) }),
    run('upfront', 'file-phase', { observed: observed(4000) }),
    run('upfront', 'file-phase', { observed: observed(2000), passed: false }),
    run('upfront', 'finish', { observed: observed(9000) }),
    run('ondemand', 'finish', { error: 'setup failed: no board', passed: false }),
  ]);
  expect(summary.split('\n').map((line) => line.split(/ {2,}/))).toEqual([
    ['client', 'loading', 'file-phase', 'finish', 'passed'],
    ['claude:m', 'upfront', '1/2', '1/1', '2/3'],
    ['claude:m', 'ondemand', '1/1', '0/1', '1/2'],
    [''],
    [
      'client',
      'loading',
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
    ['claude:m', 'upfront', '4000', '15000', '10', '30', '100', '3', '4', '3', '2'],
    ['claude:m', 'ondemand', '1000', '1000', '10', '10', '100', '3', '4', '1', '2'],
    [''],
    [expect.stringContaining('input counts cached input')],
    ['1 of 5 runs reported no usage, so the totals miss them.'],
    [expect.stringContaining('1 runs did not finish')],
  ]);
});

test('a run whose client had no board tools, or loaded them the other way, tests nothing', () => {
  expect(untested('upfront', { ...observed(1), loading: 'upfront' })).toBeUndefined();
  expect(untested('upfront', observed(1))).toBe(
    'the client loaded its tools ondemand, not upfront',
  );
  expect(untested('upfront', { ...observed(1), disconnected: 'no tools' })).toBe('no tools');
});
