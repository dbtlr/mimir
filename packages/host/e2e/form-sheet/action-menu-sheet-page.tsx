import { ProjectKeyLine, RecordMore, moreEntries } from '../../src/components/record-head';

/** A project's More, as its page builds it: Edit and Edit direction…, then Archive project. */
const PROJECT_ENTRIES = moreEntries([
  [
    { key: 'edit', kind: 'action', label: 'Edit' },
    { key: 'direction', kind: 'action', label: 'Edit direction…' },
  ],
  [{ destructive: true, key: 'archive', kind: 'action', label: 'Archive project' }],
]);

/** A ready task's More, as its page builds it: Edit, its holds, then Abandon…. */
const TASK_ENTRIES = moreEntries([
  [{ key: 'edit', kind: 'action', label: 'Edit' }],
  [
    { key: 'park', kind: 'action', label: 'Park for later…' },
    { key: 'block', kind: 'action', label: 'Mark blocked…' },
  ],
  [{ destructive: true, key: 'abandon', kind: 'action', label: 'Abandon…' }],
]);

/** A task's More with six rows: Edit, a start, its holds, a move, then Abandon…. */
const LONG_TASK_ENTRIES = moreEntries([
  [
    { key: 'edit', kind: 'action', label: 'Edit' },
    { key: 'start', kind: 'action', label: 'Start in T3…' },
  ],
  [
    { key: 'park', kind: 'action', label: 'Park for later…' },
    { key: 'block', kind: 'action', label: 'Mark blocked…' },
    { key: 'move', kind: 'action', label: 'Move to…' },
  ],
  [{ destructive: true, key: 'abandon', kind: 'action', label: 'Abandon…' }],
]);

/** `&low`: the More buttons sit where a task page's header puts them, their bottom at 141. */
const low = new URLSearchParams(globalThis.location.search).has('low');

/**
 * A project's More and a task's: action-menu-sheet.test.ts measures the
 * project's sheet on a phone, and action-menu-anchored.test.ts the anchored
 * menus on a desktop, and with `&low` a six-row menu opened low on a short
 * screen.
 */
export function ActionMenuSheetPage() {
  return (
    <main className={low ? 'flex gap-4 px-4 pt-[105px]' : 'flex gap-4 p-4'}>
      <RecordMore
        title="Smoke"
        recordId="SMK"
        idLine={<ProjectKeyLine projectKey="SMK" />}
        entries={PROJECT_ENTRIES}
      />
      <RecordMore title="Ship the smoke test" recordId="SMK-1" entries={TASK_ENTRIES} />
      <RecordMore title="Run the smoke test" recordId="SMK-2" entries={LONG_TASK_ENTRIES} />
    </main>
  );
}
