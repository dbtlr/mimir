import { describe, expect, test } from 'bun:test';

import { describeVerdict, judge, passes, readJunit, run, staleTimings } from './test-budget';
import type { Budget, Exemption, Timings } from './test-budget';

const budget: Budget = { fileLimitMs: 8000, fileWarnMs: 5000, testLimitMs: 2000, testWarnMs: 1000 };

/** A Bun report with one file per budget band: over the file limit, over the file warning, and quick. */
const report = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="bun test" tests="4" time="16">
  <testsuite name="packages/core/src/huge.test.ts" file="packages/core/src/huge.test.ts" tests="2" time="9">
    <testsuite name="Postgres &quot;stores&quot;" file="packages/core/src/huge.test.ts" tests="2" time="0.6">
      <testcase name="round-trips &lt;every&gt; collection" classname="Postgres" time="0.5" file="packages/core/src/huge.test.ts" line="9" />
      <testcase name="a skipped case" classname="Postgres" time="0" file="packages/core/src/huge.test.ts" line="20">
        <skipped />
      </testcase>
    </testsuite>
  </testsuite>
  <testsuite name="packages/core/src/big.test.ts" file="packages/core/src/big.test.ts" tests="1" time="6">
    <testcase name="seeds a board" classname="" time="2.5" file="packages/core/src/big.test.ts" line="3" />
  </testsuite>
  <testsuite name="packages/wire/src/quick.test.ts" file="packages/wire/src/quick.test.ts" tests="1" time="1">
    <testcase name="it&apos;s quick" classname="" time="1.2" file="packages/wire/src/quick.test.ts" line="3" />
  </testsuite>
</testsuites>
`;

const timings: Timings = readJunit(report);

describe('readJunit', () => {
  test('names a test by its describe path, decodes XML, and leaves out skipped tests', () => {
    expect(timings.tests.map((t) => [t.file, t.name, t.ms])).toEqual([
      ['packages/core/src/huge.test.ts', 'Postgres "stores" > round-trips <every> collection', 500],
      ['packages/core/src/big.test.ts', 'seeds a board', 2500],
      ['packages/wire/src/quick.test.ts', "it's quick", 1200],
    ]);
  });

  test('times each file by its top-level suite', () => {
    expect(timings.files).toEqual([
      { file: 'packages/core/src/huge.test.ts', ms: 9000 },
      { file: 'packages/core/src/big.test.ts', ms: 6000 },
      { file: 'packages/wire/src/quick.test.ts', ms: 1000 },
    ]);
  });
});

describe('judge', () => {
  test('a file over the file limit fails the budget; one over the file warning only warns', () => {
    const exemptTest: Exemption = {
      file: 'packages/core/src/big.test.ts',
      name: 'seeds a board',
      task: 'MMR-1',
    };
    const verdict = judge(timings, budget, [exemptTest]);
    expect(verdict.overFiles.map((f) => f.file)).toEqual(['packages/core/src/huge.test.ts']);
    expect(verdict.slowFiles.map((f) => f.file)).toEqual(['packages/core/src/big.test.ts']);
    expect(passes(verdict)).toBe(false);
  });

  test('a file exactly at the file limit is within it', () => {
    const atLimit = { files: [{ file: 'f.test.ts', ms: budget.fileLimitMs }], tests: [] };
    const verdict = judge(atLimit, budget, []);
    expect(verdict.overFiles).toEqual([]);
    expect(verdict.slowFiles.map((f) => f.file)).toEqual(['f.test.ts']);
  });

  test('a file exemption lets its file run over the limit and covers no test in it', () => {
    const exemptions: Exemption[] = [
      { file: 'packages/core/src/huge.test.ts', task: 'MMR-2' },
      { file: 'packages/core/src/big.test.ts', task: 'MMR-3' },
    ];
    const verdict = judge(timings, budget, exemptions);
    expect(verdict.overFiles).toEqual([]);
    expect(verdict.exemptFiles.map((e) => e.exemption.task)).toEqual(['MMR-2']);
    // big.test.ts is under the file limit, so its exemption went unused, and
    // its slow test is still over the test limit.
    expect(verdict.unusedExemptions.map((e) => e.task)).toEqual(['MMR-3']);
    expect(verdict.over.map((t) => t.name)).toEqual(['seeds a board']);
  });

  test('a file exemption whose file did not run fails, like a test exemption', () => {
    const gone: Exemption = { file: 'packages/core/src/renamed.test.ts', task: 'MMR-4' };
    const exemptions: Exemption[] = [
      gone,
      { file: 'packages/core/src/huge.test.ts', task: 'MMR-2' },
      { file: 'packages/core/src/big.test.ts', name: 'seeds a board', task: 'MMR-1' },
    ];
    const verdict = judge(timings, budget, exemptions);
    expect(verdict.missingExemptions).toEqual([gone]);
    expect(passes(verdict)).toBe(false);
  });
});

describe('staleTimings', () => {
  const files = timings.files;

  test('reports a file over the threshold that the timings file does not list', () => {
    const recorded = { 'packages/core/src/huge.test.ts': 9000 };
    expect(staleTimings(files, recorded, 2000).missing.map((f) => f.file)).toEqual([
      'packages/core/src/big.test.ts',
    ]);
  });

  test('reports a file over the threshold recorded at under half its time', () => {
    const recorded = {
      'packages/core/src/big.test.ts': 3000,
      'packages/core/src/huge.test.ts': 4400,
    };
    expect(staleTimings(files, recorded, 2000)).toEqual({
      missing: [],
      stale: [{ file: 'packages/core/src/huge.test.ts', ms: 9000, recordedMs: 4400 }],
    });
  });

  test('ignores a file at or under the threshold, listed or not', () => {
    expect(staleTimings([{ file: 'f.test.ts', ms: 2000 }], {}, 2000)).toEqual({
      missing: [],
      stale: [],
    });
  });
});

/** A terminal over in-memory files that records what it prints; a missing file throws, as `readFileSync` does. */
function io(files: Record<string, string>) {
  const out: string[] = [];
  return {
    error: (line: string) => out.push(line),
    log: (line: string) => out.push(line),
    out,
    readFile: (path: string) => {
      const text = files[path];
      if (text === undefined) {
        throw new Error(`ENOENT: ${path}`);
      }
      return text;
    },
  };
}

describe('run', () => {
  const exemptions = {
    bun: [
      { file: 'packages/core/src/huge.test.ts', task: 'MMR-2' },
      { file: 'packages/core/src/big.test.ts', name: 'seeds a board', task: 'MMR-1' },
    ],
    ui: [],
  };
  const recorded = JSON.stringify({ files: { 'packages/core/src/huge.test.ts': 9000 } });

  test('exits 1 on a file over the limit, and 0 once it is exempt', () => {
    const files = io({ 'r.xml': report, 't.json': recorded });
    expect(run(['bun', 'r.xml', 't.json'], files, budget, { bun: [], ui: [] })).toBe(1);
    expect(run(['bun', 'r.xml', 't.json'], files, budget, exemptions)).toBe(0);
  });

  test('warns about missing timings in the bun lane without failing it', () => {
    const terminal = io({ 'r.xml': report, 't.json': recorded });
    expect(run(['bun', 'r.xml', 't.json'], terminal, budget, exemptions)).toBe(0);
    expect(terminal.out.join('\n')).toContain(
      'missing from t.json, over 2.00 s: 6.00 s  packages/core/src/big.test.ts',
    );
  });

  test('warns and carries on when the timings file cannot be read', () => {
    const terminal = io({ 'r.xml': report });
    expect(run(['bun', 'r.xml', 'absent.json'], terminal, budget, exemptions)).toBe(0);
    expect(terminal.out.join('\n')).toContain('could not read absent.json');
  });

  test('reads no timings file for the ui lane', () => {
    const terminal = io({ 'r.xml': report });
    const ui = { bun: [], ui: exemptions.bun };
    expect(run(['ui', 'r.xml'], terminal, budget, ui)).toBe(0);
    expect(terminal.out.join('\n')).not.toContain('could not read');
  });

  test('names the file limit when a file fails it', () => {
    const verdict = judge(timings, budget, []);
    expect(describeVerdict(verdict, budget)).toContain(
      'file over 8.00 s: 9.00 s  packages/core/src/huge.test.ts',
    );
  });
});
