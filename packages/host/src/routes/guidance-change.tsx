import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import { isNotFound } from '../api/errors';
import { useDeclineChange } from '../api/guidance-mutations';
import { guidanceChangeHistoryQuery, guidanceChangeQuery } from '../api/guidance-queries';
import type { EngineChange } from '../api/guidance-queries';
import { projectsQuery } from '../api/shell-queries';
import { useLeaveMode } from '../components/decisions-walkthrough/sources';
import { ChangeCheck } from '../components/guidance-change-check';
import type { EditableRule } from '../components/guidance-change-check';
import { DeclineDialog } from '../components/guidance-change-decline';
import { ChangeFollows } from '../components/guidance-change-follows';
import { useAgentMessage } from '../components/guidance-change-send';
import { ChangeState, changeLog } from '../components/guidance-change-state';
import { ChangeWording } from '../components/guidance-change-wording';
import { GuidanceEditSheet } from '../components/guidance-edit-sheet';
import { GuidanceWalkthrough } from '../components/guidance-walkthrough';
import { OfflineBanner } from '../components/offline-banner';
import type { ActionMenuAction } from '../components/patterns/action-menu';
import type { FinalFocus } from '../components/patterns/opener';
import { RecordHeader } from '../components/patterns/record-header';
import type { TrailStep } from '../components/patterns/record-header';
import { RecordPending } from '../components/patterns/record-pending';
import { RecordTabs } from '../components/patterns/record-tabs';
import type { RecordTab } from '../components/patterns/record-tabs';
import { RecordMore, moreEntries } from '../components/record-head';
import { ActionButton, actionButtonVariants } from '../components/ui/action-button';
import { StateBadge } from '../components/ui/status-badge';
import { RecordColumn } from '../components/work-page';
import { copyText } from '../lib/clipboard';
import { connectivity, useBrowserOnline } from '../lib/connectivity';
import type { Connectivity } from '../lib/connectivity';
import {
  changeStanding,
  changeWord,
  editableDrafts,
  openGaps,
  reviewLabel,
} from '../lib/guidance-change';
import { REVIEW_ENTRY } from '../lib/guidance-review';
import { projectKeyOf } from '../lib/project-key';
import { SIDEBAR_BESIDE } from '../lib/project-sidebar';
import { changeIdOf, changeLink, changePath } from '../lib/record-url';
import { RETURN_TARGET_ATTRIBUTE } from '../lib/return-target';
import { STATE_MARKS } from '../lib/state-marks';
import { useChangeRules } from '../lib/use-change-rules';
import { useMarkOpened } from '../lib/use-mark-opened';
import { useMediaQuery } from '../lib/use-media-query';
import { markState, useOpenerPath } from '../lib/walkthrough-mark';
import { changeRoute } from '../router';
import type { ChangeSearch } from '../router';
import { NotFoundPage } from './not-found';

/** `/p/KEY/c1`: one guidance change. An address off the grammar is not found without a lookup. */
export function GuidanceChangePage() {
  const { key, seq } = changeRoute.useParams();
  const id = changeIdOf(key, seq);
  return id === undefined ? (
    <NotFoundPage projectKey={key.toUpperCase()}>
      No record at /p/{key}/c{seq}.
    </NotFoundPage>
  ) : (
    <ChangeRecord key={id} id={id} />
  );
}

function ChangeRecord({ id }: { id: string }) {
  const change = useQuery(guidanceChangeQuery(id));
  const conn = connectivity([change]);
  // A change waits on a ruling, which gives no words of its own.
  useMarkOpened(change.data === undefined ? undefined : { says: { reason: null }, subject: id }, [
    change,
  ]);
  if (isNotFound(change.error)) {
    return <NotFoundPage projectKey={projectKeyOf(id)}>No record {id}.</NotFoundPage>;
  }
  return (
    <>
      <OfflineBanner {...conn} />
      {change.data === undefined ? (
        <RecordPending unreachable={change.isError} />
      ) : (
        <ChangeBody change={change.data} conn={conn} />
      )}
    </>
  );
}

/** The page's tabs; Wording, the first, takes no parameter. */
type ChangeTab = 'wording' | NonNullable<ChangeSearch['tab']>;

/** The trail above a change: its project, then the project's Guidance; none from 1024, where the sidebar names both. */
const changeTrail = (project: string, title: string): TrailStep[] => [
  { label: title, to: { params: { key: project }, to: '/p/$key' } },
  { label: 'Guidance', to: { params: { key: project }, to: '/p/$key/guidance' } },
];

/** A tab's count, none for an empty tab. */
const some = (count: number) => (count === 0 ? {} : { count });

/** Which rule the edit sheet is on, and the control that takes focus back. */
type Editing = { rule: string; from: FinalFocus };

/**
 * Says a change's state once it moves while the page is open, as when a check
 * comes back: politely, and with no focus moved.
 */
function StandingNews({ word }: { word: string }) {
  const [first] = useState(word);
  const [moved, setMoved] = useState(false);
  if (!moved && word !== first) {
    setMoved(true);
  }
  return (
    <p role="status" className="sr-only">
      {moved && `Now: ${word}.`}
    </p>
  );
}

/**
 * A change's page: its state's card over what it does to each rule, its
 * checks, and the work that follows. The page reads and links; approving
 * happens only in the walkthrough, which `?mode=review` opens over it.
 */
function ChangeBody({ change, conn }: { change: EngineChange; conn: Connectivity }) {
  const { id, project_key: project } = change;
  const { mode, tab: asked } = changeRoute.useSearch();
  const navigate = useNavigate({ from: changeRoute.fullPath });
  const opener = useOpenerPath();
  const online = useBrowserOnline();
  const held = conn.offline || !online;
  const projects = useQuery(projectsQuery);
  const beside = useMediaQuery(SIDEBAR_BESIDE);
  const { reads, rules } = useChangeRules(change);
  const message = useAgentMessage(change);
  const standing = changeStanding(change);
  const gaps = openGaps(change).length;
  const past = standing === 'changed_since_check';
  const history = useQuery({
    ...guidanceChangeHistoryQuery(id),
    enabled: past || change.lifecycle !== 'open',
  });
  const log = changeLog(history.data);
  // Which check was the latest when the operator asked for the message: the next check answers the ask.
  const latest = change.checks[0]?.number ?? 0;
  const [askedAt, setAskedAt] = useState<number | null>(null);
  const [wantsBox, setWantsBox] = useState(false);
  const asking = askedAt === latest;
  const [editing, setEditing] = useState<Editing | null>(null);
  // The sheet keeps its rule while it closes.
  const [edited, setEdited] = useState<Editing | null>(null);
  // The revision on screen when the dialog opened, which is the one it declines.
  const [declining, setDeclining] = useState({ open: false, revision: change.revision });
  const declineChange = useDeclineChange();
  const leave = useLeaveMode();
  const more = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // A button in one tab's card can lead to another tab, and leaves with its own.
  const followed = useRef(false);
  const tab: ChangeTab = asked ?? 'wording';
  useEffect(() => {
    // The walkthrough holds focus until it has gone.
    if (followed.current && mode !== 'review') {
      followed.current = false;
      heading.current?.focus();
    }
    // A press that leads to another tab lands on it once the tab shows.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [tab, mode]);
  const show = (next: ChangeTab) => {
    void navigate({ search: { tab: next === 'wording' ? undefined : next } });
  };
  const follow = (next: ChangeTab) => {
    followed.current = next !== tab;
    show(next);
  };
  const wantMessage = () => {
    setAskedAt(latest);
    setWantsBox(true);
  };
  const handleFocused = useCallback(() => setWantsBox(false), []);
  // The message can be drawn long after it was asked for, as when the reads after a send back
  // fail. The ask ends once the operator moves on: a click, Tab, or focus that leaves a control
  // still on the page. When a control goes, the page moves its focus, and that ends nothing.
  useEffect(() => {
    if (!wantsBox || mode === 'review') {
      return undefined;
    }
    const onMove = (event: Event) => {
      const moved =
        event instanceof FocusEvent
          ? event.relatedTarget instanceof Element && event.relatedTarget.isConnected
          : !(event instanceof KeyboardEvent) || event.key === 'Tab';
      if (moved) {
        setWantsBox(false);
      }
    };
    const events = ['focusin', 'keydown', 'mousedown'] as const;
    for (const name of events) {
      document.addEventListener(name, onMove, true);
    }
    return () => {
      for (const name of events) {
        document.removeEventListener(name, onMove, true);
      }
    };
  }, [wantsBox, mode]);
  const asks = {
    asking,
    focused: wantsBox && mode !== 'review',
    onAsk: wantMessage,
    onFocused: handleFocused,
  };
  const askFromHeader = () => {
    wantMessage();
    if (tab !== 'wording') {
      show('wording');
    }
  };
  const editable: EditableRule[] = editableDrafts(change).map(({ rule }) => ({
    rule,
    title: rules.find((each) => each.draft.rule === rule)?.title ?? rule,
  }));
  const edit = (rule: string, from: FinalFocus) => {
    setEdited({ from, rule });
    setEditing({ from, rule });
  };
  const sending = asking || message.send.sent !== null;
  // The message is on the page wherever the change needs an agent, and Send with settings goes with it.
  const sends =
    standing === 'needs_check' ||
    (sending && (standing === 'being_checked' || (past && gaps === 0)));
  // The state the change moved to shows no message, so there is nothing left to give focus.
  if (wantsBox && standing !== 'awaiting_operator' && !sends) {
    setWantsBox(false);
  }

  const tabs: RecordTab<ChangeTab>[] = [
    { ...some(change.drafts.length), label: 'Wording', value: 'wording' },
    { label: 'Check', value: 'check' },
    { ...some(change.follow_ups.length), label: 'Work that follows', value: 'follows' },
  ];
  const edits: ActionMenuAction[] = editable.map(({ rule, title }) => ({
    disabled: held,
    key: `edit-${rule}`,
    kind: 'action',
    label: editable.length === 1 ? 'Edit the wording' : `Edit “${title}”`,
    onSelect: () => edit(rule, () => more.current),
  }));
  const copy: ActionMenuAction = {
    key: 'copy-link',
    kind: 'action',
    label: 'Copy link',
    onSelect: () => {
      void copyText(`${globalThis.location.origin}${changePath(id)}`, {
        copied: `Copied the link to ${id}`,
        failed: `Couldn't copy the link to ${id}.`,
      });
    },
  };
  const decline: ActionMenuAction = {
    destructive: true,
    disabled: held,
    key: 'decline',
    kind: 'action',
    label: 'Decline this change…',
    onSelect: () => setDeclining({ open: true, revision: change.revision }),
  };
  return (
    <>
      {mode === 'review' && (
        <GuidanceWalkthrough
          change={change}
          conn={conn}
          held={held}
          onSend={() => {
            wantMessage();
            if (tab === 'wording') {
              leave();
            } else {
              void navigate({ replace: true, search: {} });
            }
          }}
          onGaps={() => {
            followed.current = true;
            void navigate({ replace: true, search: { tab: 'check' } });
          }}
          onSentBack={() => {
            // The page may draw the message only after the walkthrough has gone, too late for the
            // focus its Close returns. Of the tabs, only Wording shows it for a change sent back.
            setWantsBox(tab === 'wording');
          }}
        />
      )}
      <StandingNews word={changeWord(change)} />
      <RecordColumn offline={conn.offline}>
        <RecordHeader
          trail={
            beside
              ? []
              : changeTrail(
                  project,
                  projects.data?.find((each) => each.id === project)?.title ?? project,
                )
          }
          title={change.title}
          status={<StateBadge mark={STATE_MARKS.change[standing]} label={changeWord(change)} />}
          type="Change"
          recordId={id}
          summary={change.reason}
          actions={
            <>
              {standing === 'awaiting_operator' && (
                <Link
                  {...changeLink(id)}
                  search={{ mode: 'review', tab: asked }}
                  state={markState({ entry: REVIEW_ENTRY, opener })}
                  className={actionButtonVariants({ size: 'header', variant: 'action' })}
                  {...{ [RETURN_TARGET_ATTRIBUTE]: REVIEW_ENTRY }}
                >
                  {reviewLabel(change.drafts.length)}
                </Link>
              )}
              {past && gaps === 0 && !sending && (
                <ActionButton
                  size="header"
                  onClick={askFromHeader}
                  {...{ [RETURN_TARGET_ATTRIBUTE]: REVIEW_ENTRY }}
                >
                  Send for a new check
                </ActionButton>
              )}
              <RecordMore
                title={change.title}
                recordId={id}
                triggerRef={more}
                entries={moreEntries([
                  edits,
                  sends
                    ? [
                        {
                          ...message.send.settings,
                          disabled: held || message.send.settings.disabled === true,
                        },
                      ]
                    : [],
                  [copy],
                  change.lifecycle === 'open' ? [decline] : [],
                ])}
              />
            </>
          }
        />
        <RecordTabs tabs={tabs} value={tab} onSelect={show}>
          {tab === 'wording' && (
            <>
              <h2 ref={heading} tabIndex={-1} className="sr-only">
                Wording
              </h2>
              <ChangeState
                change={change}
                log={log}
                message={message}
                {...asks}
                onReadCheck={() => follow('check')}
                held={held}
              />
              <ChangeWording
                change={change}
                rules={rules}
                reads={reads.map((read) => read.data)}
                read={past ? log.read : undefined}
              />
            </>
          )}
          {tab === 'check' && (
            <ChangeCheck
              change={change}
              rules={editable}
              message={message}
              ask={asks}
              onEdit={edit}
              onWording={() => follow('wording')}
              held={held}
              heading={heading}
            />
          )}
          {tab === 'follows' && <ChangeFollows change={change} held={held} heading={heading} />}
        </RecordTabs>
      </RecordColumn>
      {message.send.sheet}
      {edited !== null && (
        <GuidanceEditSheet
          projectKey={project}
          rule={edited.rule}
          change={id}
          open={editing !== null}
          onClose={() => setEditing(null)}
          finalFocus={edited.from}
        />
      )}
      <DeclineDialog
        change={change}
        open={declining.open}
        held={held}
        moved={change.revision !== declining.revision || change.lifecycle !== 'open'}
        finalFocus={() => more.current}
        onDecline={async (reason) => {
          await declineChange.mutateAsync({ id, reason, revision: declining.revision });
        }}
        onClose={() => setDeclining((was) => ({ ...was, open: false }))}
      />
    </>
  );
}
