import type { EngineDelivery } from '@mimir/contract';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useLayoutEffect, useRef, useState } from 'react';

import {
  useDeliveryAbandon,
  useDeliveryPark,
  useDeliveryUnblock,
  useDeliveryUnpark,
} from '../api/delivery-mutations';
import { isNotFound } from '../api/errors';
import { treeQuery } from '../api/shell-queries';
import { deliveryJournalQuery, deliveryPageQuery } from '../api/view-queries';
import { DeliveryDecisions } from '../components/decisions-walkthrough';
import {
  DeliveryDetails,
  DeliveryJournal,
  DeliveryStrip,
  DeliveryTasks,
  DeliveryWork,
  journalCount,
} from '../components/delivery-page';
import type { DeliveryRead } from '../components/delivery-page';
import { DeliveryStatus } from '../components/delivery-status';
import { OfflineBanner } from '../components/offline-banner';
import type { ActionMenuAction } from '../components/patterns/action-menu';
import { Reason } from '../components/patterns/reason';
import { RecordHeader } from '../components/patterns/record-header';
import type { TrailStep } from '../components/patterns/record-header';
import { RecordPending } from '../components/patterns/record-pending';
import { RecordTabs } from '../components/patterns/record-tabs';
import type { RecordTab } from '../components/patterns/record-tabs';
import { RecordMore, moreEntries, recordTrail } from '../components/record-head';
import { ActionButton } from '../components/ui/action-button';
import { RecordColumn } from '../components/work-page';
import { copyText } from '../lib/clipboard';
import { connectivity } from '../lib/connectivity';
import { deliveryMainAction, runIsOver } from '../lib/delivery-run';
import { useHolder } from '../lib/held-page';
import { deliveryIdOf, deliveryPath, nodeLink } from '../lib/record-url';
import { useMarkOpened } from '../lib/use-mark-opened';
import { deliveryRoute } from '../router';
import { NotFoundPage } from './not-found';

/*
 * `/p/$key/d$seq` — a delivery's page: the record header with the run strip under its status line,
 * then Work, Tasks, Journal, and Details in the one page column. The status
 * line reads the hold when there is one, else the lifecycle; a hold's undoing
 * is the one main action, and More holds the rest.
 */

/** The tabs of a delivery's page, in their order. */
type DeliveryTab = 'work' | 'tasks' | 'journal' | 'details';

/** The tabs the page shows: Tasks only while the run has members. */
function deliveryTabs(read: DeliveryRead, journal: number): RecordTab<DeliveryTab>[] {
  return [
    { label: 'Work', value: 'work' },
    ...(read.members.length > 0
      ? [{ count: read.members.length, label: 'Tasks', value: 'tasks' as const }]
      : []),
    { count: journal, label: 'Journal', value: 'journal' },
    { label: 'Details', value: 'details' },
  ];
}

export function DeliveryPage() {
  const { key, seq } = deliveryRoute.useParams();
  const id = deliveryIdOf(key, seq);
  return id === undefined ? (
    <NotFoundPage projectKey={key}>No delivery at this address.</NotFoundPage>
  ) : (
    <DeliveryRecord key={id} id={id} />
  );
}

function DeliveryRecord({ id }: { id: string }) {
  const query = useQuery(deliveryPageQuery(id));
  const gone = isNotFound(query.error);
  useHolder(gone ? undefined : query.data?.phase.id);
  const projectKey = id.split('-')[0] ?? id;
  // The tree finds the phase's initiative for the trail; a miss only shortens it.
  const tree = useQuery({ ...treeQuery(projectKey), refetchInterval: false });
  const { mode, tab: asked } = deliveryRoute.useSearch();
  const navigate = useNavigate({ from: deliveryRoute.fullPath });
  // The Journal tab's own read joins the offline state once it has rows, so a
  // failed refresh reads its rows as stale; a first read that fails says so
  // in the tab instead (V816-2).
  const journal = useQuery({ ...deliveryJournalQuery(id), enabled: asked === 'journal' });
  const journalShown = asked === 'journal' && journal.data !== undefined;
  const conn = connectivity(journalShown ? [query, journal] : [query]);
  // The page marks its own stop, never the decisions its Work tab counts and its Journal folds into
  // the run's history. Their bundle is marked by its card's preview, the focus queue once each has
  // shown, and the walkthrough, which covers the page.
  useMarkOpened(
    query.data === undefined || mode === 'decisions'
      ? undefined
      : {
          says:
            query.data.delivery.hold === 'stopped'
              ? { reason: query.data.delivery.hold_reason }
              : {},
          subject: id,
        },
    [query],
  );
  const verbs = useDeliveryVerbs(query.data?.delivery, conn.offline);
  if (gone) {
    return <NotFoundPage projectKey={projectKey}>No record {id}.</NotFoundPage>;
  }
  if (!query.data) {
    return (
      <>
        <OfflineBanner {...conn} />
        <RecordPending unreachable={query.isError} />
      </>
    );
  }
  const read = query.data;
  const tabs = deliveryTabs(read, journalCount(read));
  const tab = tabs.find((t) => t.value === (asked ?? 'work'))?.value ?? 'work';
  const phaseStep: TrailStep = {
    key: read.phase.id,
    label: read.phase.title,
    to: nodeLink(read.phase.id),
  };
  return (
    <>
      <OfflineBanner {...conn} />
      {mode === 'decisions' && <DeliveryDecisions key={id} id={id} />}
      <RecordColumn offline={conn.offline}>
        <RecordHeader
          trail={[...recordTrail(projectKey, tree.data, read.phase.id), phaseStep]}
          title={read.delivery.title}
          status={<DeliveryStatus delivery={read.delivery} />}
          type="Delivery"
          recordId={id}
          strip={<DeliveryStrip read={read} />}
          actions={verbs.actions}
        />
        <RecordTabs
          tabs={tabs}
          value={tab}
          onSelect={(next) => {
            void navigate({ search: { tab: next === 'work' ? undefined : next } });
          }}
        >
          {tab === 'work' && <DeliveryWork read={read} offline={conn.offline} />}
          {tab === 'tasks' && <DeliveryTasks members={read.members} />}
          {tab === 'journal' && <DeliveryJournal delivery={read.delivery} />}
          {tab === 'details' && <DeliveryDetails delivery={read.delivery} />}
        </RecordTabs>
      </RecordColumn>
      {verbs.dialog}
    </>
  );
}

/**
 * The header's actions: Clear stop under a
 * stop and Resume under a pause, as the one solid button; then More, with
 * Pause… while the run moves, Copy link, and Abandon… behind the red hairline
 * until the run is over. Pause… and Abandon… ask for a reason first, in the
 * dialog the page renders outside the header.
 */
function useDeliveryVerbs(d: EngineDelivery | undefined, offline: boolean) {
  const unblock = useDeliveryUnblock();
  const unpark = useDeliveryUnpark();
  const park = useDeliveryPark();
  const abandon = useDeliveryAbandon();
  const [asking, setAsking] = useState<'pause' | 'abandon' | null>(null);
  // The dialog keeps its last verb while it closes, so its title holds.
  const [verb, setVerb] = useState<'pause' | 'abandon'>('pause');
  const more = useRef<HTMLButtonElement>(null);
  // Set before `mutate`, since the button only disables once TanStack re-renders.
  const inFlight = useRef(false);
  // The main action that ran last, which one it was, and whether its write was refused.
  const ran = useRef<HTMLButtonElement | null>(null);
  const ranAction = useRef<ReturnType<typeof deliveryMainAction>>(null);
  const refused = useRef(false);
  const pending = unblock.isPending || unpark.isPending || park.isPending || abandon.isPending;
  const disabled = offline || pending;
  const current = d === undefined ? null : deliveryMainAction(d);
  // Focus that fell to the page while the main action ran goes back to a control: to More
  // once the write lands and the button leaves the header (a cleared stop or a resumed run
  // has none), or to the button itself once a refused write can be retried (online, settled).
  useLayoutEffect(() => {
    const button = ran.current;
    if (button === null) {
      return;
    }
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (!button.isConnected) {
      if (lost) {
        more.current?.focus();
      }
      ran.current = null;
      refused.current = false;
    } else if (refused.current && !disabled) {
      // The refusal's read may have changed the action the button offers (a paused run
      // found stopped); focus goes back to it only while it still does what was asked.
      if (lost) {
        (current === ranAction.current ? button : more.current)?.focus();
      }
      ran.current = null;
      refused.current = false;
    }
  });
  if (d === undefined) {
    return { actions: null, dialog: null };
  }
  const main = deliveryMainAction(d);
  const over = runIsOver(d);
  const ask = (which: 'pause' | 'abandon'): ActionMenuAction => ({
    destructive: which === 'abandon',
    disabled,
    key: which,
    kind: 'action',
    label: which === 'pause' ? 'Pause…' : 'Abandon…',
    onSelect: () => {
      setVerb(which);
      setAsking(which);
    },
  });
  const copy: ActionMenuAction = {
    key: 'copy-link',
    kind: 'action',
    label: 'Copy link',
    onSelect: () => {
      void copyText(`${globalThis.location.origin}${deliveryPath(d.id)}`, {
        copied: `Copied the link to ${d.id}`,
        failed: `Couldn't copy the link to ${d.id}.`,
      });
    },
  };
  const actions = (
    <>
      {main !== null && (
        <ActionButton
          size="header"
          variant="action"
          disabled={disabled}
          onClick={(event) => {
            if (inFlight.current) {
              return;
            }
            inFlight.current = true;
            ran.current = event.currentTarget;
            ranAction.current = main;
            (main === 'clear-stop' ? unblock : unpark).mutate(
              { id: d.id },
              {
                onError: () => {
                  refused.current = true;
                },
                onSettled: () => {
                  inFlight.current = false;
                },
              },
            );
          }}
        >
          {main === 'clear-stop' ? 'Clear stop' : 'Resume'}
        </ActionButton>
      )}
      <RecordMore
        title={d.title}
        recordId={d.id}
        triggerRef={more}
        entries={moreEntries([
          !over && d.hold === 'none' ? [ask('pause')] : [],
          [copy],
          over ? [] : [ask('abandon')],
        ])}
      />
    </>
  );
  const dialog = (
    <Reason
      open={asking !== null}
      required
      commitDisabled={disabled}
      title={`${verb === 'pause' ? 'Pause' : 'Abandon'} ${d.id}`}
      finalFocus={() => more.current}
      onClose={() => {
        setAsking(null);
      }}
      commits={[
        {
          label: verb === 'pause' ? 'Pause delivery' : 'Abandon delivery',
          onCommit: async (reason) => {
            await (verb === 'pause' ? park : abandon).mutateAsync({ id: d.id, reason });
          },
          variant: verb === 'pause' ? 'outline' : 'destructiveOutline',
        },
      ]}
    />
  );
  return { actions, dialog };
}
