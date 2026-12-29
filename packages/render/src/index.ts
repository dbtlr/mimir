/**
 * The text of every record, list, report, and write receipt, from data and a
 * presentation. Every renderer here runs its arguments through the
 * visible-control escape, so a control character stored in a title or a body
 * reaches the reader as text. The modules behind this file render their input
 * as given, and compose each other that way, so nothing is escaped twice. Two
 * more entries escape nothing: `./exact` for a reader that sends text back, and
 * `./marks` for the glyphs and line shapes a caller words its own text with.
 */
import { renderAgreement as agreement } from './agreement';
import { renderBrief as brief } from './briefs';
import { renderItemEcho as itemEcho } from './checklist';
import { visibleData } from './controls';
import { renderDecision as decision, renderDecisions as decisions } from './decisions';
import {
  renderDeliveries as deliveries,
  renderDelivery as delivery,
  renderDeliverySince as deliverySince,
} from './deliveries';
import {
  renderArtifactFeed as artifactFeed,
  renderSearchSet as searchSet,
  renderSeedLanes as seedLanes,
  renderSeedQueue as seedQueue,
} from './feeds';
import { recordsOf as shownRecords, tableOf as shownTable } from './get';
import {
  renderGuidanceChange as guidanceChange,
  renderGuidanceChanges as guidanceChanges,
  renderGuidanceRule as guidanceRule,
  renderGuidanceRules as guidanceRules,
  renderGuidanceSearch as guidanceSearch,
} from './guidance';
import { renderInbox as inbox, renderMark as mark } from './inbox';
import { renderRecords as records, renderTable as table } from './node';
import {
  renderNodeSetRecords as nodeSetRecords,
  renderNodeSetTable as nodeSetTable,
} from './node-set';
import { renderOutline as outline } from './outline';
import { renderProgress as progress } from './progress';
import {
  renderArtifactRecords as artifactRecords,
  renderArtifactTable as artifactTable,
  renderSeedRecords as seedRecords,
} from './records';
import { renderOverview as overview, renderStatus as status, renderTree as tree } from './report';
import { renderScratchpad as scratchpad, renderScratchRows as scratchRows } from './scratch';
import { renderTriageReport as triageReport, seedRecordsOf as seedReceipt } from './seeds';
import { renderTaskGuidance as taskGuidance } from './task-guidance';
import { renderWorkflow as workflow } from './workflow';
import {
  nodeEchoRecords as nodeRecords,
  nodeEchoTable as nodeTable,
  renderNotice as notice,
  renderProjectEcho as projectEcho,
} from './writes';

/** Text from this package, in which stored control characters are already visible. */
export type RenderedText = string & { readonly __rendered: true };

/** `render` over its arguments with every string in them through the visible escape. */
function visibly<Args extends unknown[]>(
  render: (...args: Args) => string,
): (...args: Args) => RenderedText {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the brand's one source: text rendered from escaped arguments.
  return (...args) => render(...visibleData(args)) as RenderedText;
}

export const renderAgreement = visibly(agreement);
export const renderArtifactFeed = visibly(artifactFeed);
export const renderArtifactRecords = visibly(artifactRecords);
export const renderArtifactTable = visibly(artifactTable);
export const renderBrief = visibly(brief);
export const renderDecision = visibly(decision);
export const renderDecisions = visibly(decisions);
export const renderDeliveries = visibly(deliveries);
export const renderDelivery = visibly(delivery);
export const renderDeliverySince = visibly(deliverySince);
export const renderGuidanceChange = visibly(guidanceChange);
export const renderGuidanceChanges = visibly(guidanceChanges);
export const renderGuidanceRule = visibly(guidanceRule);
export const renderGuidanceRules = visibly(guidanceRules);
export const renderGuidanceSearch = visibly(guidanceSearch);
export const renderInbox = visibly(inbox);
export const renderItemEcho = visibly(itemEcho);
export const renderMark = visibly(mark);
export const renderNodeSetRecords = visibly(nodeSetRecords);
export const renderNodeSetTable = visibly(nodeSetTable);
export const renderNotice = visibly(notice);
export const renderOutline = visibly(outline);
export const renderOverview = visibly(overview);
export const renderProgress = visibly(progress);
export const renderProjectEcho = visibly(projectEcho);
export const renderRecords = visibly(records);
export const renderScratchpad = visibly(scratchpad);
export const renderScratchRows = visibly(scratchRows);
export const renderSearchSet = visibly(searchSet);
export const renderSeedLanes = visibly(seedLanes);
export const renderSeedQueue = visibly(seedQueue);
export const renderSeedRecords = visibly(seedRecords);
export const renderStatus = visibly(status);
export const renderTable = visibly(table);
export const renderTaskGuidance = visibly(taskGuidance);
export const renderTree = visibly(tree);
export const renderTriageReport = visibly(triageReport);
export const renderWorkflow = visibly(workflow);
export const nodeEchoRecords = visibly(nodeRecords);
export const nodeEchoTable = visibly(nodeTable);
export const recordsOf = visibly(shownRecords);
export const seedRecordsOf = visibly(seedReceipt);
export const tableOf = visibly(shownTable);

export type { ItemEcho } from './checklist';
export { visibleData } from './controls';
export type { DecisionValue } from './decisions';
export type { DeliveryFeed, DeliveryShown, DeliveryValue } from './deliveries';
export { leadDirection } from './direction-lead';
export type { GetShown } from './get';
export { markableIdOf } from './inbox';
export type { InboxValue, MarkValue } from './inbox';
export { tableColumnNeedsRecords } from './node';
export type { ExpandedRow } from './node';
export type { NodeSetShown } from './node-set';
export type { Layout, Measure, Presentation } from './presentation';
export type { ScratchReceipt } from './scratch';
export type { SeedReceipt } from './seeds';
export type { NodeReceipt, NoticeReceipt, ProjectReceipt } from './writes';
