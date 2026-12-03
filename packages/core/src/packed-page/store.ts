import type { DecisionView, DeliveryHold, DeliveryLifecycle, SeedKind } from '@mimir/contract';

import type { WorkingSet } from '../store';
import type { LatestLifecycle } from '../transitions/store';

export const PACKED_PAGE_ROW_LIMIT = 1000;
export const PACKED_PAGE_EXCERPTS = {
  containerDirection: 2000,
  decisionOption: 80,
  decisionQuestion: 400,
  description: 300,
  finishedReason: 400,
  label: 300,
  projectDirection: 4000,
  reason: 300,
  seed: 400,
  sessionBody: 1500,
  sessionSummary: 400,
} as const;

export type PackedPageList<T> = { rows: readonly T[]; total: number };

type RecordTitle = { id: string; title: string };
export type PackedPageSession = RecordTitle & {
  body: string | null;
  created_at: string;
  summary: string | null;
};
export type PackedPageSeed = RecordTitle & {
  created_at: string;
  kind: SeedKind;
  requester: string | null;
  text: string | null;
};
export type PackedPageDecision = Pick<
  DecisionView,
  'id' | 'class' | 'created_at' | 'delivery' | 'options' | 'question' | 'recommended' | 'why'
> & { moreOptions: boolean; recommendedExcerpt: string | null };
export type PackedPageDelivery = RecordTitle & {
  branch: string | null;
  hold: DeliveryHold;
  lifecycle: DeliveryLifecycle;
  phase: string;
  updated_at: string;
};
export type PackedPageInstantWindow = { from: string; until: string };

export type PackedPageQueries = {
  activity: () => Promise<string | undefined>;
  containers: (
    ids: readonly string[],
  ) => Promise<ReadonlyMap<string, { description: string | null; direction: string | null }>>;
  decisions: () => Promise<PackedPageList<PackedPageDecision>>;
  deliveries: () => Promise<PackedPageList<PackedPageDelivery>>;
  /** Each named task's latest transition of one kind, in one query for all of them. */
  latestTransitions: (
    kind: 'lifecycle' | 'hold',
    ids: readonly string[],
  ) => Promise<ReadonlyMap<string, LatestLifecycle>>;
  projectDirection: () => Promise<string | null>;
  readyDescriptions: (ids: readonly string[]) => Promise<ReadonlyMap<string, string | null>>;
  seeds: (lane: 'new' | 'parked') => Promise<PackedPageList<PackedPageSeed>>;
  sessions: (window: PackedPageInstantWindow) => Promise<PackedPageList<PackedPageSession>>;
};

/** The ordinary derivation inputs and the packed projections share one read snapshot. */
export type PackedPageStore = {
  read: <T>(
    project: string,
    use: (workingSet: WorkingSet, queries: PackedPageQueries) => Promise<T>,
  ) => Promise<T>;
};
