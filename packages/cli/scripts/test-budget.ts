/**
 * Check a junit report from a default test lane against its time budget.
 * CI's gate writes one report from `bun run test` and one from the host
 * Vitest lane, `bun run test:ui`, and runs this on each. Both lanes share the
 * budget: Bun and Vitest both time a test out at 5 s.
 * A test or a file over its limit fails the check unless it is exempted below
 * against the task that will make it fast, and so does an exemption whose test
 * or file did not run. A test or a file over its warning threshold is reported
 * without failing. In the Bun lane, a file that ran over 2 s but is missing
 * from `test-timings.json`, or is recorded there at under half its time, is
 * reported too: Bun starts the slowest recorded files first. The timings file
 * defaults to the repository's own. docs/contributing/testing.md ("Tests that
 * run slow or time out") states the rule. Usage:
 *
 *   bun packages/cli/scripts/test-budget.ts <bun|ui> <junit.xml> [timings.json]
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export type Budget = {
  testLimitMs: number;
  testWarnMs: number;
  fileLimitMs: number;
  fileWarnMs: number;
};

/**
 * The budget for the Linux gate. The test limit leaves headroom under Bun's
 * and Vitest's 5 s default timeout. In the Bun lane, the one-off PGlite
 * snapshot boot runs in a `beforeAll` of each file that opens a Postgres store
 * (`bootPglite`), so it counts in that file's time and in no test's. Vitest
 * times a file by its tests and hooks, without its imports, setup files, or
 * jsdom window, so a file reads lower in that lane. The file warning matches
 * the size at which packages/host/AGENTS.md asks for a split.
 */
export const BUDGET: Budget = {
  fileLimitMs: 15_000,
  fileWarnMs: 10_000,
  testLimitMs: 3000,
  testWarnMs: 1000,
};

/** A Bun-lane file over this time should be in `test-timings.json`, so Bun can start it early. */
export const RECORDED_FILE_MS = 2000;

/** The Bun lane's recorded file times, from the repository root. */
const TIMINGS_PATH = fileURLToPath(new URL('../../../test-timings.json', import.meta.url));

/**
 * A test or a file allowed over its limit until its task lands. A test
 * exemption names the test by its describe path joined with ` > `; a file
 * exemption has no `name` and covers the file's own time, not its tests.
 * `file` is as the report writes it: from the repository root for the Bun
 * lane, and from `packages/host` for Vitest.
 */
export type Exemption = { file: string; name?: string; task: string };

/** The default lanes the gate checks: `bun run test` and the host Vitest lane, `bun run test:ui`. */
export type Lane = 'bun' | 'ui';

export const LANES: readonly Lane[] = ['bun', 'ui'];

/**
 * Each lane's exemptions. A check reads only its own lane's, because an
 * exemption whose test is missing from the report fails the check.
 */
export const EXEMPTIONS: Readonly<Record<Lane, readonly Exemption[]>> = { bun: [], ui: [] };

const isLane = (value: string | undefined): value is Lane => LANES.some((lane) => lane === value);

export type TestTiming = { file: string; name: string; ms: number };
export type FileTiming = { file: string; ms: number };
export type Timings = { files: FileTiming[]; tests: TestTiming[] };

const ENTITIES: Record<string, string> = { amp: '&', apos: "'", gt: '>', lt: '<', quot: '"' };

/** Decode the XML references in a report: the five named ones both tools write, and numeric ones such as `&#10;` that Bun writes. */
function unescape(text: string): string {
  return text.replaceAll(
    /&(?:(amp|apos|gt|lt|quot)|#(\d+)|#x([\da-f]+));/gi,
    (match: string, named?: string, dec?: string, hex?: string) => {
      if (named) {
        return ENTITIES[named] ?? match;
      }
      return String.fromCodePoint(dec ? Number(dec) : Number.parseInt(hex ?? '', 16));
    },
  );
}

function attributes(tag: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const [, key, value] of tag.matchAll(/([\w:-]+)="([^"]*)"/g)) {
    if (key !== undefined && value !== undefined) {
      found.set(key, unescape(value));
    }
  }
  return found;
}

/**
 * Read the per-test and per-file times from a Bun or Vitest junit report. A
 * file's time is its top-level suite's. Bun nests a suite per describe block,
 * and a test is named by the suites around it; Vitest writes one flat suite per
 * file and puts the describe path in the test's name. Skipped tests are left
 * out.
 */
export function readJunit(xml: string): Timings {
  const files: FileTiming[] = [];
  const tests: TestTiming[] = [];
  // Open suites from the file inward; index 0 is the file's own suite.
  const suites: string[] = [];
  const tags = xml.matchAll(
    /<(\/?)(testsuite|testcase)\b([^>]*?)\/?>([\s\S]*?(?=<\/?test(?:suite|case)\b|$))/g,
  );
  // A testcase's body runs to the next suite or case tag; Bun and Vitest write <skipped> there for skip and todo.
  for (const [, closing, kind, attrText = '', body = ''] of tags) {
    if (kind === 'testsuite') {
      if (closing) {
        suites.pop();
        continue;
      }
      const attrs = attributes(attrText);
      const name = attrs.get('name') ?? '';
      if (suites.length === 0) {
        files.push({ file: attrs.get('file') ?? name, ms: Number(attrs.get('time') ?? 0) * 1000 });
      }
      suites.push(name);
      continue;
    }
    if (closing) {
      continue;
    }
    if (/<skipped\b/.test(body)) {
      continue;
    }
    const attrs = attributes(attrText);
    const name = [...suites.slice(1), attrs.get('name') ?? ''].join(' > ');
    tests.push({
      file: attrs.get('file') ?? suites[0] ?? '',
      ms: Number(attrs.get('time') ?? 0) * 1000,
      name,
    });
  }
  if (files.length === 0) {
    throw new Error('the report has no <testsuite>: is it a junit report?');
  }
  return { files, tests };
}

export type Verdict = {
  /** Tests over the test limit with no exemption: these fail the check. */
  over: TestTiming[];
  /** Exempt tests over the test limit, with the exemption that covers each. */
  exempt: { test: TestTiming; exemption: Exemption }[];
  /** Tests over the test warning threshold and under the limit. */
  slow: TestTiming[];
  /** Files over the file limit with no exemption: these fail the check. */
  overFiles: FileTiming[];
  /** Exempt files over the file limit, with the exemption that covers each. */
  exemptFiles: { file: FileTiming; exemption: Exemption }[];
  /** Files over the file warning threshold and under the limit. */
  slowFiles: FileTiming[];
  /** Exemptions whose test or file ran under the limit: reported, since runner speed varies. */
  unusedExemptions: Exemption[];
  /** Exemptions whose test or file did not run, as after a rename: these fail the check. */
  missingExemptions: Exemption[];
};

const sameTest = (exemption: Exemption, test: TestTiming) =>
  exemption.name !== undefined && exemption.file === test.file && exemption.name === test.name;

const sameFile = (exemption: Exemption, file: FileTiming) =>
  exemption.name === undefined && exemption.file === file.file;

/** Sort timings slowest first. */
const slowestFirst = <T extends { ms: number }>(list: readonly T[]) =>
  list.toSorted((a, b) => b.ms - a.ms);

/**
 * Split timings into those over `limit` (exempt or not) and those over `warn`
 * only. `covers` says whether an exemption applies to a timing.
 */
function band<T extends { ms: number }>(
  timings: readonly T[],
  limit: number,
  warn: number,
  exemptions: readonly Exemption[],
  covers: (exemption: Exemption, timing: T) => boolean,
) {
  const over: T[] = [];
  const exempt: { timing: T; exemption: Exemption }[] = [];
  const slow: T[] = [];
  for (const timing of timings) {
    if (timing.ms > limit) {
      const exemption = exemptions.find((candidate) => covers(candidate, timing));
      if (exemption) {
        exempt.push({ exemption, timing });
      } else {
        over.push(timing);
      }
    } else if (timing.ms > warn) {
      slow.push(timing);
    }
  }
  return { exempt, over: slowestFirst(over), slow: slowestFirst(slow) };
}

export function judge(timings: Timings, budget: Budget, exemptions: readonly Exemption[]): Verdict {
  const tests = band(timings.tests, budget.testLimitMs, budget.testWarnMs, exemptions, sameTest);
  const files = band(timings.files, budget.fileLimitMs, budget.fileWarnMs, exemptions, sameFile);
  const used = new Set([...tests.exempt, ...files.exempt].map((entry) => entry.exemption));
  const unusedExemptions: Exemption[] = [];
  const missingExemptions: Exemption[] = [];
  for (const exemption of exemptions) {
    if (used.has(exemption)) {
      continue;
    }
    const ran =
      timings.tests.some((test) => sameTest(exemption, test)) ||
      timings.files.some((file) => sameFile(exemption, file));
    (ran ? unusedExemptions : missingExemptions).push(exemption);
  }
  return {
    exempt: tests.exempt.map(({ timing, exemption }) => ({ exemption, test: timing })),
    exemptFiles: files.exempt.map(({ timing, exemption }) => ({ exemption, file: timing })),
    missingExemptions,
    over: tests.over,
    overFiles: files.over,
    slow: tests.slow,
    slowFiles: files.slow,
    unusedExemptions,
  };
}

/** Whether the report clears the budget: no test or file over its limit unexempted, and no exemption left naming one that did not run. */
export const passes = (verdict: Verdict) =>
  verdict.over.length === 0 &&
  verdict.overFiles.length === 0 &&
  verdict.missingExemptions.length === 0;

/** Bun-lane files over the recording threshold that `test-timings.json` lacks, or records at under half their time. */
export type StaleTimings = {
  missing: FileTiming[];
  stale: (FileTiming & { recordedMs: number })[];
};

/**
 * Compare a run's file times with the recorded ones. Only files over
 * `thresholdMs` count: Bun orders the slow ones by the record, and a quick
 * file's place in the order costs nothing.
 */
export function staleTimings(
  files: readonly FileTiming[],
  recorded: Readonly<Record<string, number>>,
  thresholdMs: number,
): StaleTimings {
  const found: StaleTimings = { missing: [], stale: [] };
  for (const file of files) {
    if (file.ms <= thresholdMs) {
      continue;
    }
    const recordedMs = recorded[file.file];
    if (recordedMs === undefined) {
      found.missing.push(file);
    } else if (recordedMs < file.ms / 2) {
      found.stale.push({ ...file, recordedMs });
    }
  }
  return { missing: slowestFirst(found.missing), stale: slowestFirst(found.stale) };
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(2)} s`;

const exemptionSubject = (exemption: Exemption) =>
  exemption.name === undefined ? exemption.file : `${exemption.file} > ${exemption.name}`;

/** The report a person reads in the CI log, one line per finding. */
export function describeVerdict(verdict: Verdict, budget: Budget): string {
  const lines: string[] = [];
  for (const test of verdict.over) {
    lines.push(
      `over ${seconds(budget.testLimitMs)}: ${seconds(test.ms)}  ${test.file} > ${test.name}`,
    );
  }
  for (const file of verdict.overFiles) {
    lines.push(`file over ${seconds(budget.fileLimitMs)}: ${seconds(file.ms)}  ${file.file}`);
  }
  for (const { test, exemption } of verdict.exempt) {
    lines.push(`exempt (${exemption.task}): ${seconds(test.ms)}  ${test.file} > ${test.name}`);
  }
  for (const { file, exemption } of verdict.exemptFiles) {
    lines.push(`exempt file (${exemption.task}): ${seconds(file.ms)}  ${file.file}`);
  }
  for (const test of verdict.slow) {
    lines.push(
      `slow, over ${seconds(budget.testWarnMs)}: ${seconds(test.ms)}  ${test.file} > ${test.name}`,
    );
  }
  for (const file of verdict.slowFiles) {
    lines.push(`slow file, over ${seconds(budget.fileWarnMs)}: ${seconds(file.ms)}  ${file.file}`);
  }
  for (const exemption of verdict.unusedExemptions) {
    lines.push(
      `unused exemption (${exemption.task}), under the limit this run: ${exemptionSubject(exemption)}`,
    );
  }
  for (const exemption of verdict.missingExemptions) {
    lines.push(
      `exemption for a test or file that did not run (${exemption.task}); remove or rename it: ${exemptionSubject(exemption)}`,
    );
  }
  lines.push(
    passes(verdict)
      ? 'test budget: ok'
      : `test budget: failed, ${verdict.over.length} test(s) over ${seconds(budget.testLimitMs)}, ${verdict.overFiles.length} file(s) over ${seconds(budget.fileLimitMs)}, and ${verdict.missingExemptions.length} exemption(s) for tests or files that did not run. See docs/contributing/testing.md, "Tests that run slow or time out".`,
  );
  return lines.join('\n');
}

/** The warnings about the recorded timings at `path`, one line per file. */
function describeStaleTimings(found: StaleTimings, path: string): string[] {
  const lines = [
    ...found.missing.map(
      (file) =>
        `missing from ${path}, over ${seconds(RECORDED_FILE_MS)}: ${seconds(file.ms)}  ${file.file}`,
    ),
    ...found.stale.map(
      (file) =>
        `stale in ${path}, recorded at ${seconds(file.recordedMs)}: ${seconds(file.ms)}  ${file.file}`,
    ),
  ];
  if (lines.length > 0) {
    lines.push(`refresh ${path} with \`bun run test --update-timings\` (not a failure)`);
  }
  return lines;
}

/** Read the recorded file times, or say why they could not be read. */
function readRecorded(
  terminal: Terminal,
  path: string,
): Record<string, number> | { problem: string } {
  try {
    const parsed: unknown = JSON.parse(terminal.readFile(path));
    const files =
      typeof parsed === 'object' && parsed !== null && 'files' in parsed ? parsed.files : undefined;
    if (typeof files !== 'object' || files === null) {
      return { problem: 'it has no "files" object' };
    }
    return Object.fromEntries(
      Object.entries(files).filter(
        (entry): entry is [string, number] => typeof entry[1] === 'number',
      ),
    );
  } catch (error) {
    return { problem: error instanceof Error ? error.message : String(error) };
  }
}

export type Terminal = {
  readFile: (path: string) => string;
  log: (line: string) => void;
  error: (line: string) => void;
};

/**
 * Check the report named by `args[1]` against the budget and the exemptions of
 * the lane named by `args[0]`, print the verdict, and return the exit code: 0
 * within budget, 1 over, 2 for usage. In the Bun lane it also compares the
 * report with the recorded timings at `args[2]`, by default the repository's
 * `test-timings.json`, and warns without failing.
 */
export function run(
  args: readonly string[],
  terminal: Terminal,
  budget: Budget = BUDGET,
  exemptions: Readonly<Record<Lane, readonly Exemption[]>> = EXEMPTIONS,
): number {
  const [lane, path, timingsPath = TIMINGS_PATH] = args;
  if (!isLane(lane) || !path) {
    terminal.error(
      `usage: bun packages/cli/scripts/test-budget.ts <${LANES.join('|')}> <junit.xml> [timings.json]`,
    );
    return 2;
  }
  const timings = readJunit(terminal.readFile(path));
  const verdict = judge(timings, budget, exemptions[lane]);
  terminal.log(describeVerdict(verdict, budget));
  if (lane === 'bun') {
    const recorded = readRecorded(terminal, timingsPath);
    const lines =
      'problem' in recorded
        ? [
            `could not read ${timingsPath}, so its slow files go unchecked: ${String(recorded.problem)}`,
          ]
        : describeStaleTimings(
            staleTimings(timings.files, recorded, RECORDED_FILE_MS),
            timingsPath,
          );
    for (const line of lines) {
      terminal.log(line);
    }
  }
  return passes(verdict) ? 0 : 1;
}

if (import.meta.main) {
  process.exit(
    run(process.argv.slice(2), {
      error: (line) => console.error(line),
      log: (line) => console.log(line),
      readFile: (path) => readFileSync(path, 'utf8'),
    }),
  );
}
