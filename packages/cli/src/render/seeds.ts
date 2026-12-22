/**
 * The seed write echoes and the triage report as Loom views. A seed write
 * echoes the seed it changed, led on the styled formats by a one-line signpost
 * that says what happened.
 */
import type { SeedView, TriageReport } from '@mimir/contract';
import { renderTriageReport, seedRecordsOf } from '@mimir/render';
import type { Presentation, SeedReceipt } from '@mimir/render';

import type { Ports } from '../ports';
import { recordViews } from './views';

/** A seed write's echo: the receipt and its wire object. */
export type SeedEcho = SeedReceipt & {
  wire: Record<string, unknown>;
  /** The id `ids` prints when it is not the seed's: `promote` prints the task it spawned. */
  idsTarget?: string;
};

/** A written seed's echo: its wire object and the signpost the styled views lead with. */
export function seedEcho(
  ports: Ports,
  seed: SeedView,
  signpost: string,
  presentation: Presentation,
): SeedEcho {
  return { presentation, seed, signpost, wire: ports.wire.seed(seed) };
}

/** `json` and `jsonl` of one seed print the same indented document, as the old CLI did. */
export const seedEchoViews = recordViews<SeedEcho>({
  ids: (echo) => echo.idsTarget ?? echo.seed.id,
  json: (echo) => echo.wire,
  records: (echo) => seedRecordsOf(echo),
});

/** The triage report, its wire object, and how the styled views render it. */
export type TriageValue = {
  report: TriageReport;
  wire: Record<string, unknown>;
  presentation: Presentation;
};

export const triageViews = recordViews<TriageValue>({
  // The actionable ids: the tasks with a settled upstream (check c).
  ids: (value) => value.report.upstreamResolutions.map((r) => r.task).join('\n'),
  json: (value) => value.wire,
  // The report is one heterogeneous object, so `jsonl` is `json` on a single line.
  jsonl: 'compact',
  records: (value) => renderTriageReport(value.report, value.presentation),
});
