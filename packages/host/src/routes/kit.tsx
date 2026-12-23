import { createLazyRoute } from '@tanstack/react-router';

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
import { Section } from '../kit/section';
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

/** Lazy route object — loaded only when the DEV-gated `/kit` branch registers it. */
export const Route = createLazyRoute('/kit')({ component: KitPage });
