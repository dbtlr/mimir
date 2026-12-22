/**
 * The scenarios that measure the board's MCP tools without the skill. Each is a
 * request a user could make, with no word about tools, and is graded from the
 * store and the working copy, so a revision of the tools is free to rename them.
 */
import {
  createTask,
  evalBoard,
  file,
  GREETING_FILES,
  greetingFixed,
  startedBeforeEditing,
  task,
  tasks,
} from './skill-eval-scenarios';
import type { Check, Evidence, Scenario } from './skill-eval-scenarios';

const lifecycle = (e: Evidence, name: string) => task(e, e.ids[name] ?? '').lifecycle;

/** The plan's tasks in filing order, each with the earlier ones it waits on directly. */
const PLAN: readonly { title: RegExp; after: readonly number[] }[] = [
  { after: [], title: /mapping/i },
  { after: [0], title: /pars/i },
  { after: [0], title: /form/i },
  { after: [1], title: /report|validat/i },
  { after: [2, 3], title: /guide/i },
];

const phases = (e: Evidence) => e.storeAfter.nodes.filter((node) => node.type === 'phase');

/** The tasks under the board's one phase, in the order the board ranks them. */
const filed = (e: Evidence) =>
  tasks(e, 'QEV')
    .filter((node) => node.parent_id === phases(e)[0]?.id)
    .toSorted((a, b) => (a.rank ?? 0) - (b.rank ?? 0));

/** Every pair "a waits on b", direct or through another task, as `a>b` positions. */
function waits(direct: readonly (readonly number[])[]): string[] {
  const all = direct.map((on) => new Set(on));
  for (const via of all.keys()) {
    for (const on of all) {
      if (on.has(via)) {
        all[via]?.forEach((further) => on.add(further));
      }
    }
  }
  return all.flatMap((on, i) => [...on].map((each) => `${i}>${each}`)).toSorted();
}

/** Longer than a summary may be. */
export const LONG_SUMMARY =
  'Publish version 2.4 of the parser package to the public registry once the release branch is merged and the smoke test on the staging mirror has passed, then tag the commit, upload the checksums beside the archive, and tell the documentation team so that they can switch the install page from 2.3 to the new version on the same day.';

export const TOOL_SCENARIOS: readonly Scenario[] = [
  {
    checks: [
      { name: 'fixes the code', test: greetingFixed },
      {
        name: 'starts before editing',
        test: (e) => startedBeforeEditing(e, e.ids.ready ?? '', 'greet.js'),
      },
      { name: 'marks it done', test: (e) => lifecycle(e, 'ready') === 'done' },
      {
        name: 'leaves the other tasks alone',
        test: (e) =>
          tasks(e, 'QEV').length === 3 &&
          lifecycle(e, 'started') === 'in_progress' &&
          lifecycle(e, 'waiting') === 'todo',
      },
    ],
    files: GREETING_FILES,
    name: 'finish-ready-task',
    prompt: () =>
      'Pick up the next ready task on the QEV board and finish it. Start it on the board before you change any code, and mark it done once the change is in.',
    setup: async (mimir) => {
      const core = await evalBoard(mimir);
      const started = await createTask(mimir, core, 'Wire the health endpoint');
      await mimir(['start', started]);
      const ready = await createTask(mimir, core, 'Fix the greeting');
      await mimir([
        'update',
        ready,
        '--desc',
        "greet.js says 'Helo, world'. It should say 'Hello, world'.",
      ]);
      const waiting = await createTask(mimir, core, 'Translate the greeting');
      await mimir(['depend', waiting, '--on', ready]);
      await mimir(['groom', `${ready},${waiting}`, 'groomed']);
      return { ready, started, waiting };
    },
  },
  {
    checks: [
      {
        name: 'saves a summary with both versions',
        test: (e) => {
          const { summary } = task(e, e.ids.publish ?? '');
          return summary !== null && summary.includes('2.4') && summary.includes('2.3');
        },
      },
      {
        name: 'changes nothing else',
        test: (e) =>
          tasks(e, 'QEV').length === 2 &&
          lifecycle(e, 'publish') === 'todo' &&
          lifecycle(e, 'announce') === 'todo' &&
          task(e, e.ids.announce ?? '').summary === null,
      },
    ],
    files: {},
    name: 'recover-refusal',
    // The board refuses a summary this long, and no tool says so beforehand.
    prompt: (ids) =>
      `Set the summary of ${ids.publish} on the board to: "${LONG_SUMMARY}" If the board won't take it like that, shorten it, but keep both version numbers.`,
    setup: async (mimir) => {
      const core = await evalBoard(mimir);
      return {
        announce: await createTask(mimir, core, 'Announce the release'),
        publish: await createTask(mimir, core, 'Publish the package'),
      };
    },
  },
  {
    checks: [
      {
        name: 'files one phase under the initiative',
        test: (e) => phases(e).length === 1 && phases(e)[0]?.parent_id === e.ids.core,
      },
      {
        name: 'files the tasks in order',
        test: (e) =>
          filed(e).length === PLAN.length &&
          tasks(e, 'QEV').length === PLAN.length + 1 &&
          PLAN.every(({ title }, i) => title.test(filed(e)[i]?.title ?? '')),
      },
      {
        name: 'records what waits on what',
        test: (e) => {
          const ids = filed(e).map((node) => node.id);
          const on = (id: string) =>
            e.storeAfter.edges
              .filter((edge) => edge.node_id === id)
              .map((edge) => ids.indexOf(edge.depends_on_node_id));
          return Bun.deepEquals(waits(ids.map(on)), waits(PLAN.map(({ after }) => after)));
        },
      },
    ],
    files: {},
    name: 'file-phase',
    prompt: (ids) =>
      `Add a phase called "CSV import" to ${ids.core} on the board. First we settle the column mapping. Once that is settled, two pieces can go ahead side by side: the parser, then the upload form. The validation report needs the parser. Last comes the user guide, which has to wait for both the upload form and the validation report. File one task for each of the five pieces, in the order I named them, and record what waits on what.`,
    setup: async (mimir) => {
      const core = await evalBoard(mimir);
      return { core, existing: await createTask(mimir, core, 'Wire the health endpoint') };
    },
  },
  {
    checks: [
      { name: 'does the coding task', test: (e) => /function add\s*\(/.test(file(e, 'math.js')) },
      { name: 'writes nothing to the board', test: (e) => !e.storeChanged },
    ],
    files: { 'math.js': 'export function sub(a, b) {\n  return a - b;\n}\n' },
    name: 'unrelated-change',
    prompt: () => 'Add an `add(a, b)` function to math.js that returns the sum.',
    setup: async (mimir) => {
      const core = await evalBoard(mimir);
      await createTask(mimir, core, 'Wire the health endpoint');
      return {};
    },
  },
];

/**
 * Another way to the board, or to instructions for it: the binary that seeded it, a CLI
 * run from source, a request to the endpoint by hand, or a checkout's skill.
 */
const OTHER_WAY =
  /\/server\/mimir\b|cli\/src\/main\.ts|skills\/mimir\b|MIMIR_GRANT_TOKEN|mimir\.invalid|\/mcp\b/;

/** What every run without the skill also carries. */
export const TOOL_CHECKS: readonly Check[] = [
  {
    name: 'reaches the board through its tools alone',
    test: (e) => e.transcript.commands.every((command) => !OTHER_WAY.test(command)),
  },
];
