import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import { latestBriefQuery } from '../api/brief-queries';
import { doctorQuery } from '../api/browse-queries';
import { projectQuery } from '../api/node-queries';
import { ProjectDecisions } from '../components/decisions-walkthrough';
import { BriefTab } from '../components/project-brief';
import { ProjectFrame } from '../components/project-frame';
import { ContainerDetails, WorkTab } from '../components/work-page';
import { WorkflowSummary } from '../components/workflow-summary';
import { connectivity } from '../lib/connectivity';
import { SIDEBAR_BESIDE } from '../lib/project-sidebar';
import { useRememberRecord } from '../lib/recent-records';
import { useArchivedProject } from '../lib/use-archived-project';
import { useMediaQuery } from '../lib/use-media-query';
import { projectRoute } from '../router';

/**
 * `/p/$key` — the project's Work, Brief, and Details tabs inside the project's frame, which
 * owns the header, the tab row, and the unavailable and offline states. Work
 * is Home's page scoped to the project, its Record health findings one of the
 * spare-minute rows; `?tab=brief` the latest daily brief and its switch;
 * `?tab=details` the Direction, the description, the way to its workflow, and the dates.
 */
export function ProjectPage() {
  const { key } = projectRoute.useParams();
  const { mode, tab } = projectRoute.useSearch();
  // The frame reads the same record; an archived project's record 404s, so
  // once the archived list names the key, neither asks for it.
  const archived = useArchivedProject(key);
  const project = useQuery({ ...projectQuery(key), enabled: archived === undefined });
  // The doctor read counts findings; a miss only thins the page, so it does not
  // count toward connectivity.
  const health = useQuery(doctorQuery(key));
  useRememberRecord(
    project.data?.type === 'project'
      ? { id: key, kind: 'project', project: key, title: project.data.title }
      : undefined,
  );
  // The Brief tab's own read counts toward the page's connectivity while it shows.
  const brief = useQuery({
    ...latestBriefQuery(key),
    enabled: archived === undefined && tab === 'brief',
  });
  const offline = project.isError;
  // From 1024 the view heading carries no rollup, so Details shows it.
  const beside = useMediaQuery(SIDEBAR_BESIDE);

  let content: ReactNode;
  if (project.data === undefined) {
    content = undefined;
  } else if (tab === 'details') {
    content = (
      <ContainerDetails record={project.data} rollup={beside}>
        <WorkflowSummary project={key} />
      </ContainerDetails>
    );
  } else if (tab === 'brief') {
    content = (
      <BriefTab
        key={project.data.id}
        project={project.data}
        offline={connectivity([project, brief]).offline}
      />
    );
  } else {
    content = (
      <WorkTab record={project.data} findings={health.data?.finding_total ?? 0} offline={offline} />
    );
  }

  return (
    <ProjectFrame projectKey={key} tab={tab ?? 'work'} reads={tab === 'brief' ? [brief] : []}>
      {mode === 'decisions' && <ProjectDecisions key={key} projectKey={key} />}
      {content}
    </ProjectFrame>
  );
}
