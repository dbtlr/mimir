import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import type { ReactNode } from 'react';

import { useUnpairDevice } from '../api/device-mutations';
import { pairedDevicesQuery, pendingPairingsQuery } from '../api/device-queries';
import type { PairedDevice } from '../api/fns/devices';
import { OfflineBanner } from '../components/offline-banner';
import { DestructiveConfirm } from '../components/patterns/destructive-confirm';
import { SettingsPage } from '../components/settings-page';
import { actionButtonVariants, ActionButton } from '../components/ui/action-button';
import { Skeleton } from '../components/ui/skeleton';
import { StateMark } from '../components/ui/state-mark';
import { cn } from '../lib/cn';
import { connectivity } from '../lib/connectivity';
import { STATE_MARKS } from '../lib/state-marks';
import { absoluteTime, ago, calendarDate, until } from '../lib/time';

/**
 * `/settings/devices` — the clients that wait to pair with this host and the
 * ones paired with it (ADR 0038, MMR-585, MMR-733). Waiting requests are
 * read-only here: a request's code is stored hashed, so the operator decides on
 * `/pair` with the code the device shows. Unpairing asks first, in a Destructive confirm,
 * because the device loses access the moment it is confirmed.
 */

const ROW = 'flex flex-wrap items-center gap-x-4 gap-y-1.5 px-4 py-2.5 text-meta';

/**
 * A device row's shape while its list loads, in line Skeletons: the status
 * dot, then the device's name and its detail as 12px bars centred in the row's
 * 20px lines, on one line whose bars give way at a narrow width; and, for a
 * list whose rows end in an action, a 12px bar the width of its label in a
 * slot the action's height (28) at the row's end, inset as the label is.
 * Below `sm` that stand-in takes its own line under the bars, as a paired
 * device's Unpair does on a phone, so the row stands as tall as the one
 * that replaces it: 40, or 48 with the action (74 on a phone). A waiting
 * device with a long name, or the list's empty line, can still differ in
 * height when the data arrives.
 */
function LoadingRow({ title, action }: { title: string; action: boolean }) {
  return (
    <div role="status" className={ROW}>
      <span className="sr-only">Loading the {title.toLowerCase()} devices.</span>
      <span aria-hidden className="flex min-w-0 flex-1 items-center gap-x-4">
        <Skeleton variant="line" className="size-2.5 shrink-0" />
        <Skeleton variant="line" className="my-1 h-3 w-28 min-w-0 shrink" />
        <Skeleton variant="line" className="my-1 h-3 w-44 min-w-0 shrink" />
      </span>
      {action && (
        <span aria-hidden className="flex basis-full justify-end sm:ml-auto sm:basis-auto">
          <span className="flex h-7 items-center px-3">
            <Skeleton variant="line" className="h-3 w-10" />
          </span>
        </span>
      )}
    </div>
  );
}

/** A titled card holding a list or its empty line. */
function ListCard({
  title,
  empty,
  rows,
  pending,
  action = false,
}: {
  title: string;
  empty: string;
  rows: ReactNode[];
  pending: boolean;
  /** Whether each row ends in an action, which its loading row stands in for. */
  action?: boolean;
}) {
  return (
    <section
      aria-label={title}
      className="overflow-hidden rounded-xl border border-line bg-well-850"
    >
      <h2 className="microlabel border-b border-line bg-well-950 px-4 py-2.5 text-ink-dim">
        {title}
      </h2>
      {pending && <LoadingRow title={title} action={action} />}
      {!pending && rows.length === 0 && <p className="px-4 py-4 text-xs text-ink-dim">{empty}</p>}
      {rows.length > 0 && <ul className="divide-y divide-line">{rows}</ul>}
    </section>
  );
}

/** A paired device, with Unpair asking through a Destructive confirm. */
function PairedRow({ device }: { device: PairedDevice }) {
  const [confirming, setConfirming] = useState(false);
  const unpair = useUnpairDevice();
  return (
    <li className={ROW}>
      <StateMark
        mark={device.last_used_at === null ? STATE_MARKS.signal.unused : STATE_MARKS.signal.success}
      />
      <span className="min-w-0 truncate font-mono text-ink-bright">{device.device}</span>
      <span className="text-ink-dim" title={absoluteTime(device.created_at)}>
        paired {calendarDate(device.created_at)} ·{' '}
        {device.last_used_at === null ? 'never used' : `used ${ago(device.last_used_at)}`}
      </span>
      <div className="ml-auto flex items-center gap-2">
        <ActionButton
          size="sm"
          variant="destructiveOutline"
          onClick={() => {
            setConfirming(true);
          }}
        >
          Unpair
        </ActionButton>
      </div>
      <DestructiveConfirm
        open={confirming}
        onClose={() => {
          setConfirming(false);
        }}
        title={`Unpair ${device.device}?`}
        commitLabel={`Unpair ${device.device}`}
        // A refusal is toasted by the mutation; the dialog closes either way, as the old swap did.
        onConfirm={async () => {
          try {
            await unpair.mutateAsync(device.device);
          } catch {
            // Toasted by the mutation.
          }
        }}
      >
        Its token stops working now, and any waiting request is discarded.
      </DestructiveConfirm>
    </li>
  );
}

export function DevicesPage() {
  const pending = useQuery(pendingPairingsQuery);
  const paired = useQuery(pairedDevicesQuery);
  const conn = connectivity([pending, paired]);

  return (
    <>
      <OfflineBanner {...conn} />
      <SettingsPage
        title="Devices"
        subtitle="Clients paired with this host"
        actions={
          <Link
            to="/pair"
            className={cn(actionButtonVariants({ variant: 'pageOutline' }), 'max-md:min-h-11')}
          >
            Enter a code
          </Link>
        }
      >
        <ListCard
          title="Waiting"
          empty="No devices are waiting."
          pending={pending.isPending}
          rows={(pending.data ?? []).map((request) => (
            <li key={request.device} className={ROW}>
              <StateMark mark={STATE_MARKS.signal.pairing} />
              <span className="min-w-0 truncate font-mono text-ink-bright">{request.device}</span>
              <span className="text-ink-dim">filed {ago(request.created_at)}</span>
              <span className="text-ink-dim">expires {until(request.expires_at)}</span>
            </li>
          ))}
        />

        <ListCard
          title="Paired"
          empty="No devices are paired."
          pending={paired.isPending}
          action
          rows={(paired.data ?? []).map((device) => (
            <PairedRow key={device.device} device={device} />
          ))}
        />
      </SettingsPage>
    </>
  );
}
