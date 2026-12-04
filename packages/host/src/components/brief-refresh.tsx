import type { EngineBrief, EngineNode } from '@mimir/contract';
import { useState } from 'react';

import { useBriefRun, useStartBrief } from '../api/agent-queries';
import type { BriefRefusal } from '../api/fns/agent';
import { briefRunFailure, refreshState } from '../lib/brief-run';
import type { BriefRunFailure, RefreshState } from '../lib/brief-run';
import { ActionButton, HELD_OUTLINE } from './ui/action-button';
import { RefreshIcon } from './ui/icons';
import { StatusDot } from './ui/status-dot';

/*
 * Refresh on a project's Brief tab (ADR 0048, MMR-871): it starts a brief run
 * now, whatever the morning's change check would say. Beside the Daily brief
 * Switch in the tab's header, an outline on the page; under the header, one
 * line that says a brief is being written, why Refresh waits, or why a start
 * was refused. A brief a run saves is the tab's newer-brief cue, as any brief
 * saved after the tab first showed one is (MMR-868). The failed run's banner offers the same start as Try again. Both
 * are writes, so the page offline holds them, as the switch off and another
 * run holding the slot do: `aria-disabled`, still focusable, doing nothing.
 */

/** A held Refresh or Try again: the held outline, so its focus ring keeps its full strength. */
const HELD_CLASS = HELD_OUTLINE;

/** The status line's id, which a held Refresh names as its reason. One Brief tab shows at a time. */
const STATUS_LINE_ID = 'brief-refresh-status-line';

export type BriefRefresh = {
  state: RefreshState;
  /** The latest brief run did not finish; the banner says so over what the tab shows. */
  failure: BriefRunFailure | undefined;
  /** Start a run now, when Refresh can; a held press does nothing. */
  onStart: () => void;
};

/**
 * The tab's run state and its start. `latest` is the project's latest brief
 * as the tab read it: the banner says the last good brief stays when there is one.
 */
export function useBriefRefresh(input: {
  project: EngineNode;
  offline: boolean;
  latest: EngineBrief | null | undefined;
  zone: string;
}): BriefRefresh {
  const { latest, offline, project, zone } = input;
  const run = useBriefRun(project.id);
  const [refusal, setRefusal] = useState<BriefRefusal | undefined>();
  const start = useStartBrief(project.id, setRefusal);
  const card = run.data;
  const state = refreshState({
    briefed: project.briefed === true,
    card,
    offline,
    refusal,
    starting: start.isPending,
  });
  return {
    failure: briefRunFailure(card, latest != null, zone),
    onStart: () => {
      if (state.can) {
        // A new start forgets the last refusal.
        setRefusal(undefined);
        start.mutate();
      }
    },
    state,
  };
}

/** The 16 refresh glyph and its word, in the page outline: 44 tall on a phone, 36 from 768. */
export function RefreshButton({ refresh }: { refresh: BriefRefresh }) {
  const { onStart, state } = refresh;
  if (!state.shown) {
    return null;
  }
  return (
    <ActionButton
      size="header"
      variant="pageOutline"
      className={`shrink-0 ${HELD_CLASS}`}
      aria-disabled={!state.can}
      aria-describedby={!state.can && state.line !== undefined ? STATUS_LINE_ID : undefined}
      onClick={onStart}
    >
      <RefreshIcon className="size-4 md:size-4" />
      Refresh
    </ActionButton>
  );
}

/**
 * The line under the tab's header, 13 / 20: a brief being written after its
 * pulsing in-progress dot, a note on why Refresh waits in `ink-dim`, a refused
 * start in `status-blocked-foreground`. The polite region stays mounted, so each change is announced.
 */
export function RefreshStatus({
  refresh,
  className,
}: {
  refresh: BriefRefresh;
  className?: string;
}) {
  const { line } = refresh.state;
  const content = line !== undefined && (
    <p
      id={STATUS_LINE_ID}
      role={line.tone === 'alert' ? 'alert' : undefined}
      className={
        line.tone === 'alert'
          ? 'm-0 text-meta leading-5 text-pretty text-status-blocked-foreground'
          : 'm-0 flex items-center gap-2 text-meta leading-5 text-pretty text-ink-dim'
      }
    >
      {line.tone === 'writing' && <StatusDot status="in_progress" />}
      {line.text}
    </p>
  );
  return (
    <div
      aria-live="polite"
      data-slot="brief-run-status"
      className={content === false ? undefined : className}
    >
      {content}
    </div>
  );
}

/** The failed run banner's Try again: Refresh's start, as an outline on the card. */
export function TryAgainButton({ refresh }: { refresh: BriefRefresh }) {
  const { onStart, state } = refresh;
  if (!state.shown) {
    return null;
  }
  return (
    <ActionButton
      size="header"
      variant="formOutline"
      className={HELD_CLASS}
      aria-disabled={!state.can}
      onClick={onStart}
    >
      Try again
    </ActionButton>
  );
}
