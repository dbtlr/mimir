import type { EngineTree, NodeRef } from '@mimir/contract';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';

import { artifactQuery } from '../api/browse-queries';
import type { ArtifactRecord } from '../api/browse-queries';
import { isNotFound } from '../api/errors';
import { projectsQuery, treeQuery } from '../api/shell-queries';
import { MarkdownBody } from '../components/markdown-body';
import { OfflineBanner } from '../components/offline-banner';
import type { ActionMenuAction } from '../components/patterns/action-menu';
import { FACT_LINK_CLASS, Fact, Facts } from '../components/patterns/facts';
import { RecordHeader } from '../components/patterns/record-header';
import type { TrailStep } from '../components/patterns/record-header';
import { RecordPending } from '../components/patterns/record-pending';
import { RecordTabs } from '../components/patterns/record-tabs';
import type { RecordTab } from '../components/patterns/record-tabs';
import { RecordMore, moreEntries } from '../components/record-head';
import { FactTime } from '../components/task-page';
import { Badge } from '../components/ui/badge';
import { SnowflakeIcon } from '../components/ui/icons';
import { StatusWord } from '../components/ui/status-badge';
import { RecordColumn, RelationRow } from '../components/work-page';
import { sharedPathOf, subtreeOf } from '../lib/ancestry';
import { kindName, splitKindTags } from '../lib/artifacts';
import { copyText } from '../lib/clipboard';
import { connectivity } from '../lib/connectivity';
import { useHolder } from '../lib/held-page';
import { projectKeyOf } from '../lib/project-key';
import { useRememberRecord } from '../lib/recent-records';
import { artifactIdOf, artifactPath, nodeLink } from '../lib/record-url';
import { artifactRoute } from '../router';
import { NotFoundPage } from './not-found';

/**
 * `/p/$key/a$seq` — an artifact's own page (ADR 0013, v0.23 refinement;
 * MMR-452), on the record patterns (MMR-815): the record header over three
 * tabs in the one page column. Content, the default, is the frozen body;
 * Attached to lists the records it is attached to, hidden with none; Details
 * holds its facts. The trail runs through the work the artifact reads under,
 * and the sidebar rings the container that ends it. A suffix off the artifact
 * grammar shows the not-found state without a lookup.
 */
export function ArtifactPage() {
  const { key, seq } = artifactRoute.useParams();
  const artifactId = artifactIdOf(key, seq);
  if (artifactId === undefined) {
    return (
      <NotFoundPage projectKey={key.toUpperCase()}>
        No record at /p/{key}/a{seq}.
      </NotFoundPage>
    );
  }
  return <ArtifactRecord key={artifactId} artifactId={artifactId} />;
}

/** The artifact page's tabs; Content, the first, is the default. */
type ArtifactTab = 'content' | 'attached' | 'details';

/** The number after an id's hyphen: `MMR-417` → 417. */
const seqOf = (id: string): number => Number(id.slice(id.indexOf('-') + 1));

/**
 * The attached records in id-number order (the wire sorts them as text,
 * putting MMR-10 before MMR-9), each with the title and status the project
 * tree adds when it can place the record; one it cannot keeps its bare id.
 */
function attachedRefs(ids: readonly string[], tree: EngineTree | undefined): NodeRef[] {
  return ids
    .toSorted((a, b) => seqOf(a) - seqOf(b))
    .map((id) => {
      const node = tree === undefined ? undefined : subtreeOf(tree, id);
      return node === undefined ? { id } : { id, status: node.status, title: node.title };
    });
}

/**
 * The trail above an artifact: its project, then the containers down to the
 * nearest record holding every attached record, outermost first. A lone
 * attached record ends it; several end at the deepest container they share.
 * Until the tree answers, or if it cannot, a lone record still ends the trail
 * by its id. `holder` is the record ending it, for the sidebar's ring.
 */
function artifactTrail(
  projectKey: string,
  projectLabel: string,
  refs: readonly NodeRef[],
  tree: EngineTree | undefined,
): { trail: TrailStep[]; holder: string | undefined } {
  const project: TrailStep = {
    key: projectKey,
    label: projectLabel,
    to: { params: { key: projectKey }, to: '/p/$key' },
  };
  const shared =
    tree === undefined
      ? undefined
      : sharedPathOf(
          tree,
          refs.map((ref) => ref.id),
        );
  const lone = refs.length === 1 ? refs[0] : undefined;
  const path =
    shared?.map((node) => ({ id: node.id, label: node.title })) ??
    (lone === undefined ? [] : [{ id: lone.id, label: lone.title ?? lone.id }]);
  return {
    holder: path.at(-1)?.id,
    trail: [
      project,
      ...path.map((step) => ({ key: step.id, label: step.label, to: nodeLink(step.id) })),
    ],
  };
}

/** The status line's lead: the snowflake in `ink-dim`, then "Frozen", as a status reads. */
function FrozenLead() {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <SnowflakeIcon className="size-3 text-ink-dim md:size-3" />
      <StatusWord>Frozen</StatusWord>
    </span>
  );
}

/** More: Copy link, and the frozen body as a markdown download. */
function moreActions(artifact: ArtifactRecord): ActionMenuAction[] {
  const copy: ActionMenuAction = {
    key: 'copy-link',
    kind: 'action',
    label: 'Copy link',
    onSelect: () =>
      void copyText(`${globalThis.location.origin}${artifactPath(artifact.id)}`, {
        copied: `Copied the link to ${artifact.id}`,
        failed: `Couldn't copy the link to ${artifact.id}.`,
      }),
  };
  if (artifact.content === undefined) {
    return [copy];
  }
  return [
    copy,
    {
      key: 'download',
      kind: 'action',
      label: 'Download .md',
      render: (
        // oxlint-disable-next-line jsx-a11y/anchor-has-content, jsx-a11y/control-has-associated-label -- the pattern gives the row its label
        <a
          href={`data:text/markdown;charset=utf-8,${encodeURIComponent(artifact.content)}`}
          download={`${artifact.id}.md`}
        />
      ),
    },
  ];
}

/** Content: the frozen body at the prose measure, its headings stepped down on a phone. */
function ContentTab({ content }: { content: string | undefined }) {
  // Trimmed only to test for blank: a body opening on an indented code block keeps its indent.
  if (content === undefined || content.trim() === '') {
    return <p className="text-body text-ink">No content.</p>;
  }
  return (
    <MarkdownBody images phoneHeadingSteps className="max-w-[70ch]">
      {content}
    </MarkdownBody>
  );
}

/** Attached to: each attached record as a stacked relation row. */
function AttachedTab({ refs }: { refs: readonly NodeRef[] }) {
  return (
    <div className="[&>a:first-child]:border-t-0">
      {refs.map((ref) => (
        <RelationRow key={ref.id} refNode={ref} stacked />
      ))}
    </div>
  );
}

/** Details: the kind, the project, when it froze, and the tags left once the kind is lifted out. */
function DetailsTab({
  artifact,
  projectLabel,
}: {
  artifact: ArtifactRecord;
  projectLabel: string;
}) {
  const { kind, rest: tags } = splitKindTags(artifact.tags);
  return (
    <Facts>
      {kind !== undefined && <Fact label="Kind">{kindName(kind)}</Fact>}
      <Fact label="Project">
        <Link to="/p/$key" params={{ key: artifact.project }} className={FACT_LINK_CLASS}>
          {projectLabel}
        </Link>
      </Fact>
      <Fact label="Frozen">
        <FactTime at={artifact.createdAt} />
      </Fact>
      {tags.length > 0 && (
        <Fact label="Tags">
          <span className="flex flex-wrap gap-1">
            {tags.map((tag) => (
              <Badge key={tag} className="font-sans">
                {tag}
              </Badge>
            ))}
          </span>
        </Fact>
      )}
    </Facts>
  );
}

function ArtifactRecord({ artifactId }: { artifactId: string }) {
  const projectKey = projectKeyOf(artifactId);
  const artifact = useQuery(artifactQuery(artifactId));
  const projects = useQuery(projectsQuery);
  // The tree is the whole board, so it is read once rather than polled.
  const tree = useQuery({ ...treeQuery(projectKey), refetchInterval: false });
  const { tab: asked } = artifactRoute.useSearch();
  const navigate = useNavigate({ from: artifactRoute.fullPath });
  const conn = connectivity([artifact]);
  const data = artifact.data;
  const refs = attachedRefs(data?.links ?? [], tree.data);
  const projectLabel =
    tree.data?.title ?? projects.data?.find((p) => p.id === projectKey)?.title ?? projectKey;
  const { trail, holder } = artifactTrail(projectKey, projectLabel, refs, tree.data);
  // A refetch that 404s outranks the cached record, so a gone artifact holds nothing.
  const gone = isNotFound(artifact.error);
  useHolder(gone ? undefined : holder);
  useRememberRecord(
    data && { id: artifactId, kind: 'artifact', project: data.project, title: data.title },
  );

  if (gone) {
    return <NotFoundPage projectKey={projectKey}>No record {artifactId}.</NotFoundPage>;
  }
  if (data === undefined) {
    return (
      <>
        <OfflineBanner {...conn} />
        <RecordPending unreachable={artifact.isError} />
      </>
    );
  }

  const { kind } = splitKindTags(data.tags);
  const tabs: RecordTab<ArtifactTab>[] = [
    { label: 'Content', value: 'content' },
    ...(refs.length > 0
      ? [{ count: refs.length, label: 'Attached to', value: 'attached' as const }]
      : []),
    { label: 'Details', value: 'details' },
  ];
  const tab = tabs.find((t) => t.value === asked)?.value ?? 'content';

  return (
    <>
      <OfflineBanner {...conn} />
      <RecordColumn offline={conn.offline}>
        <RecordHeader
          trail={trail}
          title={data.title}
          status={<FrozenLead />}
          type="Artifact"
          recordId={artifactId}
          summary={data.summary}
          chips={
            kind === undefined ? undefined : <Badge className="font-sans">{kindName(kind)}</Badge>
          }
          actions={
            <RecordMore
              title={data.title}
              recordId={artifactId}
              entries={moreEntries([moreActions(data)])}
            />
          }
        />
        <RecordTabs
          tabs={tabs}
          value={tab}
          onSelect={(next) => {
            void navigate({ search: { tab: next === 'content' ? undefined : next } });
          }}
        >
          {tab === 'content' && <ContentTab content={data.content} />}
          {tab === 'attached' && <AttachedTab refs={refs} />}
          {tab === 'details' && <DetailsTab artifact={data} projectLabel={projectLabel} />}
        </RecordTabs>
      </RecordColumn>
    </>
  );
}
