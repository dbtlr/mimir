/**
 * `get <id>`: one full record, routed by the id's grammar to the Engine's
 * node, artifact, seed, delivery, decision, guidance, or brief read.
 */
import { Command } from '@loomcli/core';
import { helpCommand } from '@loomcli/plugins/help/extension';
import {
  encodeBrief,
  encodeDecision,
  CHEAP_FACETS,
  encodeDelivery,
  encodeDeliverySince,
  guidanceEncoders,
  intentEncoders,
  taskGuidanceEncoder,
} from '@mimir/contract';
import type { TaskGuidanceView } from '@mimir/contract';
import { recordsOf, tableOf } from '@mimir/render';
import type { ExpandedRow, Presentation } from '@mimir/render';

import { MimirUsageError } from '../failures';
import { DATE_QUERY_VERBS } from '../flag-owners';
import { asciiOption, colOption, text } from '../options';
import { parseFacets, parseSince, splitColumns } from '../parse';
import type { IdKind, Ports } from '../ports';
import { idOf } from '../render/get';
import type { GetValue } from '../render/get';
import { presentationOf } from '../render/presentation';
import { recordViews } from '../render/views';

/** `jsonl` of one record prints the same indented document as `json`, as the old CLI did. */
const views = recordViews<GetValue>({
  ids: idOf,
  json: (value) => value.wire,
  records: (value) => recordsOf(value),
  table: (value) => tableOf(value),
});

/** The columns an artifact's `get` reads. The other records without facets take none. */
const ARTIFACT_COLUMNS: readonly string[] = ['content', 'tags'];

/** Refuse a `--col` the record `id` names cannot show. A node's columns are `parseFacets`'s to check. */
function checkRecordColumns(id: string, kind: IdKind | undefined, columns: readonly string[]) {
  if (kind === undefined || kind === 'node' || kind === 'project') {
    return;
  }
  const accepted = kind === 'artifact' ? ARTIFACT_COLUMNS : [];
  const refused = columns.find((col) => col !== '' && !accepted.includes(col));
  if (refused !== undefined) {
    throw new MimirUsageError(
      `'${refused}' is not ${kind === 'artifact' ? 'an' : 'a'} ${kind.replace('_', ' ')} column`,
      accepted.length > 0
        ? `${id} reads only: ${accepted.join(', ')}`
        : `${id} takes no --col; leave it out to read the record`,
    );
  }
}

/**
 * The `--since` cursor, checked before the store opens: only a delivery id
 * takes one, and the value must be a zoned instant.
 */
function sinceOf(ports: Ports, id: string, since: string | undefined): Date | undefined {
  if (since === undefined) {
    return undefined;
  }
  if (ports.grammar.idKind(id) !== 'delivery') {
    throw new MimirUsageError(
      "--since reads a delivery's change feed, so it takes only a delivery id (KEY-dN)",
      `to window a list by date, use --at-or-after with ${DATE_QUERY_VERBS.slice(0, -1).join(', ')}, or ${DATE_QUERY_VERBS.at(-1) ?? ''}`,
    );
  }
  return parseSince(ports.grammar, since);
}

/** `--history` adds a task's every check, so it goes with the column that reads them. */
function checkHistory(columns: readonly string[], history: boolean): void {
  if (history && !columns.includes('guidance')) {
    throw new MimirUsageError(
      "--history adds every check of a task's guidance, so it takes --col guidance",
      "for a node's transition log, use --col history",
    );
  }
}

type ReadOptions = {
  columns: readonly string[];
  history: boolean;
  presentation: Presentation;
  since: Date | undefined;
};

/** Read the record `id` names. Only the Engine reads work state. */
async function readRecord(
  ports: Ports,
  id: string,
  { columns, history, presentation, since }: ReadOptions,
): Promise<GetValue> {
  const kind = ports.grammar.idKind(id);
  // Checked before the store opens: a wrong invocation never opens it.
  checkRecordColumns(id, kind, columns);
  if (kind === 'brief') {
    const brief = encodeBrief(await (await ports.engine()).getBrief({ id }));
    return { brief, kind, presentation, wire: { ...brief } };
  }
  if (kind === 'decision') {
    const result = await (await ports.engine()).getDecision({ id });
    const decision = encodeDecision(result);
    return { decision, kind, presentation, wire: { ...decision } };
  }
  if (kind === 'guidance_rule') {
    const rule = guidanceEncoders.rule.parse(await (await ports.engine()).getGuidanceRule({ id }));
    return { kind, presentation, rule, wire: { ...rule } };
  }
  if (kind === 'guidance_change') {
    const change = guidanceEncoders.change.parse(
      await (await ports.engine()).getGuidanceChange({ id }),
    );
    return { change, kind, presentation, wire: { ...change } };
  }
  if (kind === 'delivery' && since !== undefined) {
    // The since read: the delivery as `get` reads it, then the events after the cursor.
    const read = encodeDeliverySince(await (await ports.engine()).deliverySince({ id, since }));
    const { delivery, ...feed } = read;
    return { delivery, feed, kind, presentation, wire: { ...read } };
  }
  if (kind === 'delivery') {
    // A delivery's detail read carries its whole history, as a seed's carries
    // its description, on every transport.
    const delivery = encodeDelivery(await (await ports.engine()).getDelivery({ id }));
    return { delivery, kind, presentation, wire: { ...delivery } };
  }
  if (kind === 'artifact') {
    const engine = await ports.engine();
    const artifact = intentEncoders.artifactDetail.parse(
      await engine.getArtifact({ content: columns.includes('content'), id }),
    );
    return { artifact, kind, presentation, wire: ports.wire.artifact(artifact) };
  }
  if (kind === 'seed') {
    // A seed's detail read carries its description, as on every transport.
    const engine = await ports.engine();
    const seed = intentEncoders.seed.parse(
      await engine.getSeed({ content: true, history: false, id }),
    );
    return { kind, presentation, seed, wire: ports.wire.seed(seed) };
  }
  // `items` is no Engine facet: a task's `get` always carries its checklist, and
  // the column only expands the records line. It is read off the list before the
  // facet parser, which would refuse it.
  const expandItems = columns.includes('items');
  // Nor is `guidance`: every task carries how it stands, and the column adds the whole read.
  const wantStanding = columns.includes('guidance');
  // Parsed before the store opens: a wrong invocation never opens it.
  const facets = parseFacets(
    columns.filter((col) => col !== 'items' && col !== 'guidance'),
    'get',
  );
  const engine = await ports.engine();
  let node = intentEncoders.node.parse(
    await engine.getNode({
      facets: facets.length > 0 ? [...new Set([...CHEAP_FACETS, ...facets])] : undefined,
      id,
    }),
  );
  let standing: TaskGuidanceView | undefined;
  if (wantStanding && node.type === 'task') {
    standing = taskGuidanceEncoder.parse(await engine.taskGuidance({ history, id }));
    const { changes, description, edited, state, title } = standing;
    // The standing's own words, never those of the node's read: they are what `text` covers, so
    // the check this answer prints is of the text it shows.
    node = {
      ...node,
      description,
      guidance: { edited, rules_changed: changes.length, state },
      title,
    };
  }
  // `annotations` and `artifacts` are always read, so only the raw `--col` list
  // says to expand them.
  const expand = new Set<ExpandedRow>([
    ...(facets.includes('annotations') ? (['annotations'] as const) : []),
    ...(facets.includes('artifacts') ? (['artifacts'] as const) : []),
    ...(expandItems ? (['items'] as const) : []),
  ]);
  return {
    expand,
    kind: 'node',
    node,
    presentation,
    standing,
    tableColumns: facets,
    wire:
      standing === undefined
        ? ports.wire.node(node)
        : { ...ports.wire.node(node), guidance: { ...node.guidance, ...standing } },
  };
}

export function getCommand(ports: Ports) {
  return new Command('get', {
    description:
      'Read one full record: a task, phase, or initiative (KEY-seq), a project (KEY), an artifact (KEY-aN), a seed (KEY-sN), a delivery (KEY-dN), a decision (KEY-qN), a guidance rule (KEY-gN), a change to the guidance (KEY-cN), or a brief (KEY-bN).',
    extensions: [
      helpCommand({
        examples: [
          { command: 'get MMR-16', note: 'the full record, cheap facets included' },
          {
            command: 'get MMR-16 -f table --col deps,tags',
            note: 'dependency ids and tags in a compact row',
          },
          { command: 'get MMR-16 --col history', note: 'add the transition log in records format' },
          { command: 'get MMR-16 --col annotations', note: 'expand annotation bodies' },
          {
            command: 'get MMR-16 --col guidance',
            note: 'how the task stands against the rules, with the words that changed',
          },
          { command: 'get MMR-a1 --col content', note: "an artifact's frozen body" },
          { command: 'get MMR-s1', note: 'a seed, with its description' },
          { command: 'get MMR-d1', note: 'a delivery, with its history' },
          { command: 'get MMR-g1', note: 'a guidance rule: the version in force' },
          { command: 'get MMR-c1', note: 'a change to the guidance, with its drafts and checks' },
          { command: 'get MMR-b1', note: 'a daily brief, with its pieces and when it was read' },
          {
            command: 'get MMR-d1 --since 2026-11-16T09:00:00Z',
            note: "a delivery's changes after that instant, with the cursor for the next read",
          },
        ],
      }),
    ],
  })
    .argument('id', {
      description: 'KEY-seq, KEY, KEY-aN, KEY-sN, KEY-dN, KEY-qN, KEY-gN, KEY-cN, or KEY-bN.',
      required: true,
    })
    .option('col', colOption)
    .option(
      'since',
      text(
        "A delivery's change feed: events after this zoned instant (KEY-dN only). Pass the answer's as_of next time.",
        'INSTANT',
      ),
    )
    .option('history', {
      description: 'With --col guidance: every check of the task, with the text each one read.',
      type: 'boolean',
    })
    .option('ascii', asciiOption)
    .result<GetValue>({ views })
    .views({ records: views.records }, { default: 'records' })
    .action(async ({ args, host, options, out }) => {
      const presentation = presentationOf(host, options.ascii);
      const since = sinceOf(ports, args.id, options.since);
      const columns = splitColumns(options.col);
      const { history } = options;
      checkHistory(columns, history);
      await out.results(
        await readRecord(ports, args.id, { columns, history, presentation, since }),
      );
    });
}
