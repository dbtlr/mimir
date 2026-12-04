import { describe, expect, test } from 'bun:test';

import { createBriefsAnnouncer } from './briefs-announcer';
import type { BriefsChannel } from './briefs-announcer';

/*
 * The morning pass's announcement (ADR 0045's MMR-872 refinement): one log
 * line and one hand-off to each channel, which never reaches back into the
 * pass, whatever the channel does.
 */

const NOW = Date.parse('2026-12-04T06:00:00.000Z');

function rig(channels: BriefsChannel[]) {
  const lines: string[] = [];
  const announce = createBriefsAnnouncer({
    channels,
    log: (line) => lines.push(line),
    wallNow: () => NOW,
  });
  return { announce, events: () => lines.map((line) => JSON.parse(line) as unknown) };
}

describe('announcing new briefs', () => {
  test('logs the projects once and hands them to every channel', () => {
    const sent: (readonly string[])[] = [];
    const channel: BriefsChannel = {
      announceBriefs: async (projects) => {
        sent.push(projects);
      },
    };
    const { announce, events } = rig([channel, channel]);
    announce(['MMR', 'OPS']);
    expect(sent).toEqual([
      ['MMR', 'OPS'],
      ['MMR', 'OPS'],
    ]);
    expect(events()).toEqual([
      { count: 2, event: 'briefs_event', projects: 'MMR,OPS', time: '2026-12-04T06:00:00.000Z' },
    ]);
  });

  test('a channel that rejects or throws is logged, and the next channel still gets the projects', async () => {
    const sent: (readonly string[])[] = [];
    const { announce, events } = rig([
      {
        announceBriefs: async () => {
          throw new Error('database is locked');
        },
      },
      {
        announceBriefs: () => {
          throw new Error('thrown at once');
        },
      },
      {
        announceBriefs: async (projects) => {
          sent.push(projects);
        },
      },
    ]);
    expect(() => {
      announce(['MMR']);
    }).not.toThrow();
    await Bun.sleep(0);
    expect(sent).toEqual([['MMR']]);
    expect(events()).toEqual([
      expect.objectContaining({ event: 'briefs_event' }),
      { count: 1, event: 'briefs_channel_fault', time: '2026-12-04T06:00:00.000Z' },
      { count: 1, event: 'briefs_channel_fault', time: '2026-12-04T06:00:00.000Z' },
    ]);
  });
});
