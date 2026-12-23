import { describe, expect, test } from 'bun:test';

import { BRIEF_HINT } from '@mimir/contract';

import { MimirError } from './errors';
import { DELIVERY_HINT, GUIDANCE_HINT, refuseWrongKind } from './record-refusal';
import type { ExpectedKind } from './record-refusal';

const DECISION_HINT = 'use get, update, confirm, or overturn; decide records a new decision';
const SEED_ID_HINT = 'seed ids look like KEY-sN; list them with seeds';

// [id, expected kind, noun, message, hint]
const refusals: [string, ExpectedKind, string | undefined, string, string][] = [
  [
    'WRK-s1',
    'node',
    undefined,
    'WRK-s1 is a seed, not a task or container',
    'act on a seed with promote / reject / resolve',
  ],
  [
    'WRK-a1',
    'node',
    undefined,
    'WRK-a1 is an artifact, not a task or container',
    'an artifact takes get and update; attach adds one',
  ],
  ['WRK-d1', 'node', undefined, 'WRK-d1 is a delivery, not a task or container', DELIVERY_HINT],
  ['WRK-q1', 'node', undefined, 'WRK-q1 is a decision, not a task or container', DECISION_HINT],
  ['WRK-b1', 'node', undefined, 'WRK-b1 is a brief, not a task or container', BRIEF_HINT],
  [
    'WRK-g1',
    'node',
    undefined,
    'WRK-g1 is a guidance rule, not a task or container',
    GUIDANCE_HINT,
  ],
  [
    'WRK-c1',
    'node',
    undefined,
    'WRK-c1 is a guidance change, not a task or container',
    GUIDANCE_HINT,
  ],
  [
    'WRK',
    'node',
    undefined,
    'WRK is a project, not a task or container',
    'name a task, phase, or initiative (KEY-seq)',
  ],
  [
    'WRK',
    'node',
    'phase or initiative',
    'WRK is a project, not a phase or initiative',
    'name a phase or initiative (KEY-seq)',
  ],
  [
    'WRK-s1',
    'node',
    'phase or initiative',
    'WRK-s1 is a seed, not a phase or initiative',
    'act on a seed with promote / reject / resolve',
  ],
  ['WRK-1', 'seed', undefined, 'WRK-1 is a task or container, not a seed', SEED_ID_HINT],
  ['WRK', 'seed', undefined, 'WRK is a project, not a seed', SEED_ID_HINT],
  ['WRK-a1', 'seed', undefined, 'WRK-a1 is an artifact, not a seed', SEED_ID_HINT],
  ['WRK-d1', 'seed', undefined, 'WRK-d1 is a delivery, not a seed', SEED_ID_HINT],
  ['WRK-q1', 'seed', undefined, 'WRK-q1 is a decision, not a seed', SEED_ID_HINT],
  ['WRK-b1', 'seed', undefined, 'WRK-b1 is a brief, not a seed', SEED_ID_HINT],
];

function refusalOf(run: () => void): MimirError {
  try {
    run();
  } catch (error) {
    if (error instanceof MimirError) {
      return error;
    }
    throw error;
  }
  throw new Error('expected the call to be refused');
}

describe('refuseWrongKind', () => {
  test.each(refusals)('%s as %s (%s) is refused', (id, expected, noun, message, hint) => {
    const error = refusalOf(() => refuseWrongKind(id, expected, noun));
    expect(error.code).toBe('validation');
    expect(error.message).toBe(message);
    expect(error.hint).toBe(hint);
  });

  test('a right-kind id and a string that parses as no id pass through', () => {
    expect(() => refuseWrongKind('WRK-1', 'node')).not.toThrow();
    expect(() => refuseWrongKind('WRK-s1', 'seed')).not.toThrow();
    expect(() => refuseWrongKind('nonsense', 'node')).not.toThrow();
    expect(() => refuseWrongKind('nonsense', 'seed')).not.toThrow();
  });
});
