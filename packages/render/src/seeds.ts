/**
 * The seed write receipt and the triage report, ported from the old CLI's
 * renderer (MMR-552). A seed write echoes the seed it changed, led on the
 * styled formats by a one-line signpost that says what happened.
 */
import type { SeedView, TriageReport } from '@mimir/contract';

import { seedRows } from './feeds';
import { arrow, bold, countLine, dimmed, okLine, pointer } from './presentation';
import type { Presentation } from './presentation';
import { renderSeedRecords } from './records';

/** A written seed, and the signpost the styled views lead with. */
export type SeedReceipt = { seed: SeedView; signpost: string; presentation: Presentation };

/** A written seed's `records` text: the signpost, then the seed. */
export const seedRecordsOf = (receipt: Readonly<SeedReceipt>): string =>
  `${okLine(receipt.presentation, receipt.signpost)}\n${renderSeedRecords(receipt.seed, receipt.presentation)}`;

/** The check-(c) per-row state word: what happened (or would happen) to the task. */
function resolutionState(alreadyRecorded: boolean, dryRun: boolean): string {
  if (alreadyRecorded) {
    return 'already recorded';
  }
  return dryRun ? 'would annotate' : 'annotated';
}

/**
 * The human triage report: a lede line with per-check counts, then the
 * untriaged, ready-to-resolve, and upstream-resolution sections. A report,
 * never a gate: it always renders, even when everything is clean.
 */
export function renderTriageReport(report: TriageReport, p: Presentation): string {
  const res = report.upstreamResolutions;
  const wrote = res.filter((r) => r.annotated).length;
  const already = res.filter((r) => r.alreadyRecorded).length;
  const wouldAnnotate = res.filter((r) => !r.alreadyRecorded && !r.annotated).length;
  const cParts = [
    report.dryRun ? `${String(wouldAnnotate)} would annotate` : `${String(wrote)} annotated`,
    `${String(already)} already recorded`,
  ];
  const parked = report.parked > 0 ? ` · ${String(report.parked)} parked` : '';
  const counts = `${countLine(report.untriaged.length, 'untriaged seed')}${parked} · ${String(report.readyToResolve.length)} ready to resolve · ${countLine(res.length, 'upstream resolution')} (${cParts.join(', ')})`;
  const lede = [
    bold(`triage ${report.board}`, p.plain),
    report.failures.length > 0
      ? `${counts} · ${countLine(report.failures.length, 'skipped')}`
      : counts,
  ];
  if (report.dryRun) {
    lede.push(
      p.plain
        ? '[dry run — no annotations written]'
        : dimmed('(dry run — no annotations written)', p.plain),
    );
  }
  const out: string[] = [lede.join('\n')];

  out.push('', bold(`untriaged (${String(report.untriaged.length)})`, p.plain));
  if (report.untriaged.length > 0) {
    out.push(...seedRows(report.untriaged, p));
  }
  out.push('', bold(`ready to resolve (${String(report.readyToResolve.length)})`, p.plain));
  if (report.readyToResolve.length > 0) {
    out.push(...seedRows(report.readyToResolve, p));
  }
  // Parked seeds are a reminder, never a decision: a count and where to look.
  if (report.parked > 0) {
    out.push(
      '',
      `${countLine(report.parked, 'parked seed')}${pointer(p, ` — list them: mimir seeds -p ${report.board} --status parked`)}`,
    );
  }
  out.push('', bold(`upstream resolutions (${String(res.length)})`, p.plain));
  const glyph = arrow(p.plain);
  for (const r of res) {
    // Read left to right: the settled upstream resolves INTO the task.
    const head = `${r.upstream} ${glyph} ${r.task} ${r.lifecycle}`;
    const reason = r.reason !== null && r.reason !== '' ? `: ${r.reason}` : '';
    const state = resolutionState(r.alreadyRecorded, report.dryRun);
    const unblock = r.blocked
      ? ` · blocked${pointer(p, ` ${glyph} suggest: mimir unblock ${r.task}`)}`
      : '';
    out.push(`${head}${reason}   ${state}${unblock}`);
  }
  // Skipped check-(c) tasks (corrupt anchor, read fault) are surfaced so the loss is visible.
  if (report.failures.length > 0) {
    out.push('', bold(`skipped (${String(report.failures.length)})`, p.plain));
    for (const f of report.failures) {
      out.push(`${f.task}: ${f.message}`);
    }
  }
  return out.join('\n');
}
