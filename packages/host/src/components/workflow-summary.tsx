import { useQuery } from '@tanstack/react-query';

import { workflowQuery } from '../api/workflow-queries';
import { unread } from '../lib/connectivity';
import { QuietDoor } from './patterns/feed/quiet';
import { Skeleton } from './ui/skeleton';
import { DetailsSection } from './work-page';
import { setPlaces } from './workflow-words';

function setText(count: number): string {
  if (count === 0) {
    return 'Every step uses its default.';
  }
  return `This project sets ${String(count)} ${count === 1 ? 'choice' : 'choices'}. The rest are defaults.`;
}

/** A project's workflow on its Details: whether it is on, how much the project sets, and the way in. */
export function WorkflowSummary({ project }: { project: string }) {
  const read = useQuery(workflowQuery(project));
  return (
    <DetailsSection title="Workflow">
      {read.data === undefined ? (
        <Pending failed={unread(read)} />
      ) : (
        <p className="m-0 max-w-[70ch] text-body text-ink">
          <b className="font-semibold text-ink-bright">{read.data.enabled ? 'On.' : 'Off.'}</b>{' '}
          {setText(setPlaces(read.data.settings).length)}
        </p>
      )}
      <QuietDoor label="Open workflow" to={{ params: { key: project }, to: '/p/$key/workflow' }} />
    </DetailsSection>
  );
}

function Pending({ failed }: { failed: boolean }) {
  return failed ? (
    <p className="m-0 text-meta text-state-red">Couldn’t load the workflow settings.</p>
  ) : (
    <Skeleton className="h-5 w-2/3" />
  );
}
