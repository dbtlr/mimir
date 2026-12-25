/**
 * What a command needs from the composition root. Commands import neither
 * `@mimir/core` nor a store: `src/app.ts` supplies the Engine, the project
 * binding, and the pure grammar and wire codecs the CLI shares with the other
 * transports. The Engine is the only path to work state.
 */
import type {
  ArtifactDetail,
  ArtifactSummary,
  DateOp,
  Engine,
  FieldFilter,
  NodeView,
  OverviewReport,
  OverviewScratchpad,
  QueryOp,
  Scratchpad,
  SearchHit,
  SeedDetail,
  SeedView,
  SetResult,
  TreeView,
  TriageReport,
} from '@mimir/contract';

import type { Machine } from './machine';

/** The kind of record an id names, by its grammar alone. */
export type IdKind =
  | 'project'
  | 'node'
  | 'artifact'
  | 'seed'
  | 'delivery'
  | 'decision'
  | 'brief'
  | 'guidance_rule'
  | 'guidance_change';

/** The input grammar core owns. Each parser throws a `MimirError` the command reports as usage. */
export type Grammar = {
  /**
   * The kind an id token names, or `undefined` when it names none. A padded id
   * (`KEY-s01`) is refused first, with the Engine's validation error naming
   * the canonical id, so a check before the Engine never hides it.
   */
  idKind: (token: string) => IdKind | undefined;
  /**
   * The project key an id token names (`MMR` for `MMR-d1`), or `undefined` when
   * it names none. A padded id is refused first, as {@link Grammar.idKind} does.
   */
  projectKey: (token: string) => string | undefined;
  /** One `FIELD:VALUE` token (bare `FIELD` for has/missing) as a filter. */
  filterToken: (op: QueryOp, token: string) => FieldFilter;
  /** Refuse an unreadable date bound before the Engine is asked. */
  assertDates: (filters: readonly FieldFilter[], zone: string) => void;
  /** A caller-supplied IANA zone, validated, or `undefined` when none was given. */
  timeZone: (zone: string | undefined) => string | undefined;
  /** The date filters of a feed whose only date field is `field`, with every date checked. */
  dateFilters: (
    tokens: Readonly<Record<DateOp, readonly string[]>>,
    field: string,
    zone: string,
  ) => { field: string; op: DateOp; value: string }[];
  /** A zoned ISO timestamp as the instant it names; throws when it names none. */
  instant: (value: string) => Date;
  /** The most hits one search may ask for. */
  maxSearchLimit: number;
};

/** The public wire objects every transport emits for `json` and `jsonl`. */
export type Wire = {
  node: (node: NodeView) => Record<string, unknown>;
  set: (result: SetResult<NodeView>, unit: string) => Record<string, unknown>;
  artifact: (artifact: ArtifactDetail) => Record<string, unknown>;
  seed: (seed: SeedView | SeedDetail) => Record<string, unknown>;
  tree: (tree: TreeView) => Record<string, unknown>;
  overview: (report: OverviewReport) => Record<string, unknown>;
  artifactSummary: (artifact: ArtifactSummary) => Record<string, unknown>;
  searchHit: (hit: SearchHit) => Record<string, unknown>;
  scratchRow: (row: OverviewScratchpad) => Record<string, unknown>;
  scratchpad: (pad: Scratchpad) => Record<string, unknown>;
  /** A promote echo: the seed wire plus a sibling `created` task id (MMR-552). */
  promotion: (seed: SeedView, created?: string) => Record<string, unknown>;
  /** The triage report's wire object. */
  triage: (report: TriageReport) => Record<string, unknown>;
  /** A Scratchpad write's compact receipt; `updated_at` is the next concurrency token. */
  scratchReceipt: (scratchpad: Scratchpad) => Record<string, unknown>;
};

/**
 * The installer's edges, supplied over core: the answer to the
 * installer's probe of a candidate binary, and the candidate's own install.
 */
export type Installation = {
  /** The one line the probe expects. */
  protocolResponse: string;
  /** Install this binary; throws an `Error` with the reason when it cannot. */
  install: (args: string[]) => void;
};

export type Ports = {
  /** The Engine, asked for only when needed, so help and usage errors reach no host. */
  engine: () => Promise<Engine>;
  /** The clone's bound project, resolved on first ask; `notify` hears an auto-bind. */
  scope: (notify: (line: string) => void) => Promise<string | undefined>;
  grammar: Grammar;
  wire: Wire;
  /** The hidden installer commands' edges. */
  installation: Installation;
  /** The machine-local services (MMR-553): the binding, doctor, and the store's own transfer. */
  machine: Machine;
};
