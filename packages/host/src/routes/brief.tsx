import { useQuery } from '@tanstack/react-query';

import { briefQuery } from '../api/brief-queries';
import { isNotFound } from '../api/errors';
import { projectQuery } from '../api/node-queries';
import { BriefTab } from '../components/project-brief';
import { ProjectFrame } from '../components/project-frame';
import { connectivity } from '../lib/connectivity';
import { briefIdOf } from '../lib/record-url';
import { useArchivedProject } from '../lib/use-archived-project';
import { briefRoute } from '../router';
import { NotFoundPage } from './not-found';

/*
 * `/p/$key/b$seq` — a daily brief's own page (ADR 0048; ADR 0013, MMR-868
 * refinement): the brief its id names, read as the project's Brief tab reads
 * the latest, under the project's frame with Brief selected. Showing its
 * pieces marks that brief read, by its own id, so a link to one brief marks
 * the brief it shows. A suffix off the grammar, or an unknown id, is not found.
 */
export function BriefPage() {
  const { key, seq } = briefRoute.useParams();
  const id = briefIdOf(key, seq);
  const archived = useArchivedProject(key);
  const project = useQuery({ ...projectQuery(key), enabled: archived === undefined });
  const brief = useQuery({
    ...briefQuery(id ?? ''),
    enabled: id !== undefined && archived === undefined,
  });

  // A suffix off the brief grammar (`/p/KEY/board`) names no record, without a lookup.
  if (id === undefined) {
    return (
      <NotFoundPage projectKey={key.toUpperCase()}>
        No record at /p/{key}/b{seq}.
      </NotFoundPage>
    );
  }
  // A project that is gone is the frame's notice; a brief that is gone is not found.
  if (project.data !== undefined && isNotFound(brief.error)) {
    return <NotFoundPage projectKey={key.toUpperCase()}>No record {id}.</NotFoundPage>;
  }
  return (
    <ProjectFrame projectKey={key} tab="brief" reads={[brief]}>
      {project.data?.type === 'project' && (
        <BriefTab
          key={id}
          project={project.data}
          briefId={id}
          offline={connectivity([project, brief]).offline}
        />
      )}
    </ProjectFrame>
  );
}
