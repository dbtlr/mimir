import type { TaskGuidance } from './task-standing';

/*
 * The reading each task's sheet of changed words last showed, which a clear is
 * compared with. Module state, as a request to show why a control is held is: the
 * operator can read a rule, look at another page, and clear the check later.
 */

const readings = new Map<string, TaskGuidance>();

/** Keep what the sheet of the task `id` shows as it opens. */
export function keepReading(id: string, read: TaskGuidance): void {
  readings.set(id, read);
}

/** What the sheet of the task `id` last showed under the check `now` names, if it was opened under that one. */
export function lastReading(id: string, now: TaskGuidance): TaskGuidance | undefined {
  const read = readings.get(id);
  return read?.check?.number === now.check?.number ? read : undefined;
}

/** Drop every reading, between tests. */
export function forgetReadings(): void {
  readings.clear();
}
