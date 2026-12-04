import { logEvent } from './log-event';

/*
 * The morning pass's one announcement (ADR 0045's MMR-872 refinement). A new
 * brief is not a needs-you entry, so it is not one of the notifier's events:
 * the schedule hands the pass's projects here, which logs them and gives them
 * to each channel without waiting. Nothing here reaches back into the pass.
 */

/** A channel that can announce new briefs; it owns its own retries. */
export type BriefsChannel = {
  announceBriefs: (projects: readonly string[]) => Promise<void>;
};

export type BriefsAnnouncerOptions = {
  channels: readonly BriefsChannel[];
  log: (line: string) => void;
  /** The log lines' time. */
  wallNow: () => number;
};

/** The schedule's `announce`: synchronous, and it never throws. */
export function createBriefsAnnouncer(
  options: BriefsAnnouncerOptions,
): (projects: readonly string[]) => void {
  const { channels, log, wallNow } = options;
  const sink = { clock: wallNow, log };
  const send = async (channel: BriefsChannel, projects: readonly string[]) => {
    try {
      await channel.announceBriefs(projects);
    } catch {
      logEvent(sink, 'briefs_channel_fault', { count: projects.length });
    }
  };
  return (projects) => {
    logEvent(sink, 'briefs_event', { count: projects.length, projects: projects.join(',') });
    for (const channel of channels) {
      void send(channel, projects);
    }
  };
}
