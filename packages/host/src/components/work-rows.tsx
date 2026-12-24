import type { EngineDecision, EngineNode, Grooming } from '@mimir/contract';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';

import type { NeedsYouMember, NeedsYouTask } from '../api/view-queries';
import { visibleGrooming } from '../lib/grooming';
import type { Groomable } from '../lib/grooming';
import { changeLink, deliveryLink, nodeLink } from '../lib/record-url';
import { RETURN_TARGET_ATTRIBUTE } from '../lib/return-target';
import { capitalized } from '../lib/sentence-case';
import { PHONE_TOUCH_TARGET } from '../lib/touch-target';
import { markState, useOpenerPath } from '../lib/walkthrough-mark';
import { BrowserRow } from './browser-list';
import { DecisionActions } from './decision-actions';
import { GroomingBadge } from './grooming-chip';
import { AttentionLead } from './needs-you-cards';
import { guidanceChangeWords } from './needs-you-deck-model';
import { SizeBadge, StaleBadge } from './signal-badges';
import { StandingChip } from './standing-chip';
import { actionButtonVariants } from './ui/action-button';
import { StatusMark } from './ui/state-mark';

/*
 * Rows for what needs the operator and their in-place actions, shared by the
 * focus queue and the delivery page, so a record reads and acts the same on
 * both: Answer… on a task that needs answers, which opens its question
 * walkthrough, and the answer chips on a provisional decision. The work
 * sections end their rows with `RowTail`. Each chip's write refetches the
 * page, so the row moves to where it now belongs; where focus goes then is the
 * page's own (the focus queue's card, the delivery page's title). A decision
 * row carries a row id and a tab stop so a list that adopts the console's rule
 * for a row that leaves lands on it. Offline disables the
 * chips; Answer… is navigation and stays live.
 */

const DECISION_LINK = `inline-flex items-center justify-center font-mono text-meta text-accent-foreground underline max-md:min-w-11 ${PHONE_TOUCH_TARGET}`;

/** The attention violet belongs to the rows that need the operator. */
const ATTENTION_RULE = 'border-l-2 border-attention pl-2';

/** A row's trailing chips: grooming (while it still reads one), how it stands against the rules, size, and stale. */
export function RowTail({
  row,
  grooming = visibleGrooming(row.task),
}: {
  row: { task: Groomable & Pick<EngineNode, 'guidance' | 'size'>; stale: boolean };
  grooming?: Grooming;
}) {
  return (
    <>
      {grooming !== undefined && <GroomingBadge state={grooming} />}
      <StandingChip node={row.task} />
      {row.task.size != null && <SizeBadge size={row.task.size} />}
      {row.stale && <StaleBadge />}
    </>
  );
}

/** Why a row needs the operator: a block they can clear, or a question to answer. */
function NeedsYouReason({ row }: { row: NeedsYouTask }) {
  const label = {
    blocked: 'Blocked · yours',
    needs_answers: undefined,
  }[row.reason];
  return label === undefined ? null : (
    <span className="microlabel text-attention-foreground">{label}</span>
  );
}

/**
 * A task that needs the operator: its reason, the hold reason on a block, and
 * the latest question on a task that needs answers. `actions` are the
 * buttons that settle it in place, when the surface offers them.
 */
function TaskNeedsYouRow({
  row,
  actions,
  current = false,
}: {
  row: NeedsYouTask;
  actions?: ReactNode;
  /** The row is the record on the page the operator is looking at. */
  current?: boolean;
}) {
  const holdReason = row.reason === 'blocked' ? row.task.holdReason?.trim() : undefined;
  return (
    <div className={ATTENTION_RULE}>
      <BrowserRow
        to={nodeLink(row.task.id)}
        id={row.task.id}
        title={row.task.title}
        leading={<StatusMark status={row.task.status} />}
        beforeTitle={
          <>
            <NeedsYouReason row={row} />
            {current && <span className="microlabel text-ink-dim">This page</span>}
          </>
        }
        actions={actions}
        afterTitle={
          <RowTail
            row={row}
            grooming={row.reason === 'needs_answers' ? 'needs_answers' : undefined}
          />
        }
        meta={
          <>
            {holdReason !== undefined && holdReason !== '' && (
              <p className="text-meta text-ink-dim">{holdReason}</p>
            )}
            {row.question !== null && (
              <blockquote className="mt-1 max-w-prose rounded-sm border-l-2 border-attention bg-well-850 px-2.5 py-1.5">
                <span className="microlabel block text-ink-dim">Latest question</span>
                <span className="text-meta whitespace-pre-line text-attention-foreground">
                  {row.question}
                </span>
              </blockquote>
            )}
          </>
        }
      />
    </div>
  );
}

/** A guidance change that awaits a ruling, which its page takes. */
function GuidanceChangeRow({
  change,
}: {
  change: Extract<NeedsYouMember, { kind: 'guidance_change' }>['change'];
}) {
  return (
    <div className={ATTENTION_RULE}>
      <BrowserRow
        to={changeLink(change.id)}
        id={change.id}
        title={change.title}
        beforeTitle={<AttentionLead word="Your call" />}
        meta={<p className="text-meta text-ink-dim">{guidanceChangeWords(change.rules.length)}</p>}
      />
    </div>
  );
}

/** The set's four variants share the attention rule. */
export function NeedsYouRow({
  row,
  actions,
  current = false,
  currentId,
}: {
  row: NeedsYouMember;
  actions?: ReactNode;
  current?: boolean;
  currentId?: string;
}) {
  if (row.kind === 'task') {
    return <TaskNeedsYouRow row={row} actions={actions} current={current} />;
  }
  if (row.kind === 'decision') {
    return <DecisionRow decision={row.decision} currentDelivery={currentId} actions={actions} />;
  }
  if (row.kind === 'guidance_change') {
    return <GuidanceChangeRow change={row.change} />;
  }
  const d = row.delivery;
  return (
    <div className={ATTENTION_RULE}>
      <BrowserRow
        to={deliveryLink(d.id)}
        id={d.id}
        title={d.title}
        beforeTitle={
          <>
            <AttentionLead word="Stopped" />
            <span className="text-tag text-ink-dim">{capitalized(d.lifecycle)}</span>
            {current && <span className="microlabel text-ink-dim">This page</span>}
          </>
        }
        meta={<p className="text-meta text-ink-dim">{d.hold_reason}</p>}
      />
    </div>
  );
}

/**
 * A decision record that needs the operator: its question and
 * class, the numbered options with the taken one marked, and the tasks it
 * touches. The delivery page shows it now; the needs-you groups reuse it.
 */
export function DecisionRow({
  decision,
  currentDelivery,
  actions,
}: {
  decision: Omit<EngineDecision, 'history'>;
  currentDelivery?: string;
  actions?: ReactNode;
}) {
  return (
    // A row id and a tab stop let focus moving on from a row that left land here.
    <div
      data-row-kind="decision"
      data-row-id={decision.id}
      tabIndex={-1}
      className={`${ATTENTION_RULE} flex flex-col gap-1.5 py-1.5 wrap-anywhere`}
    >
      <div className="flex flex-wrap items-center gap-2 text-meta text-ink-dim">
        <AttentionLead word="Decision" />
        <span className="font-mono">{decision.id}</span>
        {capitalized(decision.class)}
      </div>
      <h3 className="text-title font-medium text-ink-bright">{decision.question}</h3>
      <ol className="list-inside list-decimal text-meta text-ink">
        {decision.options.map((option, index) => (
          <li key={option} className={index + 1 === decision.taken ? 'font-semibold' : undefined}>
            <span>{option}</span>
            {index + 1 === decision.taken && (
              <span className="ml-2 text-meta font-semibold text-ink-bright">Taken</span>
            )}
          </li>
        ))}
      </ol>
      {actions}
      <div className="flex flex-wrap gap-2 text-tag">
        {decision.delivery !== null && decision.delivery !== currentDelivery && (
          <Link {...deliveryLink(decision.delivery)} className={DECISION_LINK}>
            {decision.delivery}
          </Link>
        )}
        {decision.tasks.map((task) => (
          <Link key={task} {...nodeLink(task)} className={DECISION_LINK}>
            {task}
          </Link>
        ))}
      </div>
    </div>
  );
}

/**
 * Answer… opens the task's question walkthrough. It is navigation, so it stays live offline; it carries the
 * walkthrough mark, named by the task's ID, so Close returns focus to it.
 */
export function AnswerAction({
  id,
  variant = 'attentionOutline',
}: {
  id: string;
  /** On the State banner's card the violet hairline falls under 3:1, so it takes the card's outline. */
  variant?: 'attentionOutline' | 'formOutline';
}) {
  const state = markState({ entry: id, opener: useOpenerPath() });
  return (
    <Link
      {...nodeLink(id)}
      search={{ mode: 'questions' }}
      state={state}
      className={actionButtonVariants({ size: 'header', variant })}
      {...{ [RETURN_TARGET_ATTRIBUTE]: id }}
    >
      Answer…
    </Link>
  );
}

/** What a needs-you row offers: answer chips for a provisional decision, an answer for a question, or nothing for a block. */
export function needsYouActions(row: NeedsYouMember, offline: boolean): ReactNode {
  if (row.kind === 'decision' && row.decision.lifecycle === 'provisional') {
    return <DecisionActions decision={row.decision} offline={offline} />;
  }
  if (row.kind === 'task' && row.reason === 'needs_answers') {
    return <AnswerAction id={row.task.id} />;
  }
  return undefined;
}
