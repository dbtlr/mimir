// The stylesheet is read from disk: Vitest stubs a CSS import, `?raw` included.
// oxlint-disable-next-line import/no-nodejs-modules
import { readFileSync } from 'node:fs';
// oxlint-disable-next-line import/no-nodejs-modules
import { join } from 'node:path';

import {
  DECISION_LIFECYCLE_VALUES,
  DELIVERY_HOLD_VALUES,
  DELIVERY_LIFECYCLE_VALUES,
  GUIDANCE_CHANGE_STATE_VALUES,
  GUIDANCE_RULE_STATE_VALUES,
  SEED_LANE_VALUES,
  SEED_LIFECYCLE_VALUES,
  STATUS_WORD_VALUES,
} from '@mimir/contract';
import { describe, expect, it } from 'vitest';

import { OUTCOME_WORD } from '../components/question-walkthrough/copy';
import { FAMILY_COLOR, STATE_MARKS, markPulses, seedState } from '../lib/state-marks';
import type { MarkFamily, MarkShape } from '../lib/state-marks';

/*
 * The state marks' rules (DESIGN.md, State marks): one map places every state the console
 * draws, accent teal marks no
 * state, violet marks only what waits on the operator, and no surface keeps a
 * map of its own.
 */

/** Every mark in the map, as `kind.state` with its shape and family. */
const entries = Object.entries(STATE_MARKS).flatMap(([kind, states]) =>
  Object.entries(states).map(([state, m]) => ({
    family: m.family,
    key: `${kind}.${state}`,
    shape: m.shape,
  })),
);

const keysOf = (kind: keyof typeof STATE_MARKS) => Object.keys(STATE_MARKS[kind]).toSorted();

describe('the one map of state marks', () => {
  it('places every state the console draws, from the vocabularies that define them', () => {
    expect(keysOf('task')).toStrictEqual([...STATUS_WORD_VALUES].toSorted());
    expect(keysOf('delivery')).toStrictEqual(
      [
        ...DELIVERY_LIFECYCLE_VALUES,
        ...DELIVERY_HOLD_VALUES.filter((h) => h !== 'none'),
        // A stop on `others`, which the hold and its block owner name together.
        'waiting-on-others',
      ].toSorted(),
    );
    expect(keysOf('decision')).toStrictEqual([...DECISION_LIFECYCLE_VALUES].toSorted());
    expect(keysOf('change')).toStrictEqual(
      // Gaps to answer, which the change's checks tell apart from Needs a check.
      [...GUIDANCE_CHANGE_STATE_VALUES, 'gaps_to_answer'].toSorted(),
    );
    expect(keysOf('rule')).toStrictEqual([...GUIDANCE_RULE_STATE_VALUES].toSorted());
    expect(keysOf('question')).toStrictEqual(Object.keys(OUTCOME_WORD).toSorted());
    const seedStates = SEED_LIFECYCLE_VALUES.flatMap((lifecycle) =>
      [true, false].map((readyToResolve) => seedState({ lifecycle, readyToResolve })),
    );
    expect(keysOf('seed')).toStrictEqual([...new Set(seedStates)].toSorted());
  });

  it("puts each state in its cell of DESIGN.md's grammar table", () => {
    const grammar: Record<MarkFamily, Partial<Record<MarkShape, string[]>>> = {
      amber: {
        bars: ['delivery.waiting-on-others', 'task.awaiting'],
        half: ['change.being_checked', 'delivery.running', 'task.in_progress'],
      },
      blue: {
        centre: ['task.queued'],
        ring: ['change.needs_check', 'delivery.agreed', 'task.ready'],
      },
      green: {
        centre: ['check.checked', 'delivery.milestone', 'task.under_review'],
        half: ['seed.promoted', 'task.staged'],
        solid: [
          'change.approved',
          'check.as_intended',
          'decision.confirmed',
          'delivery.landed',
          'question.answered',
          'rule.in_force',
          'ruleVersion.in_force',
          'seed.resolved',
          'signal.success',
          'task.done',
        ],
      },
      grey: {
        bars: ['delivery.paused', 'seed.parked', 'task.parked'],
        dash: [
          'change.declined',
          'change.withdrawn',
          'decision.overturned',
          'delivery.abandoned',
          'question.dropped',
          'rule.retired',
          'ruleVersion.replaced',
          'seed.rejected',
          'signal.expired',
          'task.abandoned',
        ],
        ring: ['rule.proposed', 'seed.untriaged', 'signal.unused', 'task.new'],
      },
      red: {
        diamond: ['signal.error', 'task.blocked'],
        'diamond-outline': [
          'change.changed_since_check',
          'change.gaps_to_answer',
          'check.not_as_intended',
          'signal.warning',
        ],
      },
      violet: {
        bars: ['delivery.stopped', 'question.left-open'],
        solid: [
          'change.awaiting_operator',
          'decision.provisional',
          'seed.ready',
          'signal.needs-you',
          'signal.pairing',
        ],
      },
    };
    const expected = Object.entries(grammar)
      .flatMap(([family, shapes]) =>
        Object.entries(shapes).flatMap(([shape, keys]) =>
          keys.map((key) => ({ family, key, shape })),
        ),
      )
      .toSorted((a, b) => a.key.localeCompare(b.key));
    expect(entries.toSorted((a, b) => a.key.localeCompare(b.key))).toStrictEqual(expected);
  });

  it('marks no state in the accent teal', () => {
    expect(Object.values(FAMILY_COLOR).filter((color) => /accent|action/.test(color))).toEqual([]);
  });

  it('marks in violet only the states that wait on the operator', () => {
    expect(
      entries
        .filter((e) => e.family === 'violet')
        .map((e) => e.key)
        .toSorted(),
    ).toStrictEqual([
      'change.awaiting_operator',
      'decision.provisional',
      'delivery.stopped',
      'question.left-open',
      'seed.ready',
      'signal.needs-you',
      'signal.pairing',
    ]);
    expect(FAMILY_COLOR.violet).toBe('var(--color-attention)');
  });

  it('moves only the amber half', () => {
    expect(entries.filter((e) => markPulses(e)).map((e) => e.key)).toStrictEqual([
      'change.being_checked',
      'delivery.running',
      'task.in_progress',
    ]);
  });
});

/** The source of every console module but this map and the tests, by path. */
const sources = import.meta.glob<string>(['../**/*.{ts,tsx}', '!../test/**', '!../**/*.test.*'], {
  eager: true,
  import: 'default',
  query: '?raw',
});

/** Every state's name, as a map's key would spell it: the one map's, and the seed lanes'. */
const stateNames = new Set([
  ...Object.values(STATE_MARKS).flatMap((states) => Object.keys(states)),
  ...SEED_LANE_VALUES,
]);

/*
 * A colour no state's mark may take outside the one map: the accent, violet,
 * the retired `status-*` tokens, the four families but red, and an ink.
 */
const OFF_MAP_HUE =
  /\b(?:bg|text|border|fill|stroke|inset-ring|ring)-(?:accent|attention|status-[\w-]+|state-(?:grey|blue|amber|green)|ink)\b/;

/** Each `state: 'classes'` line of a source that gives a state an off-map colour. */
function offMapEntries(text: string): string[] {
  return [...text.matchAll(/^\s*'?([\w-]+)'?:\s*'([^']*)'/gm)]
    .filter(([, key = '', classes = '']) => stateNames.has(key) && OFF_MAP_HUE.test(classes))
    .map(([line = '']) => line.trim());
}

describe('no surface keeps a map of its own', () => {
  it('finds a state keyed to its own colour, as the retired seed-lane dots were', () => {
    const retired = `export const SEED_LANE_DOT: Record<SeedLane, string> = {
  parked: 'bg-status-parked',
  promoted: 'bg-ink-dim',
  ready: 'bg-attention',
  settled: 'bg-ink-faint',
  untriaged: 'bg-accent',
};`;
    expect(offMapEntries(retired)).toHaveLength(5);
    // Red is the danger role, so an error keyed to it is not a map of its own.
    expect(offMapEntries(`  error: 'border-state-red/40 text-state-red',`)).toEqual([]);
  });

  it('keys no state to a colour outside the one map', () => {
    const found = Object.entries(sources)
      .filter(([file]) => !file.endsWith('/lib/state-marks.ts'))
      .flatMap(([file, text]) => offMapEntries(text).map((line) => `${file}: ${line}`));
    expect(found).toEqual([]);
  });

  it('names a state family only through the one map', () => {
    // Red is also the danger role (error text, an invalid edge), so surfaces name it directly.
    const family = /state-(grey|blue|amber|green)\b/;
    const named = Object.entries(sources)
      .filter(([file, text]) => !file.endsWith('/lib/state-marks.ts') && family.test(text))
      .map(([file]) => file);
    expect(Object.keys(sources).length).toBeGreaterThan(100);
    expect(named).toEqual([]);
  });
});

/** A theme block's colour tokens, `--color-x: #hex`, as a map. */
function tokens(block: string): Map<string, string> {
  return new Map(
    [...block.matchAll(/--color-([\w-]+):\s*(#[\da-f]{6})\b/gi)].map(([, name, hex]) => [
      name ?? '',
      hex ?? '',
    ]),
  );
}

/** WCAG 2.x relative luminance of a six-digit hex. */
function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.040_45 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const contrast = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].toSorted((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
};

const css = readFileSync(join(import.meta.dirname, '../styles.css'), 'utf8');
const dark = tokens(css.slice(css.indexOf('@theme {'), css.indexOf('html,')));
const light = new Map([...dark, ...tokens(css.slice(css.indexOf(":root[data-theme='light'] {")))]);

describe('the state families on their surfaces', () => {
  it.each([
    ['dark', dark],
    ['light', light],
  ])('%s: every family keeps 3:1 on the card and the page', (_theme, theme) => {
    const families = ['state-grey', 'state-blue', 'state-amber', 'state-green', 'state-red'];
    const shortfalls = [...families, 'attention'].flatMap((name) =>
      ['well-850', 'well-900'].flatMap((surface) => {
        const ratio = contrast(theme.get(name) ?? '#000000', theme.get(surface) ?? '#000000');
        return ratio < 3 ? [`${name} on ${surface}: ${ratio.toFixed(2)}`] : [];
      }),
    );
    expect(families.filter((name) => !theme.has(name))).toEqual([]);
    expect(shortfalls).toEqual([]);
  });
});
