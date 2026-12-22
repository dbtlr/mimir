import type { StatusWord } from '@mimir/contract';
import type { ReactNode } from 'react';

import { RecordHeader } from '../components/patterns/record-header';
import type { TrailStep } from '../components/patterns/record-header';
import { RunStrip } from '../components/patterns/run-strip';
import type { RunStripMembers, RunStripTime } from '../components/patterns/run-strip';
import { RecordMore } from '../components/record-head';
import { ActionButton } from '../components/ui/action-button';
import { StateBadge } from '../components/ui/status-badge';
import { nodeLink } from '../lib/record-url';
import { STATE_MARKS, statusMark } from '../lib/state-marks';
import type { DeliveryState } from '../lib/state-marks';
import { STATUS_META } from '../lib/status';
import { Section } from './section';

/*
 * The run strip in a delivery's record header,
 * in the states its build notes name: running, paused, stopped on the
 * operator and on others, past its budget, with no budget, landed, and with
 * no members.
 */

const TRAIL: TrailStep[] = [
  { key: 'MMR', label: 'Mimir', to: { params: { key: 'MMR' }, to: '/p/$key' } },
  { key: 'MMR-356', label: 'Maintenance & releases', to: nodeLink('MMR-356') },
  { key: 'MMR-717', label: 'Seed triage fixes, November 2026', to: nodeLink('MMR-717') },
];

const noop = () => {};

function segments(counts: readonly [StatusWord, number][]): RunStripMembers['segments'] {
  return counts.map(([status, count]) => ({
    count,
    key: status,
    label: STATUS_META[status].label.toLowerCase(),
    mark: statusMark(status),
  }));
}

const RUNNING: RunStripMembers = {
  figure: '6 of 15',
  segments: segments([
    ['done', 6],
    ['staged', 3],
    ['under_review', 1],
    ['in_progress', 1],
    ['ready', 4],
  ]),
  words: 'done',
};

const time = (
  share: number,
  state: DeliveryState,
  rest: Omit<RunStripTime, 'bar'>,
): RunStripTime => ({
  ...rest,
  bar: { family: STATE_MARKS.delivery[state].family, share },
});

/** A delivery's status line lead: its state's mark and word. */
const lead = (state: DeliveryState, word: string) => (
  <StateBadge mark={STATE_MARKS.delivery[state]} label={word} />
);

/** One delivery header on the page surface, as its page shows it. */
function Sample({
  label,
  status,
  main,
  strip,
}: {
  label: string;
  status: ReactNode;
  main?: string;
  strip: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-line bg-well-900 p-4 max-md:px-3.5">
      <span className="font-mono text-mono-id text-ink-dim">{label}</span>
      <RecordHeader
        trail={TRAIL}
        title="Build run: seed triage fixes"
        status={status}
        type="Delivery"
        recordId="MMR-d4"
        strip={strip}
        actions={
          <>
            {main !== undefined && <ActionButton size="header">{main}</ActionButton>}
            <RecordMore
              title="Build run: seed triage fixes"
              recordId="MMR-d4"
              entries={[{ key: 'copy', kind: 'action', label: 'Copy link', onSelect: noop }]}
            />
          </>
        }
      />
    </div>
  );
}

export function RunStripKit() {
  return (
    <Section title="Run strip">
      <Sample
        label="running"
        status={lead('running', 'Running')}
        strip={
          <RunStrip
            time={time(38 / 240, 'running', {
              aside: 'Started 13:02',
              figure: '38 min',
              words: 'of 4 h',
            })}
            members={RUNNING}
          />
        }
      />
      <Sample
        label="paused · Resume"
        status={lead('paused', 'Paused')}
        main="Resume"
        strip={
          <RunStrip
            time={time(70 / 240, 'paused', {
              aside: 'Started 13:02',
              figure: '1 h 10 min',
              words: 'of 4 h, paused',
            })}
            members={{
              figure: '7 of 15',
              segments: segments([
                ['done', 7],
                ['staged', 4],
                ['ready', 4],
              ]),
              words: 'done',
            }}
          />
        }
      />
      <Sample
        label="stopped · Clear stop"
        status={lead('stopped', 'Stopped')}
        main="Clear stop"
        strip={
          <RunStrip
            time={time(130 / 240, 'stopped', {
              aside: 'Started 13:02',
              figure: '2 h 10 min',
              words: 'of 4 h, stopped',
            })}
            members={RUNNING}
          />
        }
      />
      <Sample
        label="stopped on others · Clear stop"
        status={lead('waiting-on-others', 'Waiting on others')}
        main="Clear stop"
        strip={
          <RunStrip
            time={time(130 / 240, 'waiting-on-others', {
              aside: 'Started 13:02',
              figure: '2 h 10 min',
              words: 'of 4 h, waiting on others',
            })}
            members={RUNNING}
          />
        }
      />
      <Sample
        label="past its budget"
        status={lead('running', 'Running')}
        strip={
          <RunStrip
            time={time(1, 'running', {
              aside: 'Started 09:40',
              figure: '4 h 20 min',
              words: 'of 4 h, 20 min over',
            })}
            members={RUNNING}
          />
        }
      />
      <Sample
        label="no time budget"
        status={lead('running', 'Running')}
        strip={
          <RunStrip
            time={{ aside: 'Started 13:02', figure: '38 min', words: 'elapsed, no time budget' }}
            members={RUNNING}
          />
        }
      />
      <Sample
        label="landed"
        status={lead('landed', 'Landed')}
        strip={
          <RunStrip
            time={time(192 / 240, 'landed', {
              aside: 'Landed 16:14',
              figure: '3 h 12 min',
              words: 'of 4 h',
            })}
            members={{ figure: '15 of 15', segments: segments([['done', 15]]), words: 'done' }}
          />
        }
      />
      <Sample
        label="agreed · no members yet"
        status={lead('agreed', 'Agreed')}
        strip={
          <RunStrip
            time={time(0, 'agreed', { aside: '4 h budget', figure: 'Not started' })}
            members={{ figure: 'No tasks', segments: [], words: 'in this run yet' }}
          />
        }
      />
    </Section>
  );
}
