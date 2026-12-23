import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';

import { toast } from '../components/patterns/notice';
import { announceWake } from '../components/t3-wake-answers';
import { UnblockedNotice } from '../components/unblocked-notice';
import { wakeT3 } from './fns/deliveries';
import type { T3WakeInput, T3WakeState } from './fns/deliveries';
import { t3OriginQuery, useConnectT3 } from './t3-queries';

/** The task a wake was for, when it followed a cleared block rather than a delivery's write. */
const taskOf = (wake: T3WakeState): string | undefined =>
  'retry' in wake && wake.retry.action === 'unblock' ? wake.retry.task : undefined;

/**
 * A wake's toasts, wired to the console: Retry, Reconnect T3, and the
 * Connections page. `unblocked` names the task whose block the write cleared,
 * which the toast then says first; a Retry names it from its own input.
 */
export function useWakeAnnouncer(): (wake: T3WakeState, unblocked?: string) => void {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const connect = useConnectT3((answer) => {
    toast.error(
      answer.state === 'misconfigured'
        ? `T3 is not set up: ${answer.setting} is ${answer.problem}.`
        : 'T3 could not be reached to reconnect.',
    );
  });
  const retryWake = useMutation({
    mutationFn: (input: T3WakeInput) => wakeT3({ data: input }),
    onError: (err: Error) => toast.error(err.message),
    onSuccess: (wake, input) => {
      announce(wake, taskOf(wake) ?? (input.action === 'unblock' ? input.task : undefined));
    },
  });
  function announce(wake: T3WakeState, unblocked?: string) {
    if (unblocked !== undefined && (wake.state === 'sent' || wake.state === 'skipped')) {
      toast.success(
        <UnblockedNotice id={unblocked}>
          {wake.state === 'sent' ? ', and its agent was told.' : '.'}
        </UnblockedNotice>,
      );
      return;
    }
    void tell(wake, unblocked);
  }
  /** Where T3 is, for the link only a refusal carries; nothing else asks. */
  async function originFor(wake: T3WakeState): Promise<string | null> {
    if (wake.state !== 'refused') {
      return null;
    }
    try {
      const { origin } = await qc.ensureQueryData(t3OriginQuery);
      return origin;
    } catch {
      return null;
    }
  }
  async function tell(wake: T3WakeState, unblocked: string | undefined) {
    const origin = await originFor(wake);
    announceWake(wake, {
      openConnections: () => {
        void navigate({ to: '/settings/connections' });
      },
      origin,
      reconnect: () => {
        connect.mutate();
      },
      retry: (input) => {
        retryWake.mutate(input);
      },
      ...(unblocked === undefined
        ? {}
        : { saved: (rest) => <UnblockedNotice id={unblocked}>. {rest}</UnblockedNotice> }),
    });
  }
  return announce;
}
