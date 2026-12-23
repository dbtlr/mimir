import { expect, test } from 'bun:test';

import { requireRequest } from './block-request';

/** A host whose task reads as `node` says. */
const hostWith = (node: { hold: 'blocked' | 'none'; holdReason: string | null }) =>
  ({ getNode: async () => node }) as unknown as Parameters<typeof requireRequest>[0];

test.each([
  ['the request shown', { hold: 'blocked', holdReason: 'Which store?' }, 'Which store?', undefined],
  ['a block with no reason', { hold: 'blocked', holdReason: null }, '', undefined],
  [
    'a task no longer blocked, which the write refuses',
    { hold: 'none', holdReason: null },
    'Which store?',
    undefined,
  ],
  [
    'another request',
    { hold: 'blocked', holdReason: 'May I drop the table?' },
    'Which store?',
    'MMR-7 now waits on something new, so nothing was sent.',
  ],
] as const)('a reply is let through or refused for %s', async (_case, node, request, refusal) => {
  const refused: unknown = await requireRequest(hostWith(node), 'MMR-7', request).catch(
    (error: unknown) => error,
  );
  expect(refused instanceof Error ? refused.message : undefined).toBe(refusal);
});
