import type { Engine, EngineInput } from '@mimir/contract';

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

/** The two values a check names, as `engine` reads them now. */
export async function readForCheck(engine: Pick<Engine, 'taskGuidance'>, id: string) {
  const { guidance_number, text } = await engine.taskGuidance({ id });
  return { guidance_number, id, text };
}

/** Check a task as it stands, from a session unless the engine is the console's. */
export const checkTaskAsRead = async (
  engine: Pick<Engine, 'checkTask' | 'taskGuidance'>,
  id: string,
  more: Partial<Omit<EngineInput<'checkTask'>, 'id'>> = { session: 'checker' },
) => engine.checkTask({ ...(await readForCheck(engine, id)), ...more });
