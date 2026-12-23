import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useRef, useState } from 'react';

import { isNotFound } from '../api/errors';
import {
  guidanceRuleHistoryQuery,
  guidanceRuleQuery,
  guidanceRulesQuery,
} from '../api/guidance-queries';
import type { EngineRule } from '../api/guidance-queries';
import { projectsQuery } from '../api/shell-queries';
import { GuidanceEditSheet } from '../components/guidance-edit-sheet';
import { GuidanceRetireSheet } from '../components/guidance-retire-sheet';
import {
  HoldingChangeBanner,
  NeverInForceBanner,
  RetiredBanner,
} from '../components/guidance-rule-banner';
import { RuleDetails } from '../components/guidance-rule-details';
import { RuleHistory, historyCount } from '../components/guidance-rule-history';
import { ruleTitle } from '../components/guidance-rule-words';
import { MarkdownBody } from '../components/markdown-body';
import { OfflineBanner } from '../components/offline-banner';
import type { ActionMenuAction } from '../components/patterns/action-menu';
import { RecordHeader } from '../components/patterns/record-header';
import { RecordPending } from '../components/patterns/record-pending';
import { RecordTabs } from '../components/patterns/record-tabs';
import type { RecordTab } from '../components/patterns/record-tabs';
import { RecordMore, moreEntries } from '../components/record-head';
import { ActionButton } from '../components/ui/action-button';
import { PencilIcon } from '../components/ui/icons';
import { Skeleton } from '../components/ui/skeleton';
import { StateBadge } from '../components/ui/status-badge';
import { RecordColumn } from '../components/work-page';
import { copyText } from '../lib/clipboard';
import { connectivity } from '../lib/connectivity';
import { RULE_KIND_WORD, RULE_STATE_WORD } from '../lib/guidance-list';
import { SIDEBAR_BESIDE } from '../lib/project-sidebar';
import { ruleIdOf, rulePath } from '../lib/record-url';
import { STATE_MARKS } from '../lib/state-marks';
import { useMediaQuery } from '../lib/use-media-query';
import { ruleRoute } from '../router';
import { NotFoundPage } from './not-found';

/** `/p/KEY/g7`: one guidance rule. An address off the grammar is not found without a lookup. */
export function GuidanceRulePage() {
  const { key, seq } = ruleRoute.useParams();
  const id = ruleIdOf(key, seq);
  return id === undefined ? (
    <NotFoundPage projectKey={key.toUpperCase()}>
      No record at /p/{key}/g{seq}.
    </NotFoundPage>
  ) : (
    <RuleRecord key={id} id={id} />
  );
}

type RuleTab = 'wording' | 'history' | 'details';

/** What an operator can do to the rule from its page: edit its text, and retire it. */
function editingOf(rule: EngineRule): { edit: string | undefined; retire: boolean } {
  // A change that retires the rule holds no wording of it to edit.
  if (rule.state === 'retired' || rule.draft?.action === 'retire') {
    return { edit: undefined, retire: false };
  }
  if (rule.draft != null) {
    return { edit: 'Edit the draft', retire: rule.version !== null };
  }
  return rule.version === null
    ? { edit: undefined, retire: false }
    : { edit: 'Edit wording', retire: true };
}

/** The Wording tab: what holds or ended the rule, then what it says now, or would say once approved. */
function Wording({ rule }: { rule: EngineRule }) {
  const text = rule.version?.wording ?? rule.draft?.wording;
  return (
    <div className="flex flex-col gap-6">
      {rule.held_by !== null && <HoldingChangeBanner change={rule.held_by} rule={rule.id} />}
      {rule.state === 'retired' && <RetiredBanner rule={rule} />}
      {rule.state === 'proposed' && rule.held_by === null && <NeverInForceBanner rule={rule} />}
      {text != null && <MarkdownBody size="reading">{text}</MarkdownBody>}
    </div>
  );
}

function RuleRecord({ id }: { id: string }) {
  const read = useQuery(guidanceRuleQuery(id));
  const history = useQuery(guidanceRuleHistoryQuery(id));
  const projects = useQuery(projectsQuery);
  const { tab: asked } = ruleRoute.useSearch();
  const navigate = useNavigate({ from: ruleRoute.fullPath });
  const [sheet, setSheet] = useState<'edit' | 'retire' | null>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const desktop = useMediaQuery(SIDEBAR_BESIDE);
  const project = id.slice(0, id.indexOf('-'));
  // A rule that is not in force reads without its text, so its title comes from the list.
  const listed = useQuery({
    ...guidanceRulesQuery(project, 'all'),
    enabled: read.data?.version === null && read.data.draft == null,
  });
  const conn = connectivity([read]);
  const { offline } = conn;
  if (isNotFound(read.error)) {
    return <NotFoundPage projectKey={project}>No record {id}.</NotFoundPage>;
  }
  if (read.data === undefined) {
    return (
      <>
        <OfflineBanner {...conn} />
        <RecordPending unreachable={read.isError} />
      </>
    );
  }

  const rule: EngineRule = {
    ...read.data,
    lineage: history.data?.lineage,
    retired_by: history.data?.retired_by,
    versions: history.data?.versions,
  };
  const { edit, retire } = editingOf(rule);
  const count = history.data && historyCount(history.data);
  const tabs: RecordTab<RuleTab>[] = [
    { label: 'Wording', value: 'wording' },
    // A rule that was never in force has no history to read.
    ...(rule.state === 'proposed' ? [] : [{ count, label: 'History', value: 'history' as const }]),
    ...(desktop ? [] : [{ label: 'Details', value: 'details' as const }]),
  ];
  const tab = tabs.find((each) => each.value === asked)?.value ?? 'wording';
  const retiring: ActionMenuAction[] = retire
    ? [
        {
          key: 'retire',
          kind: 'action',
          label: 'Retire this rule…',
          onSelect: () => {
            setSheet('retire');
          },
        },
      ]
    : [];
  const copying: ActionMenuAction[] = [
    {
      key: 'copy-link',
      kind: 'action',
      label: 'Copy link',
      onSelect: () =>
        void copyText(`${globalThis.location.origin}${rulePath(id)}`, {
          copied: `Copied the link to ${id}`,
          failed: `Couldn’t copy the link to ${id}.`,
        }),
    },
  ];
  const title = ruleTitle(
    rule,
    listed.data?.rules.find((each) => each.id === id),
  );
  const close = () => {
    setSheet(null);
  };

  return (
    <>
      <OfflineBanner {...conn} />
      <RecordColumn offline={offline}>
        <RecordHeader
          trail={[
            {
              key: project,
              label: projects.data?.find((each) => each.id === project)?.title ?? project,
              to: { params: { key: project }, to: '/p/$key' },
            },
            {
              key: 'guidance',
              label: 'Guidance',
              to: { params: { key: project }, to: '/p/$key/guidance' },
            },
          ]}
          margin={desktop}
          title={title}
          status={
            <StateBadge mark={STATE_MARKS.rule[rule.state]} label={RULE_STATE_WORD[rule.state]} />
          }
          type={RULE_KIND_WORD[rule.kind]}
          recordId={rule.version === null ? id : `${id} v${String(rule.version.version)}`}
          actions={
            <>
              {edit !== undefined && (
                <ActionButton
                  ref={editButton}
                  size="header"
                  variant="pageOutline"
                  aria-haspopup="dialog"
                  className="gap-2"
                  onClick={() => {
                    setSheet('edit');
                  }}
                >
                  <PencilIcon className="size-4 md:size-4" />
                  {edit}
                </ActionButton>
              )}
              <RecordMore
                title={title}
                recordId={id}
                entries={moreEntries([retiring, copying])}
                triggerRef={more}
              />
            </>
          }
        />
        <RecordTabs
          tabs={tabs}
          value={tab}
          onSelect={(next) => {
            void navigate({ search: { tab: next === 'wording' ? undefined : next } });
          }}
          margin={
            desktop
              ? { groups: <RuleDetails rule={rule} layout="margin" />, label: 'About this rule' }
              : undefined
          }
        >
          {tab === 'wording' && <Wording rule={rule} />}
          {tab === 'history' && (
            <HistoryTab rule={rule} failed={history.isError} ready={history.data !== undefined} />
          )}
          {tab === 'details' && <RuleDetails rule={rule} layout="column" />}
        </RecordTabs>
      </RecordColumn>
      <GuidanceEditSheet
        projectKey={project}
        rule={id}
        open={sheet === 'edit'}
        onClose={close}
        // The button goes once the rule is retired or its change closes; More always stays.
        finalFocus={() => editButton.current ?? more.current}
      />
      <GuidanceRetireSheet
        projectKey={project}
        rule={rule}
        offline={offline}
        open={sheet === 'retire'}
        onClose={close}
        finalFocus={() => more.current}
      />
    </>
  );
}

function HistoryTab({
  rule,
  ready,
  failed,
}: {
  rule: EngineRule;
  ready: boolean;
  failed: boolean;
}) {
  if (ready) {
    return <RuleHistory rule={rule} />;
  }
  return failed ? (
    <p className="m-0 text-meta text-state-red">Couldn’t load this rule’s history.</p>
  ) : (
    <Skeleton className="h-40" />
  );
}
