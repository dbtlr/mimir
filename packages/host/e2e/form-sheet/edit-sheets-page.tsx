import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { ContainerEditSheet } from '../../src/components/container-edit-sheet';
import { ProjectEditSheet } from '../../src/components/project-edit-sheet';
import { SeedFilterSheet } from '../../src/components/seed-filter-sheet';
import { TaskEditSheet } from '../../src/components/task-edit-sheet';
import { engineNode, engineProject, engineTree } from '../../src/test/engine-fixtures';
import { engineTag, engineTask } from '../../src/test/node-fixtures';

const client = new QueryClient();

/** A todo task, so the edit sheet shows Grooming beside Size and Priority. */
const TODO = engineTask({
  grooming: 'not_groomed',
  id: 'MMR-417',
  parent: 'MMR-2',
  status: 'ready',
  title: 'Add the SQLite dialect',
});

/** A phase, so the container sheet shows Completion, Target, and Parent. */
const PHASE = engineNode({
  id: 'MMR-2',
  parent: 'MMR-1',
  status: 'ready',
  title: 'SQLite',
  type: 'phase',
});

/** A project with every field its sheet holds filled. */
const PROJECT = engineProject({
  description: 'The work tool: tasks, the work hierarchy, and frozen artifacts.',
  id: 'MMR',
  remote: 'github.com/dbtlr/mimir',
  tags: [engineTag('core')],
  title: 'Mimir',
});

/** The project's outline, for the Parent picker. The harness's host refuses every write, so a move fails. */
const TREE = engineTree({ id: 'MMR', status: 'in_progress', title: 'Mimir', type: 'project' }, [
  engineTree({ id: 'MMR-1', status: 'ready', title: 'Backends', type: 'initiative' }, [
    engineTree({ id: 'MMR-2', parent: 'MMR-1', status: 'ready', title: 'SQLite', type: 'phase' }),
  ]),
  engineTree({ id: 'MMR-3', status: 'ready', title: 'Console', type: 'initiative' }),
]);

const close = () => undefined;

export type EditSheet = 'seed-filter' | 'task-edit' | 'container-edit' | 'project';

/**
 * An edit sheet, open: the Seeds Filter, or a task's, phase's, or project's
 * edit sheet. The first three hold a `fit` Segmented track; the project's is
 * the short body the focus and style checks measure.
 */
export function EditSheetsPage({ sheet }: { sheet: EditSheet }) {
  if (sheet === 'seed-filter') {
    return <SeedFilterSheet open onClose={close} seeds={[]} search={{}} onApply={close} />;
  }
  return (
    <QueryClientProvider client={client}>
      {sheet === 'task-edit' && <TaskEditSheet open onClose={close} node={TODO} tree={TREE} />}
      {sheet === 'container-edit' && (
        <ContainerEditSheet open onClose={close} node={PHASE} tree={TREE} />
      )}
      {sheet === 'project' && <ProjectEditSheet open onClose={close} project={PROJECT} />}
    </QueryClientProvider>
  );
}
