import { ProjectKeyLine, RecordMore, moreEntries } from '../../src/components/record-head';

/** A project's More, as its page builds it: Edit and Edit direction…, then Archive project. */
const ENTRIES = moreEntries([
  [
    { key: 'edit', kind: 'action', label: 'Edit' },
    { key: 'direction', kind: 'action', label: 'Edit direction…' },
  ],
  [{ destructive: true, key: 'archive', kind: 'action', label: 'Archive project' }],
]);

/** A project's More, whose sheet the action-menu-sheet test measures on a phone. */
export function ActionMenuSheetPage() {
  return (
    <main className="p-4">
      <RecordMore
        title="Smoke"
        recordId="SMK"
        idLine={<ProjectKeyLine projectKey="SMK" />}
        entries={ENTRIES}
      />
    </main>
  );
}
