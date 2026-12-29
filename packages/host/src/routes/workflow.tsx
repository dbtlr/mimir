import { useQuery } from '@tanstack/react-query';

import { isNotFound } from '../api/errors';
import { projectQuery } from '../api/node-queries';
import { workflowQuery } from '../api/workflow-queries';
import { OfflineBanner } from '../components/offline-banner';
import { RecordPending } from '../components/patterns/record-pending';
import { UnavailableProject } from '../components/project-unavailable';
import { WorkflowEditor } from '../components/workflow-editor';
import { connectivity } from '../lib/connectivity';
import { useArchivedProject } from '../lib/use-archived-project';
import { workflowRoute } from '../router';

/** `/p/KEY/workflow`: a project's workflow settings, opened from its Details. */
export function WorkflowPage() {
  const { key } = workflowRoute.useParams();
  // An archived project's record 404s; once the archived list names the key, neither asks for it.
  const archived = useArchivedProject(key);
  const enabled = archived === undefined;
  const project = useQuery({ ...projectQuery(key), enabled });
  const workflow = useQuery({ ...workflowQuery(key), enabled });
  if (archived !== undefined || isNotFound(project.error) || isNotFound(workflow.error)) {
    return <UnavailableProject projectKey={key} />;
  }
  const conn = connectivity([project, workflow]);
  return (
    <>
      <OfflineBanner {...conn} />
      {workflow.data === undefined ? (
        <RecordPending unreachable={workflow.isError} />
      ) : (
        <WorkflowEditor key={key} project={key} newest={workflow.data} offline={conn.offline} />
      )}
    </>
  );
}
