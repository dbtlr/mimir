import {
  agreementEncoder,
  encodeChecklist,
  encodeDecision,
  encodeDelivery,
  encodeDeliverySince,
  guidanceEncoders,
  intentEncoders,
  progressEncoder,
  taskGuidanceEncoder,
  workflowEncoder,
} from '@mimir/contract';
import type {
  EngineChecklist,
  EngineDecision,
  EngineDelivery,
  EngineDeliveryDetail,
  EngineNode,
  EngineOutput,
  ListFacetName,
  ValueWarning,
} from '@mimir/contract';
import { scratchpadReceiptToWire, scratchpadToWire } from '@mimir/core';
import { leadDirection, tableColumnNeedsRecords } from '@mimir/render';
import type { ExpandedRow, Presentation } from '@mimir/render';
import {
  nodeEchoRecords,
  recordsOf,
  renderAgreement,
  renderArtifactFeed,
  renderArtifactRecords,
  renderDecision,
  renderDecisions,
  renderDeliveries,
  renderDelivery,
  renderGuidanceChange,
  renderGuidanceChanges,
  renderGuidanceRule,
  renderGuidanceRules,
  renderGuidanceSearch,
  renderItemEcho,
  renderNodeSetRecords,
  renderNodeSetTable,
  renderNotice,
  renderOutline,
  renderOverview,
  renderProgress,
  renderProjectEcho,
  renderScratchpad,
  renderScratchRows,
  renderSearchSet,
  renderSeedQueue,
  renderStatus,
  renderTaskGuidance,
  renderTree,
  renderTriageReport,
  renderWorkflow,
  seedRecordsOf,
} from '@mimir/render/exact';
import { countLine, noteLabel, warnGlyph } from '@mimir/render/marks';

import type { Asked } from './mcp-catalog';

/*
 * What an agent reads after a call: the CLI's own views of the Engine's answer.
 * A read names each record by its full id, and a write shows the record it left.
 * Stored text is exact, so that what an agent reads is what it can send back.
 */

type Text<T> = (output: T, asked: Asked) => string;

/** Every row of a record that a count would hide: notes, artifact ids, and item numbers. */
const EVERY_ROW: ReadonlySet<ExpandedRow> = new Set(['annotations', 'artifacts', 'items']);

const paragraphs = (...parts: (string | undefined)[]): string =>
  parts.filter((part) => part !== undefined && part !== '').join('\n\n');

/** How to read the rest of a list that was cut, or nothing for a whole one. */
function restOf(
  { returned, startsAt, total }: { returned: number; startsAt: number; total: number },
  by: 'limit' | 'offset',
): string | undefined {
  const end = startsAt + returned;
  if (end >= total || returned === 0) {
    return undefined;
  }
  const how =
    by === 'offset' ? `pass offset ${String(end)} for the next ones` : 'raise limit for more';
  return `${String(returned)} of ${String(total)} shown; ${how}`;
}

/** Why a well-formed query matched nothing. */
const warningsText = (warnings: readonly ValueWarning[] = []): string =>
  warnings
    .map(
      ({ expected, message }) =>
        `${warnGlyph(true)} ${message}\n${noteLabel(true)} expected ${expected.join(', ')}`,
    )
    .join('\n');

// Reads

export const projectsText: Text<EngineNode[]> = (output, { presentation }) => {
  const items = intentEncoders.nodes.parse(output);
  return renderNodeSetTable({
    emptyMessage: '',
    presentation,
    result: { items, returned: items.length, startsAt: 0, total: items.length },
    unit: 'project',
  });
};

export const overviewText: Text<EngineOutput<'overview'>> = (output, { presentation }) => {
  const report = intentEncoders.overview.parse(output);
  const direction = leadDirection(report.direction, report.project.id, false);
  return renderOverview({ ...report, direction }, presentation);
};

/** A task list as rows, or as whole records when a facet it asked for has no place in a row. */
export const tasksText =
  (by: 'limit' | 'offset'): Text<EngineOutput<'list'>> =>
  (output, { input, presentation }) => {
    const result = intentEncoders.nodeSet.parse(output);
    // The Engine has parsed the call, so its facets are facet names.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    const facets = (input.facets ?? []) as ListFacetName[];
    const shown = {
      emptyMessage: '',
      expand: EVERY_ROW,
      presentation,
      result,
      tableColumns: facets,
      unit: 'task',
    };
    return paragraphs(
      facets.some(tableColumnNeedsRecords)
        ? paragraphs(countLine(result.total, 'task'), renderNodeSetRecords(shown))
        : renderNodeSetTable(shown),
      restOf(result, by),
      warningsText(result.warnings),
    );
  };

export const artifactsText: Text<EngineOutput<'artifacts'>> = (output, { presentation }) => {
  const result = intentEncoders.artifactSet.parse(output);
  return paragraphs(
    renderArtifactFeed(result, { ...presentation, width: (text) => text.length }),
    restOf(result, 'offset'),
    warningsText(result.warnings),
  );
};

export const seedsText: Text<EngineOutput<'seeds'>> = (output, { presentation }) =>
  renderSeedQueue(intentEncoders.seeds.parse(output), presentation, '');

export const deliveriesText: Text<EngineDelivery[]> = (output, { presentation }) =>
  renderDeliveries(
    output.map((delivery) => encodeDelivery(delivery)),
    presentation,
  );

export const decisionsText: Text<EngineDecision[]> = (output, { presentation }) =>
  renderDecisions(output.map(encodeDecision), presentation);

export const rulesText: Text<EngineOutput<'guidanceRules'>> = (output, { presentation }) =>
  renderGuidanceRules(guidanceEncoders.rules.parse(output), presentation);

export const ruleSearchText: Text<EngineOutput<'guidanceSearch'>> = (output) => {
  const result = guidanceEncoders.search.parse(output);
  const { hits, total } = result;
  return paragraphs(
    renderGuidanceSearch(result),
    restOf({ returned: hits.length, startsAt: 0, total }, 'limit'),
  );
};

export const changesText: Text<EngineOutput<'guidanceChanges'>> = (output, { presentation }) =>
  renderGuidanceChanges(guidanceEncoders.changes.parse(output), presentation);

export const scratchpadsText: Text<EngineOutput<'scratchList'>> = (output) =>
  renderScratchRows(
    intentEncoders.scratchpadRows.parse(output).map(({ id, project, state, title, updatedAt }) => ({
      id,
      project,
      state,
      title,
      updated_at: updatedAt,
    })),
  );

export const searchText: Text<EngineOutput<'search'>> = (output, { presentation }) => {
  const result = intentEncoders.searchSet.parse(output);
  return paragraphs(renderSearchSet(result, presentation), restOf(result, 'limit'));
};

export const treeText: Text<EngineOutput<'tree'>> = (output, { presentation }) =>
  renderTree(intentEncoders.tree.parse(output), presentation);

export const statusText: Text<EngineOutput<'status'>> = (output, { presentation }) =>
  renderStatus(output, presentation);

export const nodeText: Text<EngineNode> = (output, { presentation }) =>
  recordsOf({
    expand: EVERY_ROW,
    kind: 'node',
    node: intentEncoders.node.parse(output),
    presentation,
    tableColumns: [],
  });

export const agreementText: Text<EngineOutput<'agreement'>> = (output, { presentation }) =>
  renderAgreement(agreementEncoder.parse(output), presentation);

export const progressText: Text<EngineOutput<'progress'>> = (output, { presentation }) =>
  renderProgress(progressEncoder.parse(output), presentation);

export const seedText: Text<EngineOutput<'getSeed'>> = (output, { presentation }) =>
  recordsOf({ kind: 'seed', presentation, seed: intentEncoders.seedDetail.parse(output) });

export const artifactText: Text<EngineOutput<'getArtifact'>> = (output, { presentation }) =>
  renderArtifactRecords(intentEncoders.artifactDetail.parse(output), presentation);

export const deliveryText: Text<EngineDelivery | EngineDeliveryDetail> = (
  output,
  { presentation },
) => renderDelivery(encodeDelivery(output), presentation);

export const deliverySinceText: Text<EngineOutput<'deliverySince'>> = (
  output,
  { presentation },
) => {
  const { delivery, ...feed } = encodeDeliverySince(output);
  return recordsOf({ delivery, feed, kind: 'delivery', presentation });
};

export const decisionText: Text<EngineDecision> = (output, { presentation }) =>
  renderDecision(encodeDecision(output), presentation);

export const ruleText: Text<EngineOutput<'getGuidanceRule'>> = (output, { presentation }) =>
  renderGuidanceRule(guidanceEncoders.rule.parse(output), presentation);

export const changeText: Text<EngineOutput<'getGuidanceChange'>> = (output, { presentation }) =>
  renderGuidanceChange(guidanceEncoders.change.parse(output), presentation);

/** How a task stands, with the title and description that its `text` covers. */
export const taskGuidanceText: Text<EngineOutput<'taskGuidance'>> = (output, { presentation }) =>
  renderTaskGuidance(taskGuidanceEncoder.parse(output), presentation, { words: true });

/** How a check left a task, without the words its caller has just compared. */
export const taskCheckedText: Text<EngineOutput<'checkTask'>> = (output, { presentation }) =>
  renderTaskGuidance(taskGuidanceEncoder.parse(output), presentation);

/** A project's settings and whether its workflow is on. */
export const workflowText: Text<EngineOutput<'workflow'>> = (output, { presentation }) =>
  renderWorkflow(workflowEncoder.parse(output), presentation);

/** A whole pad. Its `updated at` stays the exact text the next write sends back. */
export const scratchpadText: Text<EngineOutput<'scratchGet'>> = (output, { presentation }) =>
  renderScratchpad(scratchpadToWire(intentEncoders.scratchpad.parse(output)), presentation);

// Writes

const notice = (line: string, presentation: Presentation): string =>
  renderNotice({ line, presentation });

/** The record a write left, under what the write did to it. */
export const nodeWritten =
  (did: string): Text<EngineNode> =>
  (output, { presentation }) => {
    const { agreement_changes, rule_changes, ...node } = intentEncoders.done.parse(output);
    return nodeEchoRecords({
      agreement_changes,
      node,
      note: `${did} ${node.id}`,
      presentation,
      rule_changes,
    });
  };

export const seedWritten =
  (did: string): Text<EngineOutput<'seedCreate'>> =>
  (output, { presentation }) =>
    seedRecordsOf({
      presentation,
      seed: intentEncoders.seed.parse(output),
      signpost: `${did} ${output.id}`,
    });

/** A project archived or restored; an archive names the tasks elsewhere that stopped waiting on it. */
export const projectWritten =
  (did: string): Text<EngineNode | EngineOutput<'archive'>> =>
  (output, { presentation }) =>
    renderProjectEcho({
      presentation,
      released: 'released' in output ? output.released : [],
      signpost: `${did} ${output.id}`,
    });

/** What a record waits on by its own dependencies after a change to them, whether or not it changed one. */
export const dependencyWritten =
  (state: string): Text<EngineNode> =>
  (output, { input, presentation }) =>
    nodeEchoRecords({
      node: intentEncoders.node.parse(output),
      // The Engine has parsed the call, so `on` is a list of ids.
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion
      note: `${output.id} ${state} ${(input.on as string[]).join(', ')}`,
      presentation,
    });

/** `park` and `unpark` take a task or a seed, and answer with the one they took. */
export const nodeOrSeedWritten =
  (did: string): Text<EngineOutput<'park'>> =>
  (output, asked) =>
    'spawned' in output ? seedWritten(did)(output, asked) : nodeWritten(did)(output, asked);

export const promotedText: Text<EngineOutput<'seedPromote'>> = (output, { presentation }) => {
  const { created, seed, spawnedId } = output;
  return seedRecordsOf({
    presentation,
    seed: intentEncoders.seed.parse(seed),
    signpost: `promoted ${seed.id} · ${created === undefined ? 'recorded' : 'filed task'} ${spawnedId}`,
  });
};

export const triageText: Text<EngineOutput<'triage'>> = (output, { presentation }) =>
  renderTriageReport(intentEncoders.triageReport.parse(output), presentation);

export const outlineText: Text<EngineOutput<'createOutline'>> = (output, { presentation }) =>
  renderOutline(output, presentation);

/** The item an add, check, or drop changed: the one it named, or the newest. */
export const itemText: Text<EngineChecklist> = (output, { input, presentation }) => {
  const numbers = output.items.map(({ number }) => number);
  const changed = typeof input.number === 'number' ? input.number : Math.max(...numbers);
  return renderItemEcho({ changed, checklist: encodeChecklist(output), presentation });
};

export const taggedText: Text<EngineOutput<'tag'>> = ({ ids, tags }, { presentation }) =>
  notice(`tagged ${ids.join(', ')}: ${tags.join(', ')}`, presentation);

export const untaggedText: Text<EngineOutput<'untag'>> = (
  { ids, removed, tags },
  { presentation },
) =>
  notice(
    `untagged ${ids.join(', ')}: ${tags.join(', ')} · ${countLine(removed, 'tag')} removed`,
    presentation,
  );

export const groomedText: Text<EngineNode[]> = (output, { input, presentation }) =>
  notice(`groomed ${output.map(({ id }) => id).join(', ')} · ${String(input.state)}`, presentation);

/** An artifact a write left, without the body the caller just sent. */
export const artifactWritten =
  (did: string): Text<EngineOutput<'attach'>> =>
  (output, { presentation }) => {
    const { content: _sent, ...artifact } = intentEncoders.artifactDetail.parse(output);
    return `${notice(`${did} ${artifact.id}`, presentation)}\n${renderArtifactRecords(artifact, presentation)}`;
  };

/** A pad after a write: its agenda by number, and the `updated at` its next write sends back. */
export const scratchpadWritten =
  (did: string): Text<EngineOutput<'scratchCreate'>> =>
  (output, { presentation }) => {
    const pad = intentEncoders.scratchpad.parse(output);
    const { agenda, linked_work } = scratchpadToWire(pad);
    const receipt = { ...scratchpadReceiptToWire(pad), agenda, linked_work };
    return `${notice(did, presentation)}\n${renderScratchpad(receipt, presentation)}`;
  };

export const discardedText: Text<EngineOutput<'scratchDiscard'>> = ({ id }, { presentation }) =>
  notice(`discarded ${id} · it stays readable by id and takes no more writes`, presentation);
