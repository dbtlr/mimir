/**
 * The record `get` reads, and the text of its views, which the writes that
 * echo an artifact, a seed, or a delivery print as well.
 */
import type {
  ArtifactDetail,
  BriefView,
  DecisionView,
  FacetName,
  GuidanceChangeView,
  GuidanceRuleView,
  NodeView,
  SeedDetail,
  TaskGuidanceView,
} from '@mimir/contract';

import { renderBrief } from './briefs';
import { renderDecision } from './decisions';
import { renderDelivery, renderDeliverySince } from './deliveries';
import type { DeliveryFeed, DeliveryShown } from './deliveries';
import { renderGuidanceChange, renderGuidanceRule } from './guidance';
import { renderRecords, renderTable } from './node';
import type { ExpandedRow } from './node';
import type { Presentation } from './presentation';
import { renderArtifactRecords, renderArtifactTable, renderSeedRecords } from './records';
import { renderTaskGuidance } from './task-guidance';

/** The record `get` read, and how the styled views render it. */
export type GetShown = { presentation: Presentation } & (
  | {
      kind: 'node';
      node: NodeView;
      /** The rows `--col` expands from a count into one line per entry. */
      expand: ReadonlySet<ExpandedRow>;
      tableColumns: readonly FacetName[];
      /** How the task stands in full, when the read asked for it. */
      standing?: TaskGuidanceView | undefined;
    }
  | { kind: 'artifact'; artifact: ArtifactDetail }
  | { kind: 'seed'; seed: SeedDetail }
  | { kind: 'decision'; decision: DecisionView }
  | { kind: 'brief'; brief: BriefView }
  | { kind: 'guidance_rule'; rule: GuidanceRuleView }
  | { kind: 'guidance_change'; change: GuidanceChangeView }
  | { kind: 'delivery'; delivery: DeliveryShown; feed?: DeliveryFeed }
);

/** A delivery read as `get` prints it, then its change feed when `--since` asked for one. */
function deliveryText(value: Extract<GetShown, { kind: 'delivery' }>): string {
  return value.feed === undefined
    ? renderDelivery(value.delivery, value.presentation)
    : renderDeliverySince(value.delivery, value.feed, value.presentation);
}

/**
 * A node's text, then how it stands against the rules when `get` read that too. A record
 * shows the title and description of that read, and `words` prints them where a table does not.
 */
const nodeText = (
  value: Extract<GetShown, { kind: 'node' }>,
  text: string,
  words = false,
): string =>
  value.standing === undefined
    ? text
    : `${text}\n\n${renderTaskGuidance(value.standing, value.presentation, { done: value.node.lifecycle === 'done', words })}`;

/** The styled `records` text of a record `get` read. */
export function recordsOf(value: Readonly<GetShown>): string {
  if (value.kind === 'brief') {
    return renderBrief(value.brief, value.presentation);
  }
  if (value.kind === 'decision') {
    return renderDecision(value.decision, value.presentation);
  }
  if (value.kind === 'guidance_rule') {
    return renderGuidanceRule(value.rule, value.presentation);
  }
  if (value.kind === 'guidance_change') {
    return renderGuidanceChange(value.change, value.presentation);
  }
  if (value.kind === 'delivery') {
    return deliveryText(value);
  }
  if (value.kind === 'node') {
    return nodeText(value, renderRecords(value.node, value.presentation, value.expand));
  }
  if (value.kind === 'artifact') {
    return renderArtifactRecords(value.artifact, value.presentation);
  }
  return renderSeedRecords(value.seed, value.presentation);
}

/** A seed has no table of its own: its `table` is its record. */
export function tableOf(value: Readonly<GetShown>): string {
  if (value.kind === 'brief') {
    return renderBrief(value.brief, value.presentation);
  }
  if (value.kind === 'decision') {
    return renderDecision(value.decision, value.presentation);
  }
  if (value.kind === 'guidance_rule') {
    return renderGuidanceRule(value.rule, value.presentation);
  }
  if (value.kind === 'guidance_change') {
    return renderGuidanceChange(value.change, value.presentation);
  }
  if (value.kind === 'delivery') {
    return deliveryText(value);
  }
  if (value.kind === 'node') {
    const one = { items: [value.node], returned: 1, startsAt: 0, total: 1 };
    return nodeText(
      value,
      renderTable(one, value.presentation, value.node.type, undefined, value.tableColumns),
      true,
    );
  }
  if (value.kind === 'artifact') {
    return renderArtifactTable(value.artifact, value.presentation);
  }
  return renderSeedRecords(value.seed, value.presentation);
}
