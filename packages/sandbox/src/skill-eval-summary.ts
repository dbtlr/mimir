/** The summary of a run of the MCP tools: passes and context, one row per client and loading mode. */
import type { Harness } from './skill-eval-sandbox';
import type { Loading, Observed, Usage } from './skill-eval-usage';

export type { Loading } from './skill-eval-usage';

export const LOADINGS: readonly Loading[] = ['upfront', 'ondemand'];

export type ToolRun = {
  scenario: string;
  harness: Harness;
  model: string;
  loading?: Loading;
  passed: boolean;
  error?: string;
  durationMs: number;
  observed?: Observed;
};

/** Rows as aligned columns. */
export function table(rows: readonly (readonly string[])[]): string {
  const widths =
    rows[0]?.map((_, i) => Math.max(...rows.map((row) => (row[i] ?? '').length))) ?? [];
  return rows
    .map((row) =>
      row
        .map((c, i) => c.padEnd(widths[i] ?? 0))
        .join('  ')
        .trimEnd(),
    )
    .join('\n');
}

const sum = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0);

/** The middle value, or the mean of the middle two; `-` when there is none. */
function median(values: readonly number[]): string {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.slice(Math.ceil(sorted.length / 2) - 1, Math.floor(sorted.length / 2) + 1);
  return sorted.length === 0 ? '-' : String(Math.round(sum(middle) / middle.length));
}

const passes = (runs: readonly ToolRun[]): string =>
  runs.length === 0 ? '-' : `${runs.filter((run) => run.passed).length}/${runs.length}`;

/** The two loading modes of one client are neighbors, so that they read against each other. */
export function summarizeTools(results: readonly ToolRun[]): string {
  const clients = [...new Set(results.map((run) => `${run.harness}:${run.model}`))].toSorted();
  const scenarios = [...new Set(results.map((run) => run.scenario))];
  const cells = clients
    .flatMap((client) =>
      LOADINGS.map((loading) => ({
        head: [client, loading],
        runs: results.filter(
          (run) => `${run.harness}:${run.model}` === client && run.loading === loading,
        ),
      })),
    )
    .filter(({ runs }) => runs.length > 0);
  const head = ['client', 'loading'];

  const success = [
    [...head, ...scenarios, 'passed'],
    ...cells.map(({ head: cell, runs }) => [
      ...cell,
      ...scenarios.map((name) => passes(runs.filter((run) => run.scenario === name))),
      passes(runs),
    ]),
  ];
  const measures = (runs: readonly ToolRun[]): string[] => {
    const usages = runs.flatMap(({ observed }) => observed?.usage ?? []);
    const each = (key: keyof Usage) => usages.map((usage) => usage[key]);
    const total = (key: keyof Usage) => (usages.length === 0 ? '-' : String(sum(each(key))));
    return [
      median(each('inputTokens')),
      total('inputTokens'),
      median(each('outputTokens')),
      total('outputTokens'),
      median(each('firstTurnInputTokens')),
      median(each('turns')),
      median(runs.flatMap(({ observed }) => observed?.toolCalls ?? [])),
      String(sum(runs.map(({ observed }) => observed?.boardRefusals ?? 0))),
      median(runs.map((run) => run.durationMs / 1000)),
    ];
  };
  const context = [
    [
      ...head,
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
    ...cells.map(({ head: cell, runs }) => [cell, measures(runs)].flat()),
  ];
  const notes = [
    'Tokens per run; input counts cached input. First turn, turns, tool calls, and seconds are medians; refused is a total.',
  ];
  const unmeasured = results.filter((run) => run.observed?.usage === undefined).length;
  if (unmeasured > 0) {
    notes.push(
      `${unmeasured} of ${results.length} runs reported no usage, so the totals miss them.`,
    );
  }
  const invalid = results.filter((run) => run.error !== undefined);
  if (invalid.length > 0) {
    notes.push(
      `${invalid.length} runs did not finish, or did not load the tools as asked, and count as not passed; see "error" in the report.`,
    );
  }
  return [table(success), table(context), notes.join('\n')].join('\n\n');
}
