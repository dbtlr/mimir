import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';

import { useRevokeAccessGrant } from '../api/access-grant-mutations';
import { accessGrantsQuery } from '../api/access-grant-queries';
import { isNotFound, refusedByHost } from '../api/errors';
import type { ListedGrant } from '../api/fns/access-grants';
import { Mono } from '../components/mono';
import { NewGrantSheet } from '../components/new-grant-sheet';
import { OfflineBanner } from '../components/offline-banner';
import { DestructiveConfirm } from '../components/patterns/destructive-confirm';
import { ROW_TARGET, useLeaveFocus } from '../components/patterns/leave-focus';
import { SETTINGS_CARD, SettingsPage, SettingsUnread } from '../components/settings-page';
import { ActionButton } from '../components/ui/action-button';
import { Skeleton } from '../components/ui/skeleton';
import { StateMark } from '../components/ui/state-mark';
import { grantLife, grantMark } from '../lib/access-grants';
import { cn } from '../lib/cn';
import { connectivity, unread, useBrowserOnline } from '../lib/connectivity';
import { PHONE_TOUCH_TARGET } from '../lib/touch-target';

/**
 * `/settings/access-grants` — the remote agents that reach this board with a
 * token: list them, create a grant, and revoke one. The token shows once, in the
 * sheet that creates its grant. Revoking asks first, in a Destructive confirm,
 * because the agent loses access the moment it is confirmed.
 */

/** Its mark, then its name and two lines of detail, then its action, centred on all three. */
const ROW =
  'grid grid-cols-[1rem_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-0.5 px-4 py-3 md:py-2.5';
/** On the 20 line of the row's first text, whatever the row's height. */
const ROW_MARK = 'mt-[5px] self-start justify-self-center';
const ROW_LINE = 'col-start-2 text-meta leading-5 text-pretty text-ink-dim';
const ROW_ACTION = 'col-start-3 row-span-3 row-start-1 ml-2';

const LEVEL: Record<ListedGrant['access'], string> = {
  manage: 'Manage',
  read: 'Read',
  write: 'Write',
};

/** A grant row's shape while the list loads, in line Skeletons at its lines' heights. */
function LoadingRow() {
  return (
    <div className={SETTINGS_CARD}>
      <div role="status" className={ROW}>
        <span className="sr-only">Loading the access grants.</span>
        <Skeleton variant="line" className={cn('size-2.5', ROW_MARK)} />
        <Skeleton variant="line" className="my-1 h-3 w-28 max-w-full" />
        <Skeleton variant="line" className="col-start-2 my-1 h-3 w-36 max-w-full" />
        <Skeleton variant="line" className="col-start-2 my-1 h-3 w-48 max-w-full" />
        <span aria-hidden className={cn('flex h-11 items-center px-3 md:h-8', ROW_ACTION)}>
          <Skeleton variant="line" className="h-3 w-12" />
        </span>
      </div>
    </div>
  );
}

/** The projects a grant reaches, their keys in mono. */
function Projects({ grant }: { grant: ListedGrant }) {
  if (grant.access === 'manage') {
    return 'every project';
  }
  return grant.projects.map((key, index) => (
    <span key={key}>
      {index > 0 && ', '}
      <Mono>{key}</Mono>
    </span>
  ));
}

function GrantRow({ grant, zone }: { grant: ListedGrant; zone: string }) {
  const row = useRef<HTMLLIElement>(null);
  useLeaveFocus(row);
  const [asking, setAsking] = useState(false);
  const { expired, first, second } = grantLife(grant, zone);
  return (
    <li ref={row} data-row-id={grant.name} className={ROW}>
      <StateMark mark={grantMark(grant)} className={ROW_MARK} />
      <span
        {...{ [ROW_TARGET]: '' }}
        tabIndex={-1}
        className={cn(
          'rounded-sm font-mono text-label leading-5 font-semibold wrap-anywhere [font-size-adjust:var(--mono-adjust)] focus-visible:outline-2 focus-visible:outline-accent',
          expired ? 'text-ink-dim' : 'text-ink-bright',
        )}
      >
        {grant.name}
      </span>
      <span className={ROW_LINE}>
        <span className={cn('font-medium', !expired && 'text-ink-bright')}>
          {LEVEL[grant.access]}
        </span>{' '}
        <Projects grant={grant} />
      </span>
      <span className={ROW_LINE}>
        {expired && <span className="font-semibold text-ink-bright">Expired </span>}
        {first} <span className="whitespace-nowrap">{second}</span>
      </span>
      <div className={ROW_ACTION}>
        <ActionButton
          variant="destructiveOutline"
          className={PHONE_TOUCH_TARGET}
          aria-label={`Revoke ${grant.name}`}
          onClick={() => {
            setAsking(true);
          }}
        >
          Revoke
        </ActionButton>
      </div>
      <RevokeConfirm
        grant={grant}
        expiredOn={expired ? first : undefined}
        open={asking}
        onClose={() => {
          setAsking(false);
        }}
      />
    </li>
  );
}

/** Why a revoke did not land: the host's reason, or that nothing says whether it did. */
const revokeFailure = (error: unknown, name: string): string =>
  refusedByHost(error)
    ? `Not revoked: ${error.message.replace(/\.$/, '')}.`
    : `The host didn’t confirm it, so ${name} may still have access. Try again.`;

function RevokeConfirm({
  grant,
  expiredOn,
  open,
  onClose,
}: {
  grant: ListedGrant;
  /** The day an expired grant's token stopped, as a sentence's end: "18 December." */
  expiredOn: string | undefined;
  open: boolean;
  onClose: () => void;
}) {
  const online = useBrowserOnline();
  const revoke = useRevokeAccessGrant();
  const name = <Mono>{grant.name}</Mono>;
  const failed = revoke.error === null ? undefined : revokeFailure(revoke.error, grant.name);
  return (
    <DestructiveConfirm
      open={open}
      onClose={() => {
        revoke.reset();
        onClose();
      }}
      roomy
      title={<>Revoke {name}?</>}
      commitLabel={
        <>
          <span>Revoke</span>{' '}
          {/* Shortened so Cancel stays on its row at 390; the title above has the whole name. */}
          <span className="max-w-32 min-w-0 truncate font-mono [font-size-adjust:var(--mono-adjust)]">
            {grant.name}
          </span>
        </>
      }
      commitDisabled={!online}
      notice={online ? failed : 'You’re offline. Reconnect to revoke it.'}
      onConfirm={async () => {
        try {
          await revoke.mutateAsync(grant.name);
        } catch (error) {
          // Another client revoked it first: what was asked for already holds.
          if (!isNotFound(error)) {
            throw error;
          }
        }
      }}
    >
      {expiredOn === undefined
        ? 'Its token stops working now, even in the middle of a session. What it changed stays in history. To give this agent access again, create a grant with a new name.'
        : `Its token stopped working on ${expiredOn} Revoking takes it off this list. What it changed stays in history, and its name can’t be used again.`}
    </DestructiveConfirm>
  );
}

/** The list, or what stands in its place. */
function GrantList({
  grants,
  failed,
  onRetry,
}: {
  grants: ListedGrant[] | undefined;
  failed: boolean;
  onRetry: () => void;
}) {
  if (grants === undefined) {
    return failed ? (
      <SettingsUnread onRetry={onRetry}>The access grants couldn’t be loaded.</SettingsUnread>
    ) : (
      <LoadingRow />
    );
  }
  if (grants.length === 0) {
    return <p className="mt-4.5 text-body text-ink">No remote agent has access.</p>;
  }
  const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  return (
    <ul className={SETTINGS_CARD}>
      {grants.map((grant) => (
        <GrantRow key={grant.name} grant={grant} zone={zone} />
      ))}
    </ul>
  );
}

export function AccessGrantsPage() {
  const grants = useQuery(accessGrantsQuery);
  const [creating, setCreating] = useState(false);
  return (
    <>
      <OfflineBanner {...connectivity([grants])} />
      <SettingsPage
        rows
        title="Access grants"
        subtitle="Remote agents that reach this board with a token"
        actions={
          <ActionButton
            variant="pageOutline"
            className={PHONE_TOUCH_TARGET}
            onClick={() => {
              setCreating(true);
            }}
          >
            New grant
          </ActionButton>
        }
      >
        <GrantList
          grants={grants.data}
          failed={unread(grants)}
          onRetry={() => void grants.refetch()}
        />
      </SettingsPage>
      <NewGrantSheet
        open={creating}
        onClose={() => {
          setCreating(false);
        }}
      />
    </>
  );
}
