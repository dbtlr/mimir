import type { StatusWord } from '@mimir/contract';

import type { ReviewReport } from '../api/view-queries';
import { MILESTONE_LEAD, decisionsAcross, holdingUpLead, stillWaitsLead } from '../lib/inbox-words';
import type { RecordRuns } from '../lib/inbox-words';
import type { Instant } from '../lib/time';
import { entryLabel, entryName, groupEntryLabel } from './decisions-entry';
import type { EntrySet } from './decisions-entry';
import type { ReplyTask } from './task-reply';

/*
 * The Needs you deck's cards from the review report, as plain data: the deck's view adds
 * the leads, links, and actions.
 * One ranked order across projects, from the report's `queue`; a delivery's
 * provisional decisions make one card, and a project's decisions without a
 * delivery make another, each at its first decision's place.
 */

type NeedsYouRow = ReviewReport['needsYou'][number]['rows'][number];
type DecisionRow = Extract<NeedsYouRow, { kind: 'decision' }>;
type DeliveryRow = Extract<NeedsYouRow, { kind: 'delivery' }>;
type GuidanceChangeRow = Extract<NeedsYouRow, { kind: 'guidance_change' }>;
type TaskRow = Extract<NeedsYouRow, { kind: 'task' }>;
type Facts = ReviewReport['needsYouFacts'];

/**
 * What a card leads with: an attention dot and a word, or the task's status
 * badge. A question leads with _Question_, which says why it is here, so its
 * card carries no _Needs answers_ chip (MMR-752).
 */
export type NeedsYouLead =
  | { kind: 'attention'; word: 'Decisions' | 'Question' | 'Stopped' | 'Your call' }
  | { kind: 'status'; status: StatusWord };

/** Where the preview's Open leads. */
export type NeedsYouOpen =
  | { kind: 'change'; id: string }
  | { kind: 'delivery'; id: string }
  | { kind: 'project'; key: string }
  | { kind: 'task'; id: string };

/** A preview fact: a sentence or name, or records listed by ID alone. */
export type NeedsYouFact =
  | { label: string; text: string }
  | { label: string; ids: string[] }
  | { label: string; parent: string; task: string };

/** A card's one action, by what it does. */
export type NeedsYouAction =
  | { kind: 'review'; set: EntrySet; label: string; name: string }
  | { kind: 'clear-stop'; delivery: string; label: string; name: string }
  | { kind: 'answer'; task: string; label: string; name: string }
  | { kind: 'reply'; task: ReplyTask; label: string; name: string };

/** One card of the deck and its preview. */
export type NeedsYouCard = {
  /** The card's identity: a task's, stopped delivery's, or guidance change's ID, or a bundle's set (`entryName`). */
  key: string;
  lead: NeedsYouLead;
  /** The ID on the status line: the record's, a delivery's for its bundle, or a project's key. */
  id: string;
  /** The project's name after the ID; a project missing from the report shows its key. */
  project?: string;
  /** The project's key, which the Needs you page groups the cards by (MMR-723). */
  projectKey: string;
  /** The records in the set the card holds: one, or a bundle's decisions. */
  records: number;
  /** The IDs of the needs-you records the card holds, as the queue names them: its own, or a bundle's decisions. */
  members: string[];
  title: string;
  /** The bold words the detail opens with: what the operator's answer does. */
  detailLead?: RecordRuns | undefined;
  detail?: string;
  /** The instant the card's age counts from. */
  at: Instant;
  action?: NeedsYouAction;
  /**
   * A record the page's own read lists, held as a card while the review read
   * has none for it: a task on a work page (MMR-992), or a task, a stopped
   * delivery, or a bundle in the inbox. Its detail and action wait on that
   * read, so the surface shows a loading or failed line and Open.
   */
  unread?: true;
  preview: {
    /** The reason the item is here: an optional lead sentence set in 600, then plain text. */
    reason: { strong?: string; text?: string };
    /** Text after the reason, in its own paragraph. */
    text?: string;
    facts: NeedsYouFact[];
    open: NeedsYouOpen;
  };
};

/** A bundle as the walk gathers it: its set, its decisions' count and IDs, and its first decision's instant. */
type Bundle = { set: EntrySet; count: number; ids: string[]; at: Instant };

/** "N things", in the singular for one. */
function counted(count: number, one: string, many: string): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}

/** The reason's first sentence and the rest, for a stopped delivery's preview. */
export function firstSentence(text: string): { first: string; rest?: string } {
  const match = /^(.+?[.!?])\s+(\S[\s\S]*)$/u.exec(text.trim());
  return match?.[1] === undefined || match[2] === undefined
    ? { first: text.trim() }
    : { first: match[1], rest: match[2] };
}

/**
 * The decisions' card fields both kinds of bundle share: the linked tasks
 * (none abandoned, as the report gathers them), Tasks, the button, and whether
 * the delivery is at its milestone.
 */
function bundleCount(bundle: Bundle, facts: Facts) {
  const entry = facts.bundles.find((each) => entryName(each.set) === entryName(bundle.set));
  const { atMilestone = false, tasks = [] } = entry ?? {};
  const taskFacts: NeedsYouFact[] = tasks.length === 0 ? [] : [{ ids: tasks, label: 'Tasks' }];
  return { atMilestone, label: entryLabel(bundle.count), taskFacts, tasks };
}

/** "Across 2 tasks.": the tasks a bundle's decisions link. */
function across(tasks: readonly string[]): string {
  return `Across ${counted(tasks.length, 'task', 'tasks')}.`;
}

/** Why a bundle's card is here, the preview's reason. */
export function bundleReason(set: EntrySet, count: number): string {
  const decisions = counted(count, 'provisional decision', 'provisional decisions');
  return set.kind === 'delivery'
    ? `This delivery has ${decisions}.`
    : `This project has ${decisions} without a delivery.`;
}

/** A phase by its title, or its ID when no title is available. */
function phaseFact(phase: { id: string; title: string | null }): NeedsYouFact {
  return { label: 'Phase', text: phase.title ?? phase.id };
}

/** What a delivery's bundle says under its title: at the milestone, what it holds; before it, the work built on it. */
function deliveryBundleDetail(count: number, tasks: readonly string[], atMilestone: boolean) {
  if (atMilestone) {
    return { detail: decisionsAcross(count, tasks.length), detailLead: MILESTONE_LEAD };
  }
  const none = `No work is built on ${count === 1 ? 'it' : 'them'} yet.`;
  return { detail: tasks.length === 0 ? none : across(tasks) };
}

function deliveryBundle(
  bundle: Bundle & { set: { kind: 'delivery' } },
  { facts, project, projectKey }: { facts: Facts; project: string; projectKey: string },
): NeedsYouCard {
  const { id } = bundle.set;
  const entry = facts.deliveries.find((each) => each.id === id);
  const { atMilestone, label, tasks, taskFacts } = bundleCount(bundle, facts);
  return {
    ...deliveryBundleDetail(bundle.count, tasks, atMilestone),
    action: { kind: 'review', label, name: groupEntryLabel(bundle), set: bundle.set },
    at: bundle.at,
    id,
    key: entryName(bundle.set),
    lead: { kind: 'attention', word: 'Decisions' },
    members: bundle.ids,
    preview: {
      facts: entry === undefined ? taskFacts : [...taskFacts, phaseFact(entry.phase)],
      open: { id, kind: 'delivery' },
      reason: { text: bundleReason(bundle.set, bundle.count) },
    },
    project,
    projectKey,
    records: bundle.count,
    title: entry?.title ?? `Decisions on ${id}`,
  };
}

/**
 * A project's decisions with no delivery: titled
 * by its count, since the status line already names the project, its detail
 * leading with the missing delivery.
 */
function projectBundle(
  bundle: Bundle & { set: { kind: 'project' } },
  { facts, name }: { facts: Facts; name: string | undefined },
): NeedsYouCard {
  const { key } = bundle.set;
  const { label, tasks, taskFacts } = bundleCount(bundle, facts);
  return {
    action: {
      kind: 'review',
      label,
      name: `${groupEntryLabel(bundle)} in ${key}`,
      set: bundle.set,
    },
    at: bundle.at,
    detail: `No delivery yet. ${tasks.length === 0 ? 'No tasks linked.' : across(tasks)}`,
    id: key,
    key: entryName(bundle.set),
    lead: { kind: 'attention', word: 'Decisions' },
    members: bundle.ids,
    preview: {
      facts: taskFacts,
      open: { key, kind: 'project' },
      reason: { text: bundleReason(bundle.set, bundle.count) },
    },
    project: name,
    projectKey: key,
    records: bundle.count,
    title: counted(bundle.count, 'open decision', 'open decisions'),
  };
}

/** Why a stopped delivery's card is here, the preview's reason, and the rest of what the stop said. */
export function stopReason(said: string | null): Pick<NeedsYouCard['preview'], 'reason' | 'text'> {
  const reason = said?.trim() ?? '';
  if (reason === '') {
    return { reason: { text: 'This delivery is stopped.' } };
  }
  const { first, rest } = firstSentence(reason);
  return { reason: { text: first }, ...(rest === undefined ? {} : { text: rest }) };
}

function stoppedDelivery(
  { delivery }: DeliveryRow,
  {
    facts,
    project,
    projectKey,
    waiting,
  }: { facts: Facts; project: string; projectKey: string; waiting: number },
): NeedsYouCard {
  const reason = delivery.hold_reason?.trim() ?? '';
  const phase = facts.deliveries.find((each) => each.id === delivery.id)?.phase ?? {
    id: delivery.phase,
    title: null,
  };
  const decisions: NeedsYouFact[] =
    waiting === 0
      ? []
      : [
          {
            label: 'Decisions',
            text:
              waiting === 1
                ? '1 decision on this delivery is waiting. It is its own card in Needs you.'
                : `${String(waiting)} decisions on this delivery are waiting. They are their own card in Needs you.`,
          },
        ];
  return {
    action: {
      delivery: delivery.id,
      kind: 'clear-stop',
      label: 'Clear stop',
      name: `Clear stop on ${delivery.id}`,
    },
    at: delivery.updated_at,
    detail: reason === '' ? undefined : reason,
    id: delivery.id,
    key: delivery.id,
    lead: { kind: 'attention', word: 'Stopped' },
    members: [delivery.id],
    preview: {
      facts: [...decisions, phaseFact(phase)],
      open: { id: delivery.id, kind: 'delivery' },
      ...stopReason(delivery.hold_reason),
    },
    project,
    projectKey,
    records: 1,
    title: delivery.title,
  };
}

/** Why a guidance change's card is here, the preview's reason. */
export const GUIDANCE_CHANGE_REASON = 'This guidance change waits on your ruling.';

/** What a guidance change's row says it is: "Guidance change. 2 rules." */
export const guidanceChangeWords = (rules: number): string =>
  `Guidance change. ${counted(rules, 'rule', 'rules')}.`;

/** A guidance change that awaits a ruling. Its Open leads to the change's page, where the operator rules on it. */
function guidanceChange(
  { change }: GuidanceChangeRow,
  { project, projectKey }: { project: string; projectKey: string },
): NeedsYouCard {
  return {
    at: change.awaiting_since,
    detail: guidanceChangeWords(change.rules.length),
    id: change.id,
    key: change.id,
    lead: { kind: 'attention', word: 'Your call' },
    members: [change.id],
    preview: {
      facts: [
        { ids: change.rules, label: 'Rules' },
        { label: 'Revision', text: String(change.revision) },
      ],
      open: { id: change.id, kind: 'change' },
      reason: { text: GUIDANCE_CHANGE_REASON },
    },
    project,
    projectKey,
    records: 1,
    title: change.title,
  };
}

/** A task's facts: its parent, its size, and its priority, each when it has one. */
function factsOfTask(task: TaskRow['task']): NeedsYouFact[] {
  return [
    ...(task.parent === null ? [] : [{ label: 'Parent', parent: task.parent, task: task.id }]),
    ...(task.size === undefined || task.size === null
      ? []
      : [{ label: 'Size', text: `${task.size.charAt(0).toUpperCase()}${task.size.slice(1)}` }]),
    ...(task.priority === undefined || task.priority === null
      ? []
      : [{ label: 'Priority', text: task.priority }]),
  ];
}

/** A task card's lead: _Question_ for a question, else the task's status. */
function taskLead(row: TaskRow): NeedsYouLead {
  return row.reason === 'needs_answers'
    ? { kind: 'attention', word: 'Question' }
    : { kind: 'status', status: row.task.status };
}

/** Why a task's card is here, the preview reason's lead sentence. */
export function taskWhy(reason: TaskRow['reason']): string {
  return reason === 'needs_answers' ? 'Needs an answer before it can start.' : 'Blocked on you.';
}

/** What answering a task does: the work a heavy block releases, or what a question's task still waits on. */
function answerLead({ reason, task }: TaskRow, facts: Facts): RecordRuns | undefined {
  const entry = facts.tasks.find(({ id }) => id === task.id);
  if (entry === undefined) {
    return undefined;
  }
  if (reason === 'needs_answers') {
    return stillWaitsLead(entry.awaitingOn);
  }
  return entry.heldUp === null ? undefined : holdingUpLead(entry.heldUp);
}

function taskCard(
  row: TaskRow,
  { facts, project, projectKey }: { facts: Facts; project: string; projectKey: string },
): NeedsYouCard {
  const { task } = row;
  const asks = row.reason === 'needs_answers';
  const said = asks ? row.question : (task.holdReason ?? null);
  const detail = said === null || said.trim() === '' ? undefined : said;
  return {
    action: asks
      ? { kind: 'answer', label: 'Answer…', name: `Answer ${task.id}`, task: task.id }
      : {
          kind: 'reply',
          label: 'Reply…',
          name: `Reply to ${task.id}`,
          task: { id: task.id, reason: detail?.trim() ?? '', title: task.title },
        },
    at: task.updatedAt,
    detail,
    detailLead: answerLead(row, facts),
    id: task.id,
    key: task.id,
    lead: taskLead(row),
    members: [task.id],
    preview: {
      facts: factsOfTask(task),
      open: { id: task.id, kind: 'task' },
      reason: {
        strong: taskWhy(row.reason),
        ...(detail === undefined ? {} : { text: detail }),
      },
    },
    project,
    projectKey,
    records: 1,
    title: task.title,
  };
}

/**
 * The cards with the tasks a page's own read lists as needing you that none of
 * them holds (MMR-992), each after them in that read's order: while the review
 * read is pending, has failed, or lags the page's read, a task Work knows
 * needs you keeps a card. Such a card has what the row says without the
 * review read, its lead, ID, title, age, and why it is here, and no detail
 * and no action, which the review read brings.
 */
export function withKnownTasks(
  cards: readonly NeedsYouCard[],
  rows: readonly NeedsYouRow[],
): NeedsYouCard[] {
  const held = new Set(cards.flatMap((card) => card.members));
  const known = rows.filter((row): row is TaskRow => row.kind === 'task' && !held.has(row.task.id));
  return [...cards, ...known.map(unreadTaskCard)];
}

/**
 * The records the cards and a page's own needs-you rows hold together, once
 * a row the cards cannot show waits beside a known task (MMR-992): a decision
 * or a stopped delivery no card holds, which only the review read brings.
 * Undefined while every row has a card or no known task shows.
 */
export function unshownItems(
  cards: readonly NeedsYouCard[],
  rows: readonly NeedsYouRow[],
): number | undefined {
  const held = new Set(cards.flatMap((card) => card.members));
  const waiting =
    cards.some((card) => card.unread === true) &&
    rows.some((row) => row.kind !== 'task' && !held.has(rowId(row)));
  return waiting ? new Set([...held, ...rows.map(rowId)]).size : undefined;
}

function unreadTaskCard(row: TaskRow): NeedsYouCard {
  const { task } = row;
  return {
    at: task.updatedAt,
    id: task.id,
    key: task.id,
    lead: taskLead(row),
    members: [task.id],
    preview: {
      facts: factsOfTask(task),
      open: { id: task.id, kind: 'task' },
      reason: { strong: taskWhy(row.reason) },
    },
    projectKey: task.id.slice(0, task.id.indexOf('-')),
    records: 1,
    title: task.title,
    unread: true,
  };
}

/** A row's record ID, as the queue names it; `needsYouId` would import the server reads into the deck. */
function rowId(row: NeedsYouRow): string {
  switch (row.kind) {
    case 'task': {
      return row.task.id;
    }
    case 'decision': {
      return row.decision.id;
    }
    case 'delivery': {
      return row.delivery.id;
    }
    case 'guidance_change': {
      return row.change.id;
    }
    default: {
      const unexpected: never = row;
      return unexpected;
    }
  }
}

/** The set a decision row belongs to: its delivery's, or its project's decisions without one. */
function setOf({ decision }: DecisionRow): EntrySet {
  return decision.delivery === null
    ? { key: decision.project_key, kind: 'project' }
    : { id: decision.delivery, kind: 'delivery' };
}

type Placed =
  | { kind: 'row'; row: DeliveryRow | GuidanceChangeRow | TaskRow; project: string }
  | { kind: 'bundle'; bundle: Bundle; project: string };

/**
 * The deck's cards in the needs-you set's one order across projects. Each
 * member's row comes from its project's `needsYou` group; a queue member with
 * no row is skipped.
 */
export function needsYouCards(report: ReviewReport): NeedsYouCard[] {
  const rows = new Map<string, { row: NeedsYouRow; project: string }>();
  for (const group of report.needsYou) {
    for (const row of group.rows) {
      rows.set(`${row.kind}:${rowId(row)}`, { project: group.project.key, row });
    }
  }
  const names = new Map(report.projects.map((project) => [project.key, project.name]));

  const placed: Placed[] = [];
  const bundles = new Map<string, Bundle>();
  for (const member of report.queue) {
    const found = rows.get(`${member.kind}:${member.id}`);
    if (found === undefined) {
      continue;
    }
    const { row, project } = found;
    if (row.kind !== 'decision') {
      placed.push({ kind: 'row', project, row });
      continue;
    }
    const set = setOf(row);
    const held = bundles.get(entryName(set));
    if (held === undefined) {
      const bundle = { at: row.decision.created_at, count: 1, ids: [row.decision.id], set };
      bundles.set(entryName(set), bundle);
      placed.push({ bundle, kind: 'bundle', project });
    } else {
      held.count += 1;
      held.ids.push(row.decision.id);
    }
  }

  const facts = report.needsYouFacts;
  return placed.map((each) => {
    const name = names.get(each.project);
    const project = name ?? each.project;
    if (each.kind === 'bundle') {
      const { bundle } = each;
      const { set } = bundle;
      return set.kind === 'delivery'
        ? deliveryBundle({ ...bundle, set }, { facts, project, projectKey: each.project })
        : projectBundle({ ...bundle, set }, { facts, name });
    }
    const { row } = each;
    if (row.kind === 'delivery') {
      const waiting = bundles.get(entryName({ id: row.delivery.id, kind: 'delivery' }))?.count ?? 0;
      return stoppedDelivery(row, { facts, project, projectKey: each.project, waiting });
    }
    if (row.kind === 'guidance_change') {
      return guidanceChange(row, { project, projectKey: each.project });
    }
    return taskCard(row, { facts, project, projectKey: each.project });
  });
}

/** How many cards need the operator: in all, and by project key, with no entry for a project with none. */
export type NeedsYouCounts = { total: number; byProject: ReadonlyMap<string, number> };

/**
 * The needs-you count shown outside the Needs you page: the sidebar's row, the
 * switcher, and each project's row. It counts cards, as Home's door does, so a
 * bundle of decisions is one wherever a number stands for it.
 */
export function needsYouCounts(report: ReviewReport): NeedsYouCounts {
  const cards = needsYouCards(report);
  const byProject = new Map<string, number>();
  for (const { projectKey } of cards) {
    byProject.set(projectKey, (byProject.get(projectKey) ?? 0) + 1);
  }
  return { byProject, total: cards.length };
}

/** One project's cards on the Needs you page, in the set's order, and the records they hold. */
export type NeedsYouSection = {
  key: string;
  /** The project's name; a project missing from the report's `projects` shows its key. */
  name: string;
  cards: NeedsYouCard[];
  records: number;
};

/**
 * The Needs you page's sections:
 * one per project, placed at its first card's place in the set's one order,
 * its cards following in that order. A project with no card has no section.
 */
export function needsYouSections(report: ReviewReport): NeedsYouSection[] {
  const names = new Map(report.projects.map((project) => [project.key, project.name]));
  const sections = new Map<string, NeedsYouSection>();
  for (const card of needsYouCards(report)) {
    const held = sections.get(card.projectKey);
    if (held === undefined) {
      sections.set(card.projectKey, {
        cards: [card],
        key: card.projectKey,
        name: names.get(card.projectKey) ?? card.projectKey,
        records: card.records,
      });
    } else {
      held.cards.push(card);
      held.records += card.records;
    }
  }
  return [...sections.values()];
}
