import { useState } from 'react';

import { MarkKey, MarkedWording } from '../components/marked-wording';
import { FormField, FormProseEditor, FormSheet } from '../components/patterns/form-sheet';
import { Reason } from '../components/patterns/reason';
import { BannerText, StateBanner } from '../components/patterns/state-banner';
import { StepRail } from '../components/patterns/step-rail';
import {
  Walkthrough,
  WalkthroughBar,
  WalkthroughBarLine,
  WalkthroughBody,
  WalkthroughHeading,
  WalkthroughNext,
  WalkthroughRow,
} from '../components/patterns/walkthrough';
import { ActionButton } from '../components/ui/action-button';
import { StateMark } from '../components/ui/state-mark';
import { STATE_MARKS } from '../lib/state-marks';
import { Sample, Section } from './section';

/*
 * What guidance adds to the kit: the changed-word marks (DESIGN.md, Changed
 * words) and the pattern options its pages take.
 */

const IN_FORCE =
  'Keep work rules in the Engine and its core implementation. The CLI, MCP tools and console can offer different views, but the same action must produce the same result and refusals. A direct client write to a hosted store would bypass the host’s checks. Each store has one owner, either a local installation or a host. Only the host opens PostgreSQL within Mimir.';
const CHECKED = IN_FORCE.replace('a hosted store', 'a store').replace(
  'either a local installation or a host. Only the host opens PostgreSQL within Mimir.',
  'the host that runs it. Within Mimir, only the host opens SQLite or PostgreSQL. The CLI and its stdio MCP server are clients. They never open or create a store, and they refuse when they have no host to reach.',
);
const PROPOSED = CHECKED.replace('refuse when', 'wait when');
// Fenced code stays dark in both themes, so its marks need a ground of their own checked.
const COMMAND = '```sh\nmimir import --dry-run store.json\n```';
const COMMAND_CHECKED = '```sh\nmimir import --preview store.json\n```';
const COMMAND_PROPOSED = '```sh\nmimir import --preview store.json --quiet\n```';

export function GuidanceKit() {
  return (
    <Section title="Guidance">
      <Sample label="changed words · the text in force, the proposed one, and both in one">
        <div data-kit="marks" className="flex w-full max-w-[600px] flex-col gap-4">
          <MarkKey marks={['added', 'removed', 'late']} />
          <MarkedWording against={PROPOSED} show="removed" cut>
            {IN_FORCE}
          </MarkedWording>
          <MarkedWording against={IN_FORCE} checked={CHECKED} show="added">
            {PROPOSED}
          </MarkedWording>
          <MarkedWording against={IN_FORCE} show="both" cut>
            {CHECKED}
          </MarkedWording>
          <MarkedWording against={COMMAND} checked={COMMAND_CHECKED} show="both">
            {COMMAND_PROPOSED}
          </MarkedWording>
        </div>
      </Sample>
      <Sample label="state banner · warning tone">
        <div className="w-full">
          <StateBanner
            title="Changed after its check"
            tone="warning"
            dot={<StateMark mark={STATE_MARKS.change.changed_since_check} />}
            age="Edited 15:02"
          >
            <BannerText>You can approve once the new wording is checked.</BannerText>
          </StateBanner>
        </div>
      </Sample>
      <RoomyReasonSample />
      <WhatChangedSample />
      <NoBackSample />
    </Section>
  );
}

function RoomyReasonSample() {
  const [open, setOpen] = useState(false);
  return (
    <Sample label="reason · roomy, for a thumb">
      <ActionButton variant="outline" onClick={() => setOpen(true)}>
        Send the change back…
      </ActionButton>
      <Reason
        open={open}
        onClose={() => setOpen(false)}
        title="Send this change back?"
        description="Both drafts stay open for more work. The change needs a new check before it returns to you."
        label="What needs to change"
        required
        roomy
        commits={[{ label: 'Send back', onCommit: () => undefined }]}
      />
    </Sample>
  );
}

function WhatChangedSample() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(CHECKED);
  return (
    <Sample label="form sheet · a prose editor whose second tab the caller names">
      <ActionButton variant="outline" onClick={() => setOpen(true)}>
        Edit the draft…
      </ActionButton>
      <FormSheet
        open={open}
        onClose={() => setOpen(false)}
        title="Edit the draft"
        commitLabel="Save draft"
        onCommit={() => undefined}
      >
        <FormField label="Wording">
          <FormProseEditor
            value={text}
            onChange={(event) => setText(event.target.value)}
            previewLabel="What changed"
            preview={
              <>
                <MarkKey className="mb-3" />
                <MarkedWording against={IN_FORCE} show="both">
                  {text}
                </MarkedWording>
              </>
            }
          />
        </FormField>
      </FormSheet>
    </Sample>
  );
}

/** A rail whose closing step the caller names, then a screen with nothing to go back to. */
function NoBackSample() {
  const [screen, setScreen] = useState<'rail' | 'refused' | null>(null);
  return (
    <Sample label="walkthrough · a named closing step, and a screen without Back">
      <ActionButton variant="outline" onClick={() => setScreen('rail')}>
        Review the rule…
      </ActionButton>
      <ActionButton variant="outline" onClick={() => setScreen('refused')}>
        Show the refusal…
      </ActionButton>
      {screen !== null && (
        <Walkthrough
          title="Only a host owns a board’s store"
          closeLabel="Close the walkthrough"
          onClose={() => setScreen(null)}
          screen={screen}
          aside={
            screen === 'rail' ? (
              <StepRail
                label="Steps"
                step={0}
                entries={[{ currentMark: null, key: 'rule', text: 'One board across clients' }]}
                closing={{ label: 'Your call', mark: null, ready: false }}
                onGo={() => undefined}
              />
            ) : undefined
          }
        >
          <WalkthroughBody>
            <WalkthroughHeading>One board across clients</WalkthroughHeading>
          </WalkthroughBody>
          <WalkthroughBar>
            <WalkthroughBarLine>You can review it again once it’s checked.</WalkthroughBarLine>
            <WalkthroughRow>
              <WalkthroughNext onClick={() => setScreen(null)}>
                Send for a new check
              </WalkthroughNext>
            </WalkthroughRow>
          </WalkthroughBar>
        </Walkthrough>
      )}
    </Sample>
  );
}
