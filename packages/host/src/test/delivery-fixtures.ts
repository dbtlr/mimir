// Shared test fixtures module, not a test body.
// oxlint-disable vitest/require-hook
import type { ConsoleOutput } from '@mimir/contract';

import { engineContainer, engineTask } from './node-fixtures';

export const DELIVERY_AT = new Date('2026-11-16T12:00:00Z');
export function deliveryPageFixture(): ConsoleOutput<'deliveryPage'> {
  return {
    decisions: [
      {
        class: 'product',
        created_at: DELIVERY_AT,
        delivery: 'MMR-d3',
        history: [],
        id: 'MMR-q1',
        lifecycle: 'provisional',
        option_details: [null, null],
        options: ['Keep', 'Remove'],
        outcome_note: null,
        overturn_option: null,
        project_key: 'MMR',
        question: 'Keep the rail?',
        recommended: 1,
        seq: 1,
        taken: 1,
        tasks: ['MMR-3'],
        updated_at: DELIVERY_AT,
        why: null,
      },
    ],
    delivery: {
      agreement: 'Ship it',
      block_owner: 'you',
      branch: 'delivery/console',
      created_at: DELIVERY_AT,
      declined: [
        {
          created_at: DELIVERY_AT,
          finding: 'Add animations',
          number: 2,
          reason: 'Motion is unnecessary',
        },
      ],
      elapsed_minutes: 42,
      external_ref: 'https://example.com/pull/1',
      follow_ups: [],
      harness: null,
      history: [],
      hold: 'stopped',
      hold_reason: 'Decision cap reached',
      host: null,
      id: 'MMR-d3',
      journal: { artifacts: ['MMR-a1'], scratchpad: null },
      lifecycle: 'running',
      limitations: [{ created_at: DELIVERY_AT, number: 1, text: 'No offline edits' }],
      members: ['MMR-3'],
      phase: 'MMR-2',
      project_key: 'MMR',
      rule_changes: [],
      seq: 3,
      session: null,
      time_cap_minutes: 120,
      title: 'Deliver the console',
      updated_at: DELIVERY_AT,
    },
    followUps: [
      {
        id: 'MMR-4',
        items: [
          {
            content: 'Remove fixtures',
            created_at: DELIVERY_AT,
            number: 1,
            reason: null,
            settled_at: null,
            state: 'open',
          },
        ],
        status: 'ready',
        title: 'Clean up',
      },
    ],
    journal: [{ at: DELIVERY_AT, content: 'Stopped for your call', number: 1 }],
    journalSize: { decisions: 1, history: 0, notes: 1, transitions: 0 },
    members: [engineTask({ id: 'MMR-3', status: 'in_progress', title: 'Build the page' })],
    now: [
      {
        latestNote: null,
        scratchpads: [],
        stale: false,
        startedAt: DELIVERY_AT,
        submittedAt: null,
        task: engineTask({ id: 'MMR-3', status: 'in_progress', title: 'Build the page' }),
      },
    ],
    phase: engineContainer({
      id: 'MMR-2',
      status: 'in_progress',
      title: 'Console phase',
      type: 'phase',
    }),
  };
}
