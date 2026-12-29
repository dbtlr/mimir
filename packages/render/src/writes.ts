/**
 * The text a write prints: the record it wrote under a one-line note of what
 * happened, or, for a write with no record to echo, a success line.
 */
import type { NodeView, TaskRuleChanges } from '@mimir/contract';

import { agreementWarning } from './agreement-status';
import { renderRecords, renderTable } from './node';
import { okLine, warnGlyph } from './presentation';
import type { Presentation } from './presentation';
import { uncoveredText } from './task-guidance';

/** A written record, its note, and how the views render it. */
export type NodeReceipt = {
  agreement_changes?: readonly string[] | undefined;
  node: NodeView;
  /** The note above the styled views, glyphed when they render; absent for none. */
  note: string | undefined;
  presentation: Presentation;
  /** What no check covered, when the write finished a staged task. */
  rule_changes?: readonly TaskRuleChanges[] | undefined;
};

const withNote = (receipt: Readonly<NodeReceipt>, body: string): string =>
  [
    ...(receipt.note === undefined ? [] : [okLine(receipt.presentation, receipt.note)]),
    ...agreementWarning(receipt.node.id, receipt.presentation, receipt.agreement_changes),
    body,
    ...uncoveredText(receipt.rule_changes),
  ].join('\n');

/** A written record's `records` text, under its note. */
export const nodeEchoRecords = (receipt: Readonly<NodeReceipt>): string =>
  withNote(receipt, renderRecords(receipt.node, receipt.presentation));

/** A written record's `table` text, under its note. */
export const nodeEchoTable = (receipt: Readonly<NodeReceipt>): string =>
  withNote(
    receipt,
    renderTable(
      { items: [receipt.node], returned: 1, startsAt: 0, total: 1 },
      receipt.presentation,
      'task',
    ),
  );

/** A write's own notice: what the styled views print after the success glyph. */
export type NoticeReceipt = { line: string; presentation: Presentation };

export const renderNotice = (notice: Readonly<NoticeReceipt>): string =>
  okLine(notice.presentation, notice.line);

/** A project a verb archived or restored, and the out-of-project tasks the archive freed. */
export type ProjectReceipt = {
  presentation: Presentation;
  /** Out-of-project tasks an archive freed, named under the line. */
  released: readonly string[];
  /** The sentence after the glyph: `archived XX · superseded`. */
  signpost: string;
};

/** The line, then the dependents the archive freed; a project has no record. */
export function renderProjectEcho(echo: Readonly<ProjectReceipt>): string {
  const head = okLine(echo.presentation, echo.signpost);
  if (echo.released.length === 0) {
    return head;
  }
  const glyph = warnGlyph(echo.presentation.plain);
  return `${head}\n${glyph} released ${String(echo.released.length)} dependent(s): ${echo.released.join(', ')}`;
}
