/** The board work a test's CLI acts through, in place of a paired host. Test-only. */
import type { Engine } from '@mimir/contract';
import { MimirError } from '@mimir/contract';
import { findingLine } from '@mimir/core';
import type { DoctorFinding } from '@mimir/core';

import type { WorkSource } from '../app';

const storeRefusal = () => new MimirError('invariant', 'this test source has no store commands');

/** An in-process Engine standing in for the host; doctor reports `findings` as they stand. */
export function engineWork(
  engine: () => Promise<Engine>,
  findings: readonly DoctorFinding[] = [],
): WorkSource {
  return {
    diagnose: () => Promise.resolve({ findings: [...findings], lines: findings.map(findingLine) }),
    engine,
    mcp: () => Promise.reject(new Error('this test source has no MCP endpoint')),
    storeRefusal,
  };
}

/** A source for a case that must never reach the board: every ask for it fails. */
export const closedWork: WorkSource = engineWork(() =>
  Promise.reject(new Error('this case must not reach the board')),
);
