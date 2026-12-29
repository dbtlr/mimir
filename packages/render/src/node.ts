/**
 * The styled node views, `table` (compact rows) and `records` (labeled
 * fields).
 */
import { HANDLE_FIELD_KEYS, isTerminalLifecycle, taskStandingWords } from '@mimir/contract';
import type {
  AnnotationView,
  DepsFacet,
  HistoryEntry,
  ListFacetName,
  NodeRef,
  NodeView,
  SetResult,
  StatusWord,
} from '@mimir/contract';
import { formatInstant } from '@mimir/helpers';

import { agreementLine } from './agreement-status';
import { itemCounts, itemsExpanded } from './checklist';
import { arrow, bold, color, countLine, dimmed, oneLine } from './presentation';
import type { Presentation } from './presentation';

type StatusStyle = { icon: string; ascii: string; color: number };

const STATUS_STYLE: Record<StatusWord, StatusStyle> = {
  abandoned: { ascii: 'X', color: 90, icon: '✗' },
  awaiting: { ascii: '~', color: 33, icon: '◔' },
  blocked: { ascii: 'x', color: 31, icon: '■' },
  done: { ascii: 'v', color: 32, icon: '✓' },
  in_progress: { ascii: '>', color: 36, icon: '▶' },
  new: { ascii: 'o', color: 90, icon: '○' },
  parked: { ascii: '=', color: 90, icon: '⏸' },
  queued: { ascii: '=', color: 34, icon: '◷' },
  ready: { ascii: '*', color: 32, icon: '●' },
  staged: { ascii: '+', color: 35, icon: '◉' },
  under_review: { ascii: '?', color: 35, icon: '◎' },
};

/** The style for a word this build does not know, such as one a newer host added. */
const UNKNOWN_STATUS_STYLE: StatusStyle = { ascii: '?', color: 90, icon: '◌' };

export function statusCell(status: StatusWord, width: number, plain: boolean): string {
  const style =
    (STATUS_STYLE as Partial<Record<string, StatusStyle>>)[status] ?? UNKNOWN_STATUS_STYLE;
  return color(`${plain ? style.ascii : style.icon} ${status.padEnd(width)}`, style.color, plain);
}

/** The `parts` that are present, a middle dot apart. */
export const dotted = (...parts: readonly (string | undefined)[]): string =>
  parts.filter((part) => part !== undefined).join(' · ');

/** The grooming word a row shows: only a `todo` task reads it. */
const groomingCell = (n: NodeView): string =>
  n.lifecycle === 'todo' && n.grooming !== undefined ? n.grooming : '';

/** How an unfinished task stands against the rules, when that is not simply current. */
export const standingWords = ({ guidance, lifecycle }: NodeView): string | undefined =>
  guidance === undefined || lifecycle === undefined || isTerminalLifecycle(lifecycle)
    ? undefined
    : taskStandingWords(guidance);

/** {@link standingWords} for a record; one read alone also says when a task is current. */
const standingField = (node: NodeView, listed: boolean): string | undefined =>
  standingWords(node) ??
  (!listed &&
  node.guidance?.state === 'current' &&
  node.lifecycle !== undefined &&
  !isTerminalLifecycle(node.lifecycle)
    ? 'current'
    : undefined);

/**
 * One line per task: id, status cell, priority, grooming, parent, title, aligned
 * over `items`, with the lede and compact facets on dim lines below. The grooming
 * column appears only when some row has a state to show. How a task stands against the
 * rules follows its title, apart from the grooming word. `items` is non-empty.
 * Every padded column is ASCII by construction (ids, since project keys are
 * `[A-Z]`, and fixed vocabulary), so it pads by length; the title comes last.
 */
export function taskRows(
  items: readonly NodeView[],
  p: Presentation,
  columns: readonly ListFacetName[] = [],
): string[] {
  const idW = Math.max(...items.map((n) => n.id.length));
  const stW = Math.max(...items.map((n) => n.status.length));
  const parentW = Math.max(...items.map((n) => (n.parent ?? '').length));
  const groomW = Math.max(...items.map((n) => groomingCell(n).length));
  const projected = [...new Set(columns)];
  return items.map((n) => {
    const grooming = groomW === 0 ? '' : `${groomingCell(n).padEnd(groomW)}   `;
    const head = `${n.id.padEnd(idW)}   ${statusCell(n.status, stW, p.plain)}   ${(n.priority ?? '').padEnd(2)}   ${grooming}${(n.parent ?? '').padEnd(parentW)}   ${dotted(oneLine(n.title), standingWords(n))}`;
    const details = [
      ...(n.agreement_status === undefined ? [] : [agreementLine(n.id, n.agreement_status, p)]),
      ...ignoredWaitsPairs(n).map(([label, value]) => `${label} ${value}`),
      // A parent's title in `home` may span lines in records.
      ...tallyPairs(n, p.plain).map(([label, value]) => `${label} ${oneLine(value)}`),
      ...tableFacetPairs(n, projected).map(([label, value]) => `${label} ${value}`),
    ].join(' · ');
    const under = [n.lede ?? '', details].filter((u) => u !== '');
    return under.length === 0
      ? head
      : `${head}\n${under.map((u) => dimmed(`      ${u}`, p.plain)).join('\n')}`;
  });
}

/** `table`: the count line, then one row per node in rank order. `emptyMessage` prints on a terminal. */
export function renderTable(
  result: SetResult<NodeView>,
  p: Presentation,
  unit: string,
  emptyMessage?: string,
  columns?: readonly ListFacetName[],
): string {
  const lines = [countLine(result.total, unit)];
  if (result.items.length === 0) {
    if (p.isTTY && emptyMessage !== undefined) {
      lines.push('', emptyMessage);
    }
    return lines.join('\n');
  }
  lines.push('', ...taskRows(result.items, p, columns));
  return lines.join('\n');
}

/**
 * One aligned `label  value` row; a multi-line value indents under the value
 * column. Labels are fixed ASCII vocabulary, so they pad by length.
 */
export function recordRow(label: string, value: string, labelW: number): string {
  return hangingIndent(`  ${label.padEnd(labelW)}  `, value);
}

/**
 * `head` then `value`, with each further line of `value` indented to where
 * `value` began: a continuation line can never start a row of its own.
 */
export function hangingIndent(head: string, value: string): string {
  const indent = ' '.repeat(head.length);
  return `${head}${value.split('\n').join(`\n${indent}`)}`;
}

/** One line for a task or seed that a delivery or a guidance change links as follow-up work. */
export const followUpLine = (link: { id: string; status: string; title: string }): string =>
  hangingIndent('follow-up: ', `${link.id} ${link.status} ${link.title}`);

/** The `--col annotations` expansion: each entry's timestamp leads its content, one entry per line. */
function annotationsExpanded(annotations: readonly AnnotationView[], zone: string): string {
  const lines: string[] = [];
  for (const a of annotations) {
    const [firstLine, ...rest] = a.content.split('\n');
    lines.push(`${formatInstant(a.createdAt, zone)} — ${firstLine}`, ...rest);
  }
  return lines.join('\n');
}

/** One spelling for a rollup distribution: `word:count` pairs, comma-joined. */
export function formatDistribution(distribution: Readonly<Record<string, number>>): string {
  return Object.entries(distribution)
    .map(([word, count]) => `${word}:${String(count)}`)
    .join(', ');
}

/** One spelling for a seed tally: `N open of M`. */
function formatSeedCounts(counts: { open: number; total: number }): string {
  return `${String(counts.open)} open of ${String(counts.total)}`;
}

function dependencyPairs(deps: DepsFacet, refText: (ref: NodeRef) => string): [string, string][] {
  // An inherited edge names the ancestor that carries it.
  const viaText = (refs: readonly (NodeRef & { via?: string })[]): string =>
    refs.map((ref) => (ref.via ? `${refText(ref)} (via ${ref.via})` : refText(ref))).join(', ');
  const pairs: [string, string][] = [
    ['depends on', deps.dependsOn.map(refText).join(', ')],
    ['awaiting on', viaText(deps.awaitingOn)],
    ['blocking', viaText(deps.blocking)],
  ];
  return pairs.filter(([, value]) => value !== '');
}

function activeVerdicts(verdicts: NonNullable<NodeView['verdicts']>): string {
  return Object.entries(verdicts)
    .filter(([, holds]) => holds)
    .map(([verdict]) => verdict)
    .join(', ');
}

const withStatus = (ref: NodeRef, text: string): string =>
  ref.status ? `${text} (${ref.status})` : text;

/** An empty value applies to this row. An absent value does not. */
function compactPair(label: string, value: string | undefined): [string, string][] {
  return value === undefined ? [] : [[label, value || '(none)']];
}

/** Quote tags when needed to preserve whitespace and distinguish the empty marker. */
function tableTag(tag: string): string {
  if (tag === '' || tag === '(none)' || /[\s",]/u.test(tag)) {
    return JSON.stringify(tag)
      .replaceAll('\u2028', String.raw`\u2028`)
      .replaceAll('\u2029', String.raw`\u2029`);
  }
  return tag;
}

/** `row` marks facets that the table already shows when the Engine supplies them. */
const TABLE_FACETS: Record<
  ListFacetName,
  'row' | 'records' | ((node: NodeView) => [string, string][])
> = {
  abandonReason: 'records',
  annotations: 'records',
  artifactCount: 'row',
  artifacts: (node) => compactPair('artifacts', node.artifacts?.map((ref) => ref.id).join(', ')),
  children: (node) =>
    compactPair('children', node.children?.map((ref) => withStatus(ref, ref.id)).join(', ')),
  deps: (node) => {
    if (node.deps === undefined) {
      return [];
    }
    const pairs = dependencyPairs(node.deps, (ref) => ref.id);
    return pairs.length === 0 ? compactPair('deps', '') : pairs;
  },
  description: 'records',
  distribution: (node) =>
    compactPair('distribution', node.distribution && formatDistribution(node.distribution)),
  history: 'records',
  home: 'row',
  lastRun: 'records',
  leafCounts: 'row',
  lede: 'row',
  next: 'records',
  seedCounts: 'row',
  tags: (node) => compactPair('tags', node.tags?.map(({ tag }) => tableTag(tag)).join(', ')),
  verdicts: (node) => compactPair('verdicts', node.verdicts && activeVerdicts(node.verdicts)),
};

export const tableColumnNeedsRecords = (column: ListFacetName): boolean =>
  TABLE_FACETS[column] === 'records';

/** One compact summary of each requested facet that applies to this row. */
function tableFacetPairs(node: NodeView, columns: readonly ListFacetName[]): [string, string][] {
  return columns.flatMap((column) => {
    const render = TABLE_FACETS[column];
    return typeof render === 'function' ? render(node) : [];
  });
}

/**
 * The `home` and tally facets (`leafCounts`, `artifactCount`, `seedCounts`) a node carries,
 * as label/value pairs; one list feeds the records rows and the table's dim line.
 * A requested leafCounts with no leaves reads `(none)`, never a missing row.
 */
function tallyPairs(node: NodeView, plain: boolean): [string, string][] {
  const pairs: [string, string][] = [];
  if (node.home !== undefined) {
    pairs.push(['home', formatHome(node.home, plain)]);
  }
  if (node.leafCounts !== undefined) {
    const leaves = formatDistribution(node.leafCounts);
    pairs.push(['leaf counts', leaves === '' ? '(none)' : leaves]);
  }
  if (node.artifactCount !== undefined) {
    pairs.push(['artifact count', String(node.artifactCount)]);
  }
  if (node.seedCounts !== undefined) {
    pairs.push(['seed counts', formatSeedCounts(node.seedCounts)]);
  }
  return pairs;
}

/** The `home` facet as `PROJECT › PARENT-ID title ∞` (`>` and no `∞` mark when plain). */
function formatHome(home: NonNullable<NodeView['home']>, plain: boolean): string {
  const sep = plain ? '>' : '›';
  if (home.parentId === null) {
    return home.projectKey;
  }
  const parent = home.parentTitle ? `${home.parentId} ${home.parentTitle}` : home.parentId;
  let open = '';
  if (home.parentOpenEnded === true) {
    open = plain ? ' (open-ended)' : ' ∞';
  }
  return `${home.projectKey} ${sep} ${parent}${open}`;
}

/** The rollup signpost over `n` direct children, ` (rollup over N direct children)`. */
export function rollupPhrase(n: number): string {
  return ` (rollup over ${String(n)} direct child${n === 1 ? '' : 'ren'})`;
}

/** A container's status suffix, ` (rollup over N direct children)`. */
function rollupSignpost(node: NodeView): string {
  if (node.type === 'task') {
    return '';
  }
  let n = 0;
  if (node.children !== undefined) {
    n = node.children.length;
  } else if (node.distribution !== undefined) {
    n = Object.values(node.distribution).reduce((s, c) => s + c, 0);
  }
  return rollupPhrase(n);
}

/** The terminal-only pointers to a container's subtree and its actionable leaves. */
export function containerHint(id: string, isContainer: boolean, p: Presentation): string {
  if (!p.isTTY || !isContainer) {
    return '';
  }
  const projectKey = id.includes('-') ? id.split('-')[0] : id;
  return [
    '',
    `  hint  mimir tree ${id}   — full subtree`,
    `        mimir list --status ready -s ${projectKey}   — leaf-actionable tasks`,
  ].join('\n');
}

const onwardHint = (node: NodeView, p: Presentation): string =>
  containerHint(node.id, node.type !== 'task', p);

const refLine = (r: { id: string; title?: string | undefined }): string =>
  r.title ? `${r.id} · ${r.title}` : r.id;

/** The outside waits a `next --within` row ignored (MMR-755), comma-joined; undefined when none. */
const ignoredWaitsText = (node: NodeView): string | undefined =>
  node.ignoredWaits !== undefined && node.ignoredWaits.length > 0
    ? node.ignoredWaits.join(', ')
    : undefined;

const ignoredWaitsPairs = (node: NodeView): [string, string][] => {
  const text = ignoredWaitsText(node);
  return text === undefined ? [] : [['ignores', text]];
};

/** When a task was put back to work and why, labelled by the verb that did it. */
function sentBackPairs({ sentBack }: NodeView, p: Presentation): [string, string][] {
  if (sentBack === undefined) {
    return [];
  }
  const { action, at, reason } = sentBack;
  const when = formatInstant(at, p.zone);
  return [
    [
      action === 'return' ? 'returned' : 'reopened',
      reason === null ? when : hangingIndent(`${when} ${p.plain ? '-' : '—'} `, reason),
    ],
  ];
}

/** The bare fields a node shows when set, in display order. */
function fieldPairs(node: NodeView, p: Presentation, listed: boolean): [string, string][] {
  const isContainer = node.type !== 'task';
  const pairs: [string, string][] = [
    ['type', node.type],
    [
      'status',
      statusCell(node.status, node.status.length, p.plain) +
        (isContainer ? rollupSignpost(node) : ''),
    ],
    ['title', node.title],
  ];
  const optional: [string, string | null | undefined][] = [
    ['parent', node.parent],
    ['description', node.description],
    ['next', node.next],
    ['summary', node.summary],
    ['lede', node.lede],
    ['priority', node.priority],
    ['size', node.size],
    ['lifecycle', node.lifecycle],
    ...sentBackPairs(node, p),
    ['grooming', node.grooming],
    ['guidance', standingField(node, listed)],
    ['agreement', agreementLine(node.id, node.agreement_status, p)],
    ['hold', node.hold],
    ['hold reason', node.holdReason],
    ['abandon reason', node.abandonReason],
    ['block owner', node.blockOwner],
    ['target', node.target],
    ['open-ended', node.open_ended === true ? 'yes' : undefined],
    ['pinned', node.pinned === true ? 'yes' : undefined],
    ['briefed', node.briefed === true ? 'yes' : undefined],
    ['remote', node.remote],
    ['external ref', node.externalRef],
    ['delivery', node.delivery],
    ['ignores', ignoredWaitsText(node)],
    [
      'decisions',
      node.decisions?.length
        ? node.decisions.map((d) => `${d.id} (${d.lifecycle})`).join(', ')
        : undefined,
    ],
    ['upstream', node.upstream],
    ['host', node.host],
    ['harness', node.harness],
    ['session', node.session],
    ['worker harness', node.workerHarness],
    ['worker session', node.workerSession],
    ['branch', node.branch],
    ['completed', node.completedAt == null ? undefined : formatInstant(node.completedAt, p.zone)],
    [
      'last activity',
      node.lastActivityAt === undefined ? undefined : formatInstant(node.lastActivityAt, p.zone),
    ],
  ];
  for (const [label, value] of optional) {
    if (value != null) {
      pairs.push([label, value]);
    }
  }
  return pairs;
}

/** The facet rows `--col` expands from a count into one line per entry. */
export type ExpandedRow = 'annotations' | 'artifacts' | 'items';

/** The `--col artifacts` expansion: each linked artifact's id and title, one per line. */
function artifactsExpanded(artifacts: NonNullable<NodeView['artifacts']>): string {
  return artifacts.map((a) => `${a.id} · ${a.title}`).join('\n');
}

/** ` by <caller>` for a history line; nothing when the change named none. */
export const byCaller = (caller: string | null): string => (caller === null ? '' : ` by ${caller}`);

/**
 * One change in a record's history: when, `what` moved, who moved it, and why. Its reason
 * hangs under where it began, so no line of it reads as another change.
 */
export function historyLine(
  change: Pick<HistoryEntry, 'at' | 'caller' | 'from' | 'reason' | 'to'>,
  p: Presentation,
  what = '',
): string {
  const { at, caller, from, reason, to } = change;
  const move = `${formatInstant(at, p.zone)} ${what}${from ?? '-'} ${arrow(p.plain)} ${to ?? '-'}${byCaller(caller)}`;
  return reason === null ? move : hangingIndent(`${move} ${p.plain ? '-' : '—'} `, reason);
}

/** The facets a node shows when requested and non-empty, in display order. */
function facetPairs(
  node: NodeView,
  p: Presentation,
  expand: ReadonlySet<ExpandedRow>,
): [string, string][] {
  const pairs: [string, string][] = [];
  if (node.deps !== undefined) {
    pairs.push(...dependencyPairs(node.deps, refLine));
  }
  if (node.children !== undefined && node.children.length > 0) {
    pairs.push(['children', node.children.map((ref) => withStatus(ref, refLine(ref))).join(', ')]);
  }
  if (node.distribution !== undefined && Object.keys(node.distribution).length > 0) {
    pairs.push(['distribution', formatDistribution(node.distribution)]);
  }
  pairs.push(...tallyPairs(node, p.plain));
  if (node.tags !== undefined && node.tags.length > 0) {
    pairs.push(['tags', node.tags.map((t) => t.tag).join(', ')]);
  }
  if (node.annotations !== undefined && node.annotations.length > 0) {
    pairs.push([
      'annotations',
      expand.has('annotations')
        ? annotationsExpanded(node.annotations, p.zone)
        : String(node.annotations.length),
    ]);
  }
  if (node.items !== undefined && node.items.length > 0) {
    pairs.push(['items', expand.has('items') ? itemsExpanded(node.items) : itemCounts(node.items)]);
  }
  if (node.artifacts !== undefined && node.artifacts.length > 0) {
    pairs.push([
      'artifacts',
      expand.has('artifacts') ? artifactsExpanded(node.artifacts) : String(node.artifacts.length),
    ]);
  }
  if (node.history !== undefined && node.history.length > 0) {
    pairs.push(['history', node.history.map((h) => historyLine(h, p, `${h.kind} `)).join('\n')]);
  }
  // A finished task's last run (MMR-945), as its `## History` row spells the handles.
  if (node.lastRun != null) {
    const run = node.lastRun;
    pairs.push([
      'last run',
      HANDLE_FIELD_KEYS.flatMap((key) =>
        run[key] === undefined ? [] : [`${key}=${run[key]}`],
      ).join(' · '),
    ]);
  }
  if (node.verdicts !== undefined) {
    pairs.push(['verdicts', activeVerdicts(node.verdicts) || '(none)']);
  }
  return pairs;
}

/**
 * `records`: a bold id header and aligned `label  value` rows, bare fields then
 * facets, and a container's onward hint on a terminal. `expand` holds the rows
 * `--col` named: by default the annotations, items, and artifacts rows are
 * counts, and an expanded row lists each entry on its own line. `listed` marks a
 * record printed among others, which leaves out that a task is current.
 */
export function renderRecords(
  node: NodeView,
  p: Presentation,
  expand: ReadonlySet<ExpandedRow> = new Set(),
  listed = false,
): string {
  const pairs = [...fieldPairs(node, p, listed), ...facetPairs(node, p, expand)];
  const labelW = Math.max(...pairs.map(([label]) => label.length));
  const lines = [bold(node.id, p.plain), ...pairs.map(([l, v]) => recordRow(l, v, labelW))];
  const hint = onwardHint(node, p);
  if (hint !== '') {
    lines.push(hint);
  }
  return lines.join('\n');
}
