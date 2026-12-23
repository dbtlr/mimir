import type { EngineInput } from '@mimir/contract';

import { LocalEngine } from '../engine';
import type { Store } from '../store';

/** One case read as the change intends: the least a finished check holds. */
export const cleanCase = { as_intended: true, case: 'A plain case', reading: 'As written' };

/** Check a change as it stands in a session of its own, and finish with what it found. */
export async function checkGuidanceChange(
  { store }: { store: Store },
  id: string,
  { findings = [], session = 'fresh-reader' }: { findings?: string[]; session?: string } = {},
) {
  const reader = new LocalEngine(store.withCaller('device:reader'));
  const { checks } = await reader.guidanceStartCheck({ id, session });
  const [started] = checks;
  if (started === undefined) {
    throw new Error(`${id} started no check`);
  }
  const check = started.number;
  return reader.guidanceFinishCheck({ cases: [cleanCase], check, findings, id, session });
}

/** Put an open change in force, as the operator does: a clean check, then the approval of what it read. */
export async function approveGuidanceChange(
  fixture: { store: Store },
  id: string,
  more: Pick<EngineInput<'guidanceApprove'>, 'note'> = {},
) {
  const { settled_checks, revision } = await checkGuidanceChange(fixture, id);
  return new LocalEngine(fixture.store.withCaller('console')).guidanceApprove({
    ...more,
    id,
    revision,
    settled_checks,
  });
}
