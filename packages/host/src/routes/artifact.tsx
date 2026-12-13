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
import { MarginGroup, MarginRows, RecordMargin } from '../components/patterns/record-margin';
import { RecordPending } from '../components/patterns/record-pending';
import { RecordTabs } from '../components/patterns/record-tabs';
import type { RecordTab } from '../components/patterns/record-tabs';
import { RecordMore, moreEntries } from '../components/record-head';
import { FactTime } from '../components/task-page';
import { actionButtonVariants } from '../components/ui/action-button';
import { Badge } from '../components/ui/badge';
import { DownloadIcon, SnowflakeIcon } from '../components/ui/icons';
import { StatusWord } from '../components/ui/status-badge';
import { RecordColumn, RelationRow } from '../components/work-page';
import { sharedPathOf } from '../lib/ancestry';
import { attachedRefs, kindName, splitKindTags } from '../lib/artifacts';
import { copyText } from '../lib/clipboard';
import { cn } from '../lib/cn';
import { connectivity } from '../lib/connectivity';
import { useHolder } from '../lib/held-page';
import { projectKeyOf } from '../lib/project-key';
import { SIDEBAR_BESIDE } from '../lib/project-sidebar';
import { useRememberRecord } from '../lib/recent-records';
import { artifactIdOf, artifactPath, nodeLink } from '../lib/record-url';
import { useMediaQuery } from '../lib/use-media-query';
import { artifactRoute } from '../router';
import { NotFoundPage } from './not-found';

/**
 * `/p/$key/a$seq` — an artifact's own page (ADR 0013, v0.23 refinement;
 * MMR-452), on the record patterns (MMR-815): the record header over three
 * tabs in the one page column. Content, the default, is the frozen body;
 * Attached to lists the records it is attached to, hidden with none; Details
 * holds its facts. From 1024 (MMR-979) the tabs give way to one reading
 * page: the body beside a margin holding Attached to and Details, with
 * Download .md out of More as a visible outline. The trail runs through the
 * work the artifact reads under, and the sidebar rings the container that
 * ends it; from 1024 the ring alone shows it, with no trail (MMR-980). A suffix off the artifact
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

/** The frozen body as a markdown file named for the artifact. */
const markdownHref = (content: string) =>
  `data:text/markdown;charset=utf-8,${encodeURIComponent(content)}`;

/**
 * Download .md as the header's visible outline beside More (from 1024,
 * MMR-979): the page outline with the download glyph, 36 tall.
 */
function DownloadLink({ artifact, content }: { artifact: ArtifactRecord; content: string }) {
  return (
    <a
      href={markdownHref(content)}
      download={`${artifact.id}.md`}
      className={cn(
        actionButtonVariants({ size: 'header', variant: 'pageOutline' }),
        'no-underline',
      )}
    >
      <DownloadIcon className="size-4 md:size-4" />
      Download .md
    </a>
  );
}

/**
 * More: Copy link, and the frozen body as a markdown download unless the
 * header already offers it (`download: false`, from 1024).
 */
function moreActions(artifact: ArtifactRecord, download: boolean): ActionMenuAction[] {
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
  if (artifact.content === undefined || !download) {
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
        <a href={markdownHref(artifact.content)} download={`${artifact.id}.md`} />
      ),
    },
  ];
}

/** Whether the artifact has a body to read; trimmed only to test, so a body opening on an indented code block keeps its indent. */
const hasBody = (content: string | undefined): content is string =>
  content !== undefined && content.trim() !== '';

/** What stands in a missing body's place. */
const NO_CONTENT = 'No content.';

/** Content: the frozen body at the prose measure, its headings stepped down on a phone. */
function ContentTab({ content }: { content: string | undefined }) {
  if (!hasBody(content)) {
    return <p className="text-body text-ink">{NO_CONTENT}</p>;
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

/**
 * The desktop reader (from 1024, MMR-979): no tabs, a hairline under the
 * header, then the body in Reading prose on the margin grid's 600 measure,
 * and beside it the margin's Attached to (hidden with none) and Details.
 */
function ArtifactReader({
  artifact,
  refs,
}: {
  artifact: ArtifactRecord;
  refs: readonly NodeRef[];
}) {
  const { kind, rest: tags } = splitKindTags(artifact.tags);
  return (
    <div className="mt-6 border-t border-line pt-6">
      <RecordMargin
        label="About this artifact"
        margin={
          <>
            {refs.length > 0 && (
              <MarginGroup title="Attached to" count={refs.length}>
                <MarginRows>
                  {refs.map((ref) => (
                    <RelationRow key={ref.id} refNode={ref} margin />
                  ))}
                </MarginRows>
              </MarginGroup>
            )}
            <MarginGroup title="Details">
              <Facts layout="margin">
                {kind !== undefined && <Fact label="Kind">{kindName(kind)}</Fact>}
                <Fact label="Frozen">
                  <FactTime at={artifact.createdAt} />
                </Fact>
                {tags.length > 0 && <Fact label="Tags">{tagChips(tags)}</Fact>}
              </Facts>
            </MarginGroup>
          </>
        }
      >
        {hasBody(artifact.content) ? (
          <MarkdownBody images size="reading">
            {artifact.content}
          </MarkdownBody>
        ) : (
          <p className="m-0 text-base leading-[1.5625rem] text-ink">{NO_CONTENT}</p>
        )}
      </RecordMargin>
    </div>
  );
}

/** The tags left once the kind is lifted out, each a sans chip. */
function tagChips(tags: readonly string[]) {
  return (
    <span className="flex min-w-0 flex-wrap gap-1">
      {tags.map((tag) => (
        // A long tag wraps inside the margin's value track rather than push the page sideways.
        <Badge
          key={tag}
          className="max-w-full font-sans whitespace-normal [overflow-wrap:anywhere]"
        >
          {tag}
        </Badge>
      ))}
    </span>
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
      {tags.length > 0 && <Fact label="Tags">{tagChips(tags)}</Fact>}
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
  // From 1024 the artifact reads as one page beside its margin (MMR-979).
  const desktop = useMediaQuery(SIDEBAR_BESIDE);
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
          margin={desktop}
          title={data.title}
          status={<FrozenLead />}
          type="Artifact"
          recordId={artifactId}
          summary={data.summary}
          chips={
            kind === undefined ? undefined : <Badge className="font-sans">{kindName(kind)}</Badge>
          }
          actions={
            <>
              {desktop && data.content !== undefined && (
                <DownloadLink artifact={data} content={data.content} />
              )}
              <RecordMore
                title={data.title}
                recordId={artifactId}
                entries={moreEntries([moreActions(data, !desktop)])}
              />
            </>
          }
        />
        {desktop ? (
          <ArtifactReader artifact={data} refs={refs} />
        ) : (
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
        )}
      </RecordColumn>
    </>
  );
}
