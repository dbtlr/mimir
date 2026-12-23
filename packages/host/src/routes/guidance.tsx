import { useQuery } from '@tanstack/react-query';

import { guidanceRulesQuery } from '../api/guidance-queries';
import { ProjectFrame } from '../components/project-frame';
import { guidanceRoute } from '../router';

/** `/p/KEY/guidance`: a project's rules in force and the changes open on them. */
export function GuidancePage() {
  const { key } = guidanceRoute.useParams();
  const rules = useQuery(guidanceRulesQuery(key));
  return (
    <ProjectFrame projectKey={key} tab="guidance" reads={[rules]} working>
      <section aria-label="Guidance">
        {rules.data?.rules.map((rule) => (
          <p key={rule.id}>{rule.title}</p>
        ))}
      </section>
    </ProjectFrame>
  );
}
