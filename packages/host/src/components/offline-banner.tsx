import type { Connectivity } from '../lib/connectivity';
import { STATE_MARKS } from '../lib/state-marks';
import { ago } from '../lib/time';
import { NoticeBanner } from './patterns/notice-banner';
import { StateMark } from './ui/state-mark';

/**
 * The offline read, loudly marked (ADR 0013 §5): a persistent Notice banner
 * naming the one unreachable state and the last-sync time, after the Error
 * mark (the solid red diamond). Renders nothing
 * while the server answers. Its ground and hairline run past the routed page's
 * side insets to the screen's edges (`frame-bleed-mx-0`); its text keeps clear
 * of them.
 */
export function OfflineBanner({ offline, lastSync }: Connectivity) {
  if (!offline) {
    return null;
  }
  return (
    <NoticeBanner
      tone="error"
      className="sticky top-0 z-30 gap-2 py-1.5 backdrop-blur frame-bleed-mx-0"
    >
      <StateMark mark={STATE_MARKS.signal.error} className="mr-2 align-[-1px]" />
      Offline — last synced{' '}
      <span className="font-mono">{lastSync === null ? 'never' : ago(lastSync)}</span>
    </NoticeBanner>
  );
}
