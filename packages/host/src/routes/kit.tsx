import { createLazyRoute } from '@tanstack/react-router';
import { useState } from 'react';

import { MarkKey, MarkedWording } from '../components/marked-wording';
import { ContentSheet, ContentSheetItem } from '../components/patterns/content-sheet';
import { RowGroup } from '../components/patterns/feed/row-group';
import { RECORD_TITLE_CLASS } from '../components/patterns/record-header';
import { ActionButton } from '../components/ui/action-button';
import { Badge } from '../components/ui/badge';
import { Card, CardContent, CardHeader } from '../components/ui/card';
import { Skeleton } from '../components/ui/skeleton';
import { StatusBadge } from '../components/ui/status-badge';
import { ChoiceKit } from '../kit/choice';
import { DeckKit } from '../kit/deck';
import { FeedKit } from '../kit/feed';
import { GuidanceKit } from '../kit/guidance';
import { InboxEntriesKit } from '../kit/inbox-entries';
import { NeedsYouDeckKit, NeedsYouListKit } from '../kit/needs-you-deck';
import { OverlaysKit } from '../kit/overlays';
import { PatternsKit } from '../kit/patterns';
import { PickersKit } from '../kit/pickers';
import { PopupsKit } from '../kit/popups';
import { PreviewKit } from '../kit/preview';
import { QuestionWalkthroughKit } from '../kit/question-walkthrough';
import { RecordHeaderKit } from '../kit/record-header';
import { RecordPageKit } from '../kit/record-page';
import { RunStripKit } from '../kit/run-strip';
import { Sample, Section } from '../kit/section';
import { StateMarksKit } from '../kit/state-marks';
import { StructureKit } from '../kit/structure';
import { TextKit } from '../kit/text';
import { cn } from '../lib/cn';
import { FAMILY_COLOR, statusMark } from '../lib/state-marks';
import { STATUS_META, STATUS_ORDER } from '../lib/status';

/*
 * Dev-only showcase (gated off the prod bundle in the router). One page over two
 * themes exercises every kit primitive and token, so a foundation regression is
 * visible in a single glance rather than surface by surface.
 */

// Literal class strings — Tailwind's scanner can't see interpolated names.
const WELLS = [
  { cls: 'bg-well-950', name: 'well-950' },
  { cls: 'bg-well-900', name: 'well-900' },
  { cls: 'bg-well-850', name: 'well-850' },
  { cls: 'bg-well-800', name: 'well-800' },
  { cls: 'bg-well-recessed', name: 'well-recessed' },
] as const;
const INKS = [
  { cls: 'text-ink-bright', name: 'ink-bright' },
  { cls: 'text-ink', name: 'ink' },
  { cls: 'text-ink-dim', name: 'ink-dim' },
  { cls: 'text-ink-faint', name: 'ink-faint' },
  { cls: 'text-ink-ghost', name: 'ink-ghost' },
] as const;
const HUES = [
  { cls: 'bg-accent', name: 'accent' },
  { cls: 'bg-accent-foreground', name: 'accent-foreground' },
  { cls: 'bg-action', name: 'action' },
  { cls: 'bg-action-foreground', name: 'action-foreground' },
  { cls: 'bg-attention', name: 'attention' },
  { cls: 'bg-attention-solid', name: 'attention-solid' },
] as const;

const TYPE_SCALE = [
  { cls: 'text-page', note: '28 · page title · 700', weight: 'font-bold' },
  { cls: 'text-header', note: '21 · section header · 700', weight: 'font-bold' },
  // The record page's own title class: 17 / 24 on a phone, 21 / 28 from 768, 700 at both.
  { cls: RECORD_TITLE_CLASS, note: '17 / 24 on a phone · 21 / 28 from 768 · record title · 700' },
  { cls: 'text-title', note: '16 · feed title · 500', weight: 'font-medium' },
  { cls: 'text-body', note: '14 · body · 400' },
  { cls: 'text-meta', note: '13 · meta' },
  { cls: 'text-mono-id', mono: true, note: '12.5 · mono id' },
  { cls: 'text-tag', note: '12 · tag' },
] as const;

export function KitPage() {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-10 overflow-y-auto px-5 py-8 max-md:px-3.5">
      <header className="flex flex-col gap-1">
        <h1 className="text-page font-bold text-ink-bright">Meridian kit</h1>
        <p className="text-meta text-ink-dim">Foundation tokens and CVA primitives · dev only</p>
      </header>

      <Section title="Wells">
        <div className="flex flex-wrap gap-3">
          {WELLS.map((w) => (
            <div key={w.name} className="flex flex-col gap-1">
              <div className={cn('size-16 rounded-lg border border-line', w.cls)} />
              <span className="text-mono-id font-mono text-ink-dim">{w.name}</span>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Ink">
        <div className="flex flex-col gap-1 rounded-lg border border-line bg-well-850 p-4">
          {INKS.map((i) => (
            <p key={i.name} className={cn('text-body', i.cls)}>
              {i.name} — the quick brown fox jumps over the lazy dog
            </p>
          ))}
        </div>
      </Section>

      <Section title="Accent / action / attention">
        <div className="flex flex-wrap gap-3">
          {HUES.map((h) => (
            <div key={h.name} className="flex flex-col gap-1">
              <div className={cn('size-16 rounded-lg border border-line', h.cls)} />
              <span className="text-mono-id font-mono text-ink-dim">{h.name}</span>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Type scale">
        <div className="flex flex-col gap-2 rounded-lg border border-line bg-well-850 p-4">
          {TYPE_SCALE.map((t) => (
            <div key={t.cls} className="flex items-baseline gap-4">
              <span
                className={cn(
                  t.cls,
                  // A specimen keeps its word whole; its caption wraps beside it.
                  'shrink-0 text-ink-bright',
                  'weight' in t && t.weight,
                  'mono' in t && t.mono && 'font-mono',
                )}
              >
                Meridian
              </span>
              <span className="text-mono-id font-mono text-ink-dim">{t.note}</span>
            </div>
          ))}
          <p className="microlabel text-ink-dim">microlabel · 12 · 600 · tracked · uppercase</p>
        </div>
      </Section>

      <StateMarksKit />

      <Section title="Status words">
        <div className="flex flex-wrap gap-2">
          {STATUS_ORDER.map((s) => (
            <StatusBadge key={s} status={s} />
          ))}
        </div>
      </Section>

      <Section title="Status left-border cards">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {STATUS_ORDER.map((s) => (
            <Card
              key={s}
              className="border-l-2 p-3"
              style={{ borderLeftColor: FAMILY_COLOR[statusMark(s).family] }}
            >
              <p className="text-body font-medium text-ink-bright">{STATUS_META[s].label}</p>
              <p className="text-meta text-ink-dim">a card on the well</p>
            </Card>
          ))}
        </div>
      </Section>

      <Section title="Card variants">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Card>
            <CardHeader>
              <p className="text-dossier font-semibold text-ink-bright">Default card</p>
              <p className="text-meta text-ink-dim">well-850, hairline, light-mode lift</p>
            </CardHeader>
            <CardContent>
              <p className="text-body text-ink">Body copy on the panel ground.</p>
            </CardContent>
          </Card>
          <Card variant="recessed">
            <CardHeader>
              <p className="text-dossier font-semibold">Recessed card</p>
              <p className="text-meta">demoted / done — dim ink on the recessed well</p>
            </CardHeader>
            <CardContent>
              <p className="text-body">Folded content sits back.</p>
            </CardContent>
          </Card>
        </div>
      </Section>

      <Section title="Skeletons">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-2">
            <Skeleton className="h-20 w-full" />
            <p className="text-meta text-ink-dim">card: a loading card on the page</p>
          </div>
          <Card>
            <CardContent className="flex flex-col gap-3 pt-3">
              <Skeleton variant="line" className="h-3.5 w-full" />
              <Skeleton variant="line" className="h-3.5 w-3/5" />
              <p className="text-meta text-ink-dim">line: loading text on a card or sheet</p>
            </CardContent>
          </Card>
        </div>
      </Section>

      <Section title="Buttons">
        <div className="flex flex-wrap items-center gap-3">
          <ActionButton variant="action">Primary action</ActionButton>
          <ActionButton variant="attention">Approve</ActionButton>
          <ActionButton variant="outline">Cancel</ActionButton>
          <ActionButton variant="destructiveOutline">Stop run</ActionButton>
          <ActionButton variant="action" disabled>
            Disabled
          </ActionButton>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg bg-well-850 p-4">
          <ActionButton size="form" variant="formOutline">
            Cancel
          </ActionButton>
          <ActionButton size="form">Create project</ActionButton>
          <ActionButton size="form" disabled>
            File seed
          </ActionButton>
          <ActionButton size="form" variant="formOutline">
            Archive project
          </ActionButton>
        </div>
        {/* The outlines with a hue of their own, on the page and on a card, live then unavailable. */}
        {(['page', 'card'] as const).map((ground) => (
          <div
            key={ground}
            role="group"
            aria-label={`Hued outlines on the ${ground}`}
            className={cn(
              'mt-4 flex flex-wrap items-center gap-3 p-4',
              ground === 'card' && 'rounded-lg bg-well-850',
            )}
          >
            <ActionButton variant="attentionOutline">Answer…</ActionButton>
            <ActionButton variant="attentionOutline" disabled>
              Answer, unavailable
            </ActionButton>
            <ActionButton variant="destructiveOutline">Unpair</ActionButton>
            <ActionButton variant="destructiveOutline" disabled>
              Unpair, unavailable
            </ActionButton>
          </div>
        ))}
      </Section>

      <Section title="Badges">
        <div className="flex flex-wrap items-center gap-2">
          <Badge>default</Badge>
          <Badge variant="mono">MMR-219</Badge>
          <Badge variant="outline">outline</Badge>
        </div>
      </Section>

      <header className="flex flex-col gap-1 border-t border-line pt-8">
        <h2 className="text-header font-bold text-ink-bright">UI SDK primitives</h2>
        <p className="text-meta text-ink-dim">
          components/ui over @ui-sdk/react · patterns build from these
        </p>
      </header>
      <OverlaysKit />
      <PatternsKit />
      <GuidanceKit />
      <SheetsAndDoorsKit />
      <PopupsKit />
      <ChoiceKit />
      <TextKit />
      <PickersKit />
      <StructureKit />
      <RecordHeaderKit />
      <RecordPageKit />
      <RunStripKit />
      <FeedKit />
      <PreviewKit />
      <DeckKit />
      <NeedsYouDeckKit />
      <NeedsYouListKit />
      <InboxEntriesKit />
      <QuestionWalkthroughKit />
    </main>
  );
}

/** The Content sheet, and the Row group's doors with a line under the name. */
function SheetsAndDoorsKit() {
  return (
    <Section title="Content sheet and doors">
      <PlainSheetSample />
      <Sample label="row group · doors that lead somewhere, a plain line under each name">
        <div data-kit="link-doors" className="w-full">
          <RowGroup
            label="Briefs"
            rows={[
              {
                count: 1,
                detail: '4 pieces, written 07:02',
                key: 'MMR',
                name: 'Mimir’s brief',
                shows: { kind: 'none' },
                to: { to: '/' },
              },
              {
                count: 3,
                detail: 'Nothing new since yesterday',
                name: 'Every other project, in one long name that runs past two lines on a phone and is cut there with an ellipsis',
                to: { to: '/projects' },
              },
            ]}
          />
        </div>
      </Sample>
      <ChangedRulesSample
        label="row group · doors that open a sheet at their rule; the sheet, pinned"
        list="Changed rules"
        rules={CHANGED_RULES}
      />
      <ChangedRulesSample
        label="one door; its sheet, with a long title and one rule"
        list="One changed rule"
        title="What changed in the rules this task relies on since an agent last checked them"
        rules={CHANGED_RULES.slice(4)}
      />
    </Section>
  );
}

const ONE_STORE = 'Each store has one owner, the client that opened it.';
const NUMBERED =
  'Give each architecture decision a number and a page of its own, and cite the number wherever the choice applies.';

/** Changed rules as a task's page lists them: `was` is the wording it was checked against. */
const CHANGED_RULES = [
  {
    applies: 'Every client and store',
    id: 'MMR-g5',
    name: 'One board across clients',
    now: 'Each store has one owner, the host that runs it. A client never opens or creates a store, and refuses when it has no host to reach.',
    relation: 'This task relies on it',
    was: ONE_STORE,
    word: 'Reworded',
  },
  {
    applies: 'Settled architecture choices',
    id: 'MMR-g10',
    name: 'Number every architecture decision',
    now: '',
    relation: 'This task relies on it',
    was: NUMBERED,
    word: 'Retired',
  },
  {
    applies: 'Statuses, rollups and rank',
    id: 'MMR-g2',
    name: 'Tell the truth about what can happen next',
    now: 'Record the facts and derive the consequences. Priority and size never override rank.',
    relation: 'This task relies on it',
    was: 'Record the facts and derive the consequences.',
    word: 'Reworded',
  },
  {
    applies: 'Grants, pairing and test data',
    id: 'MMR-g8',
    name: 'Authority stays with the owner',
    now: 'Opening a checkout or building a binary never grants access to live data. Development and test data stay separate from an installed board.',
    relation: 'Settled after this was agreed',
    was: undefined,
    word: 'New',
  },
  {
    applies: 'Every message a person or an agent reads',
    id: 'MMR-g12',
    name: 'A refusal names the setting that caused it, the command that changes it, and what stays the same meanwhile',
    now: 'Say what was refused, why, and the one command that fixes it.',
    relation: 'Settled after this was agreed',
    was: undefined,
    word: 'New',
  },
] as const;

function ChangedRulesSample({
  label,
  list,
  title = 'What changed',
  rules,
}: {
  label: string;
  list: string;
  title?: string;
  rules: readonly (typeof CHANGED_RULES)[number][];
}) {
  // The key lists only the marks in use: a new rule's wording has none.
  const reworded = rules.some(({ word }) => word === 'Reworded');
  const marks = reworded ? (['added', 'removed'] as const) : [];
  const [opened, setOpened] = useState<string>();
  // The item stays named through the close, so the sheet does not change under its own exit.
  const [open, setOpen] = useState(false);
  return (
    <Sample label={label}>
      <div className="w-full border-y border-line">
        <RowGroup
          label={list}
          rows={rules.map(({ id, name, relation, word }) => ({
            count: 1,
            detail: { id, text: relation, word },
            id,
            name,
            onPress: () => {
              setOpened(id);
              setOpen(true);
            },
            shows: { kind: 'none' },
            uncut: true,
          }))}
        />
      </div>
      <ContentSheet
        open={open}
        onClose={() => setOpen(false)}
        title={title}
        reading={{ context: 'Since this task was checked on 21 December', openAt: opened }}
      >
        {marks.length > 0 && <MarkKey marks={marks} className="mb-4" />}
        {rules.map(({ applies, id, name, now, was, word }) => (
          <ContentSheetItem key={id} name={id} title={name} detail={{ id, text: applies, word }}>
            {now === '' ? (
              <MarkedWording against="" show="removed">
                {was}
              </MarkedWording>
            ) : (
              <MarkedWording against={was ?? now} show="both">
                {now}
              </MarkedWording>
            )}
          </ContentSheetItem>
        ))}
      </ContentSheet>
    </Sample>
  );
}

function PlainSheetSample() {
  const [open, setOpen] = useState(false);
  return (
    <Sample label="content sheet · its title and Done scroll with what it shows">
      <ActionButton variant="outline" onClick={() => setOpen(true)}>
        Show the device…
      </ActionButton>
      <ContentSheet open={open} onClose={() => setOpen(false)} title="Android · Chrome">
        <p className="text-body text-pretty text-ink">
          Notifies about briefs, stopped deliveries, and questions.
        </p>
      </ContentSheet>
    </Sample>
  );
}

/** Lazy route object — loaded only when the DEV-gated `/kit` branch registers it. */
export const Route = createLazyRoute('/kit')({ component: KitPage });
