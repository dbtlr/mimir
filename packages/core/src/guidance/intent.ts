import type {
  EngineInput,
  GuidanceChangeRow,
  GuidanceChangeView,
  GuidanceDraftInput,
  GuidanceRulesView,
  GuidanceRuleView,
  GuidanceSearchView,
} from '@mimir/contract';
import { storedTags } from '@mimir/contract';

import { requireText } from '../engine-input';
import { notFound, projectNotFound, validation } from '../errors';
import { parseIdentity } from '../ids';
import { queryTerms, searchRequest, snippet } from '../search/intent';
import type { Store } from '../store';
import { now } from '../time';
import { wordsEditedSince } from './changed-since';
import { newRule, planDraft, requireTitle } from './drafts';
import type { DraftContent } from './drafts';
import { orderedLinks } from './links';
import {
  heldElsewhere,
  missing,
  neverInForce,
  notHeld,
  onlyRule,
  staleWords,
  staysInForce,
  stillReplaced,
} from './refusals';
import { answer, changeRef, openChange, requireRuleOf, ruleRef, sessionOf } from './scope';
import type { GuidanceWriter, StoredChange, StoredDraft, StoredRule } from './store';

/** A rule named inside a write on `project`'s board, which must be on it too. */
async function ruleIn(w: GuidanceWriter, project: string, id: string): Promise<StoredRule> {
  requireRuleOf(project, id);
  const rule = await w.loadRule(id);
  if (rule === undefined) {
    throw missing(id);
  }
  return rule;
}

/** A task or an artifact of `project`, which a rule may have come from. */
async function requireSource(w: GuidanceWriter, project: string, id: string): Promise<void> {
  const ref = parseIdentity(id);
  if ((ref?.kind !== 'node' && ref?.kind !== 'artifact') || ref.key !== project) {
    throw validation(`${id} is not a task or an artifact of ${project}`);
  }
  const record = await w.sourceRecord(id);
  if (record === undefined) {
    throw missing(id);
  }
  if (record !== 'task' && record !== 'artifact') {
    throw validation(`${id} is a ${record}, not a task or an artifact`);
  }
}

/** One write to a change's drafts: where it lands, who made it, and when. */
type DraftWrite = { at: string; change: string; project: string; session: string | null };

/** Put a new rule on the board with its links, and return its id. */
async function fileRule(
  w: GuidanceWriter,
  { at, project }: DraftWrite,
  input: GuidanceDraftInput,
  kind: StoredRule['kind'],
): Promise<string> {
  const related = [...new Set(input.related)];
  const sources = [...new Set(input.sources)];
  for (const id of related) {
    await ruleIn(w, project, id);
  }
  for (const id of sources) {
    await requireSource(w, project, id);
  }
  const rule = await w.insertRule({ at, kind });
  await w.replaceLinks(
    rule,
    { related: [], sources: [], tags: [] },
    { related, sources, tags: storedTags(input.tags ?? []) },
  );
  return rule;
}

/** Refuse a `replaces` that names no other rule of the project, before the draft is stored. */
async function requireOtherRule(
  w: GuidanceWriter,
  project: string,
  rule: string,
  { replaces }: DraftContent,
): Promise<void> {
  if (replaces === rule) {
    throw validation(`${rule} cannot replace itself`, 'name the retired rule it replaces');
  }
  if (replaces !== null) {
    await ruleIn(w, project, replaces);
  }
}

async function join(
  w: GuidanceWriter,
  { at, change, project, session }: DraftWrite,
  rule: string,
  content: DraftContent,
  base_version: number | null,
): Promise<void> {
  await requireOtherRule(w, project, rule, content);
  await w.insertDraft({ ...content, at, base_version, change_id: change, rule_id: rule });
  await w.appendHistory({
    at,
    change_id: change,
    kind: 'member',
    rule_id: rule,
    session,
    to_value: 'added',
  });
}

/** Refuse to let go of a retirement that another draft in the change relies on. */
async function requireUnreplaced(w: GuidanceWriter, draft: StoredDraft): Promise<void> {
  const dependent = (await w.heldDrafts(draft.change_id)).find(
    (beside) => beside.replaces === draft.rule_id,
  );
  if (dependent !== undefined) {
    throw stillReplaced(draft.rule_id, dependent.rule_id);
  }
}

/** Apply one draft input, and return the rule it wrote, or null when it changed nothing. */
async function applyDraft(
  w: GuidanceWriter,
  write: DraftWrite,
  input: GuidanceDraftInput,
): Promise<string | null> {
  if (input.rule === undefined) {
    const { content, kind } = newRule(input);
    const rule = await fileRule(w, write, input, kind);
    await join(w, write, rule, content, null);
    return rule;
  }
  const rule = await ruleIn(w, write.project, input.rule);
  if (rule.holder !== null && rule.holder.id !== write.change) {
    throw heldElsewhere(rule.id, rule.holder);
  }
  const plan = planDraft(write.change, rule, input);
  if (plan.kind === 'nothing') {
    return null;
  }
  await w.updateRule(rule.id, { updated_at: write.at });
  if (plan.kind === 'join') {
    await join(w, write, rule.id, plan.content, plan.base_version);
    return rule.id;
  }
  const { content, prior } = plan;
  if (prior.action === 'retire') {
    await requireUnreplaced(w, prior);
  }
  await requireOtherRule(w, write.project, rule.id, content);
  await w.saveDraft(prior.id, { ...content, at: write.at, edit: prior.edit + 1 });
  await w.appendHistory({
    at: write.at,
    change_id: write.change,
    from_value: String(prior.edit),
    kind: 'draft',
    rule_id: rule.id,
    session: write.session,
    to_value: String(prior.edit + 1),
  });
  return rule.id;
}

/**
 * Check what each written draft says it replaces, once every draft of the write
 * is in place: a rule in force may be replaced only by the change that retires it.
 */
async function requireReplaceable(
  w: GuidanceWriter,
  { change, project }: DraftWrite,
  written: readonly string[],
): Promise<void> {
  const held = await w.heldDrafts(change);
  for (const { replaces, rule_id } of held) {
    if (replaces === null || !written.includes(rule_id)) {
      continue;
    }
    const replaced = await ruleIn(w, project, replaces);
    if (replaced.retired_at !== null) {
      continue;
    }
    if (replaced.current === null) {
      throw neverInForce(replaces);
    }
    if (!held.some((beside) => beside.rule_id === replaces && beside.action === 'retire')) {
      throw staysInForce(replaces);
    }
  }
}

export function openGuidance(
  store: Store,
  input: EngineInput<'guidanceOpen'>,
): Promise<GuidanceChangeView> {
  const session = sessionOf(store, input.session);
  requireTitle(input.title);
  requireText(input.reason, 'reason');
  const named = input.drafts.flatMap(({ rule }) => (rule === undefined ? [] : [rule]));
  const twice = named.find((rule, index) => named.indexOf(rule) !== index);
  if (twice !== undefined) {
    throw validation(`${twice} is drafted twice`, 'give each rule one draft');
  }
  return store.guidance.open(input.project, async (w) => {
    const at = now();
    const change = await w.insertChange({ at, reason: input.reason, title: input.title });
    const write = { at, change, project: input.project, session };
    const written: string[] = [];
    for (const draft of input.drafts) {
      const rule = await applyDraft(w, write, draft);
      written.push(...(rule === null ? [] : [rule]));
    }
    await requireReplaceable(w, write, written);
    return answer(w.readChange(change), change);
  });
}

/** Count one more edit that a check of the change would have to read again. */
const revise = (w: GuidanceWriter, change: StoredChange, at: string): Promise<void> =>
  w.updateChange(change.id, { revision: change.revision + 1, updated_at: at });

export function draftGuidance(
  store: Store,
  input: EngineInput<'guidanceDraft'>,
): Promise<GuidanceChangeView> {
  const session = sessionOf(store, input.session);
  const ref = changeRef(input.id);
  return store.guidance.write(ref, async (w) => {
    const change = await openChange(w, ref.id);
    const write = { at: now(), change: ref.id, project: ref.project, session };
    const written = await applyDraft(w, write, input.draft);
    if (written !== null) {
      await requireReplaceable(w, write, [written]);
      await revise(w, change, write.at);
    }
    return answer(w.readChange(ref.id), ref.id);
  });
}

export function removeGuidance(
  store: Store,
  input: EngineInput<'guidanceRemove'>,
): Promise<GuidanceChangeView> {
  const session = sessionOf(store, input.session);
  const ref = changeRef(input.id);
  return store.guidance.write(ref, async (w) => {
    const change = await openChange(w, ref.id);
    const rule = await ruleIn(w, ref.project, input.rule);
    const held = await w.heldDrafts(ref.id);
    const draft = held.find(({ rule_id }) => rule_id === rule.id);
    if (draft === undefined) {
      throw notHeld(rule.id, ref.id);
    }
    if (held.length === 1) {
      throw onlyRule(rule.id, ref.id);
    }
    await requireUnreplaced(w, draft);
    const at = now();
    await w.removeDraft(draft.id);
    await w.appendHistory({
      at,
      change_id: ref.id,
      kind: 'member',
      rule_id: rule.id,
      session,
      to_value: 'removed',
    });
    await w.updateRule(rule.id, { updated_at: at });
    await revise(w, change, at);
    return answer(w.readChange(ref.id), ref.id);
  });
}

/** Both sides of an edit as a `field` row stores them, or null when nothing differs. */
function fieldEdit<T extends object>(
  prior: T,
  next: { [K in keyof T]?: T[K] },
): { from_value: string; to_value: string } | null {
  const edited = Object.entries(next)
    .filter(
      ([field, value]) =>
        value !== undefined && JSON.stringify(value) !== JSON.stringify(Reflect.get(prior, field)),
    )
    .map(([field]) => field)
    .toSorted();
  const side = (values: object) =>
    JSON.stringify(Object.fromEntries(edited.map((field) => [field, Reflect.get(values, field)])));
  return edited.length === 0 ? null : { from_value: side(prior), to_value: side(next) };
}

export function editGuidanceChange(
  store: Store,
  { id, reason, revision: named, title, ...input }: EngineInput<'guidanceEditChange'>,
): Promise<GuidanceChangeView> {
  const session = sessionOf(store, input.session);
  const ref = changeRef(id);
  if (title === undefined && reason === undefined) {
    throw validation('empty change edit', 'pass a title, a reason, or both');
  }
  if (title !== undefined) {
    requireTitle(title);
  }
  if (reason !== undefined) {
    requireText(reason, 'reason');
  }
  return store.guidance.write(ref, async (w) => {
    const change = await openChange(w, id);
    const next = { reason: reason ?? change.reason, title: title ?? change.title };
    const edit = fieldEdit({ reason: change.reason, title: change.title }, next);
    if (edit !== null) {
      const { revision } = change;
      const since = wordsEditedSince(await w.loadLog(id), { named, revision });
      const unseen = (['reason', 'title'] as const).some(
        (field) => next[field] !== change[field] && since.includes(field),
      );
      if (unseen || named > revision) {
        throw staleWords(change, named, since);
      }
      const at = now();
      await w.updateChange(id, { ...next, revision: change.revision + 1, updated_at: at });
      await w.appendHistory({ ...edit, at, change_id: id, kind: 'field', session });
    }
    return answer(w.readChange(id), id);
  });
}

/** Link or unlink the work a change calls for. No check reads it, so the revision stays. */
export function followUpGuidance(
  store: Store,
  { follow_ups: follow = [], id, unfollow_ups: unfollow = [] }: EngineInput<'guidanceFollowUps'>,
): Promise<GuidanceChangeView> {
  const ref = changeRef(id);
  if (follow.length + unfollow.length === 0) {
    throw validation('no follow-up to link or unlink', 'pass follow_ups, unfollow_ups, or both');
  }
  return store.guidance.write(ref, async (w) => {
    if ((await w.loadChange(id)) === undefined) {
      throw missing(id);
    }
    const { after, before } = await w.editFollowUps(id, { follow, unfollow });
    const edit = fieldEdit({ follow_ups: before }, { follow_ups: after });
    if (edit !== null) {
      const at = now();
      await w.updateChange(id, { updated_at: at });
      await w.appendHistory({ ...edit, at, change_id: id, kind: 'field' });
    }
    return answer(w.readChange(id), id);
  });
}

/** What one list becomes: `add` joined, `remove` taken out, naming nothing in both. */
function amended(
  prior: readonly string[],
  add: readonly string[] = [],
  remove: readonly string[] = [],
): string[] {
  const both = add.find((value) => remove.includes(value));
  if (both !== undefined) {
    throw validation(`${both} is both added and taken away`, 'name it once');
  }
  return [...new Set([...prior, ...add])].filter((value) => !remove.includes(value));
}

export function editGuidanceRule(
  store: Store,
  { id, kind, ...lists }: EngineInput<'guidanceEditRule'>,
): Promise<GuidanceRuleView> {
  const ref = ruleRef(id);
  if (kind === undefined && Object.values(lists).every((list) => (list?.length ?? 0) === 0)) {
    throw validation('empty rule edit', 'pass a kind, or tags or links to add or take away');
  }
  return store.guidance.write(ref, async (w) => {
    const rule = await ruleIn(w, ref.project, id);
    for (const other of [...(lists.relate ?? []), ...(lists.unrelate ?? [])]) {
      if (other === id) {
        throw validation(`${id} cannot be related to itself`, 'name another rule');
      }
      await ruleIn(w, ref.project, other);
    }
    for (const source of [...(lists.source ?? []), ...(lists.unsource ?? [])]) {
      await requireSource(w, ref.project, source);
    }
    const prior = await w.loadLinks(id);
    const next = orderedLinks({
      related: amended(prior.related, lists.relate, lists.unrelate),
      sources: amended(prior.sources, lists.source, lists.unsource),
      tags: amended(prior.tags, storedTags(lists.tag ?? []), lists.untag),
    });
    const edit = fieldEdit({ kind: rule.kind, ...prior }, { kind: kind ?? rule.kind, ...next });
    if (edit !== null) {
      const at = now();
      await w.replaceLinks(id, prior, next);
      await w.updateRule(id, { kind: kind ?? rule.kind, updated_at: at });
      await w.appendHistory({ ...edit, at, kind: 'field', rule_id: id });
    }
    return answer(w.readRule(id), id);
  });
}

export async function readGuidanceRule(
  store: Store,
  { id, ...options }: EngineInput<'getGuidanceRule'>,
): Promise<GuidanceRuleView> {
  const rule = await answer(store.guidance.readRule(ruleRef(id).id, options), id);
  if (options.version !== undefined && rule.version === null) {
    throw notFound(`${id} v${String(options.version)} doesn't exist`);
  }
  return rule;
}

export function readGuidanceChange(
  store: Store,
  { id, ...options }: EngineInput<'getGuidanceChange'>,
): Promise<GuidanceChangeView> {
  return answer(store.guidance.readChange(changeRef(id).id, options), id);
}

async function requireActiveProject(store: Store, key: string): Promise<void> {
  if (!(await store.loadProjects()).some((p) => p.key === key && p.archived_at === null)) {
    throw projectNotFound(key);
  }
}

export async function listGuidanceRules(
  store: Store,
  input: EngineInput<'guidanceRules'>,
): Promise<GuidanceRulesView> {
  await requireActiveProject(store, input.project);
  for (const id of [input.related, input.replaces]) {
    if (id !== undefined) {
      requireRuleOf(input.project, id);
      await answer(store.guidance.readRule(id), id);
    }
  }
  return store.guidance.listRules(input);
}

/** Find rules in force by their text, or with `history`, the text that is not in force. */
export async function searchGuidance(
  store: Store,
  input: EngineInput<'guidanceSearch'>,
): Promise<GuidanceSearchView> {
  const { limit, query } = searchRequest(input);
  await requireActiveProject(store, input.project);
  const { terms, words } = queryTerms(query);
  const found = await store.guidance.searchRules({
    history: input.history === true,
    limit,
    project: input.project,
    terms,
    words,
  });
  return {
    ...found,
    hits: found.hits.map(({ body, ...hit }) =>
      hit.match === 'title' ? hit : Object.assign(hit, { snippet: snippet(body, words) }),
    ),
  };
}

export async function listGuidanceChanges(
  store: Store,
  input: EngineInput<'guidanceChanges'>,
): Promise<GuidanceChangeRow[]> {
  await requireActiveProject(store, input.project);
  return store.guidance.listChanges(input);
}
