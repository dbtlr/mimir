import { useQueries, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';

import { artifactQuery } from '../api/browse-queries';
import { guidanceReplacementsQuery } from '../api/guidance-queries';
import type { EngineRule } from '../api/guidance-queries';
import { nodeQuery } from '../api/node-queries';
import { browserTimeZone } from '../api/queries';
import { artifactLink, ruleLink } from '../lib/record-url';
import { absoluteTime } from '../lib/time';
import { settledOn } from './guidance-rule-words';
import { FACT_LINK_CLASS, Fact, FactMono, Facts } from './patterns/facts';
import type { FactsLayout } from './patterns/facts';
import { MarginGroup, MarginRows } from './patterns/record-margin';
import { DetailsSection, RelationRow } from './work-page';

const isArtifact = (id: string) => /-a\d+$/u.test(id);

/** The tasks and artifacts a rule came from, each a relation row. */
function Sources({ ids, margin }: { ids: readonly string[]; margin: boolean }) {
  const tasks = ids.filter((id) => !isArtifact(id));
  const artifacts = ids.filter((id) => isArtifact(id));
  const taskReads = useQueries({ queries: tasks.map((id) => nodeQuery(id)) });
  const artifactReads = useQueries({ queries: artifacts.map((id) => artifactQuery(id)) });
  const rows = [
    ...tasks.map((id, index) => {
      const task = taskReads[index]?.data;
      const ref = task === undefined ? { id } : { id, status: task.status, title: task.title };
      return <RelationRow key={id} refNode={ref} stacked margin={margin} />;
    }),
    ...artifacts.map((id, index) => {
      const title = artifactReads[index]?.data?.title;
      return (
        <RelationRow
          key={id}
          refNode={title === undefined ? { id } : { id, title }}
          to={artifactLink(id)}
          word="Artifact"
          stacked
          margin={margin}
        />
      );
    }),
  ];
  return margin ? (
    <MarginRows>{rows}</MarginRows>
  ) : (
    <div className="*:first:border-t-0">{rows}</div>
  );
}

function Day({ at }: { at: Date }) {
  return (
    <time dateTime={at.toISOString()} title={absoluteTime(at)}>
      {settledOn(at, { zone: browserTimeZone() })}
    </time>
  );
}

const RuleId = ({ id }: { id: string }) => (
  <Link {...ruleLink(id)} className={FACT_LINK_CLASS}>
    <FactMono>{id}</FactMono>
  </Link>
);

function RuleRecordFacts({ rule, layout }: { rule: EngineRule; layout: FactsLayout }) {
  const retired = rule.state === 'retired';
  const replacements = useQuery({
    ...guidanceReplacementsQuery(rule.project_key, rule.id),
    enabled: retired,
  });
  const settled = rule.version?.settled_at ?? rule.versions?.[0]?.settled_at;
  const next = replacements.data?.rules[0];
  const before = rule.version?.replaces ?? rule.draft?.replaces;
  return (
    <Facts layout={layout}>
      {settled === undefined ? (
        <Fact label="Proposed">
          <Day at={rule.created_at} />
        </Fact>
      ) : (
        <Fact label="Settled">
          <Day at={settled} />
        </Fact>
      )}
      {rule.retired_at !== null && (
        <Fact label="Retired">
          <Day at={rule.retired_at} />
        </Fact>
      )}
      {before != null && (
        <Fact label="Takes over">
          <RuleId id={before} />
        </Fact>
      )}
      {next !== undefined && (
        <Fact label="Replaced by">
          <RuleId id={next.id} />
        </Fact>
      )}
    </Facts>
  );
}

function Prose({ children }: { children: string }) {
  return (
    <p className="m-0 text-body leading-[23px] text-pretty wrap-anywhere text-ink">{children}</p>
  );
}

/**
 * What a rule's margin holds from 1024, and its Details tab below it: what it
 * applies to, why it exists, what it came from, and its record. A retired
 * rule's scope and reason are past text, so they stay in its history.
 */
export function RuleDetails({ rule, layout }: { rule: EngineRule; layout: FactsLayout }) {
  const margin = layout === 'margin';
  const text = rule.version ?? rule.draft;
  const groups: { title: string; body: ReactNode }[] = [];
  if (text?.applies_to != null) {
    groups.push({ body: <Prose>{text.applies_to}</Prose>, title: 'Applies to' });
  }
  if (text?.why != null) {
    groups.push({ body: <Prose>{text.why}</Prose>, title: 'Why it exists' });
  }
  if (rule.sources.length > 0) {
    groups.push({ body: <Sources ids={rule.sources} margin={margin} />, title: 'Came from' });
  }
  groups.push({ body: <RuleRecordFacts rule={rule} layout={layout} />, title: 'Record' });
  return margin ? (
    <>
      {groups.map(({ body, title }) => (
        <MarginGroup key={title} title={title}>
          {body}
        </MarginGroup>
      ))}
    </>
  ) : (
    <div className="flex flex-col">
      {groups.map(({ body, title }) => (
        <DetailsSection key={title} title={title}>
          {body}
        </DetailsSection>
      ))}
    </div>
  );
}
