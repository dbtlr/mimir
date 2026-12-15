import type { EngineTree, NodeRef } from '@mimir/contract';

import { subtreeOf } from './ancestry';

/**
 * An artifact's kind (MMR-229, MMR-725): a read-side convention over its tags,
 * not a wire field (ADR 0005 grouping-by-tags). A `kind:` tag names it first;
 * failing that, the first of a fixed list of bare tags does. Every other tag
 * stays a plain tag, so `workspace_unconsolidated` is never a kind.
 */

/** The tag namespace that names an artifact's kind. */
const KIND_PREFIX = 'kind:';

/** The bare tags that name a kind, in the order the Filter sheet offers them. */
const BARE_KIND_TAGS: readonly string[] = [
  'session_summary',
  'spec',
  'plan',
  'mock',
  'investigation',
  'report',
  'spike',
  'audit',
  'verification',
];

const isPrefixedKind = (tag: string) =>
  tag.startsWith(KIND_PREFIX) && tag.length > KIND_PREFIX.length;

/** What a tag says about its kind: the kind, or undefined for a plain tag. */
export function kindTagLabel(tag: string): string | undefined {
  if (isPrefixedKind(tag)) {
    return tag.slice(KIND_PREFIX.length);
  }
  return BARE_KIND_TAGS.includes(tag) ? tag : undefined;
}

/**
 * An artifact's kind and the tags left once the tag naming it is lifted out.
 * A second `kind:` tag, or a bare kind tag after the one read, stays a tag.
 */
export function splitKindTags(tags: readonly string[]): {
  kind: string | undefined;
  rest: string[];
} {
  const kindTag = tags.find(isPrefixedKind) ?? tags.find((tag) => BARE_KIND_TAGS.includes(tag));
  return {
    kind: kindTag === undefined ? undefined : kindTagLabel(kindTag),
    rest: tags.filter((tag) => tag !== kindTag),
  };
}

/** A kind as a word in sentence case: `session_summary` reads "Session summary". */
export function kindName(kind: string): string {
  const words = kind.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The Filter sheet's Kind options, one per kind: the fixed kinds in order, then
 * any `kind:` tag the loaded rows show, then the one the URL chose, so a linked
 * kind always has its pill. `tag` is what the `tag` filter takes; `label` names
 * the kind. The read takes one tag, so a kind filters by one spelling: the
 * URL's, else the rows' `kind:` tag, else the bare tag.
 */
export function kindTagOptions(
  rowTags: readonly (readonly string[])[],
  chosen: string | undefined,
): { tag: string; label: string }[] {
  const tagByKind = new Map<string, string>(BARE_KIND_TAGS.map((tag) => [tag, tag]));
  for (const tag of [...rowTags.flat(), ...(chosen === undefined ? [] : [chosen])]) {
    const kind = kindTagLabel(tag);
    if (kind !== undefined && (isPrefixedKind(tag) || tag === chosen)) {
      tagByKind.set(kind, tag);
    }
  }
  return [...tagByKind].map(([kind, tag]) => ({ label: kindName(kind), tag }));
}

/** The number after an id's hyphen: `MMR-417` → 417. */
const seqOf = (id: string): number => Number(id.slice(id.indexOf('-') + 1));

/**
 * The records an artifact is attached to, in id-number order (the wire sorts
 * them as text, putting MMR-10 before MMR-9), each with the title and status
 * the project tree adds when it can place the record; one it cannot (a seed,
 * or a record of another project) keeps its bare id.
 */
export function attachedRefs(ids: readonly string[], tree: EngineTree | undefined): NodeRef[] {
  return ids
    .toSorted((a, b) => seqOf(a) - seqOf(b))
    .map((id) => {
      const node = tree === undefined ? undefined : subtreeOf(tree, id);
      return node === undefined ? { id } : { id, status: node.status, title: node.title };
    });
}

/** How many records a wide Artifacts row names before "and N more" (MMR-979). */
const ON_NAMED = 2;

/**
 * The records a wide Artifacts row names in its On column (MMR-979): every
 * record when there are at most three, else the first two and how many more,
 * so "and 1 more" never stands where the record itself fits.
 */
export function onColumn<T>(records: readonly T[]): { named: T[]; more: number } {
  if (records.length <= ON_NAMED + 1) {
    return { more: 0, named: [...records] };
  }
  return { more: records.length - ON_NAMED, named: records.slice(0, ON_NAMED) };
}

/** How many records an Artifact row's line names before "+N" (DESIGN.md, Day fold). */
export const LINE_NAMED = 3;

/** The line's records once no ID fits (MMR-1011): "On 5 records", "On 1 record". */
export function recordsTotal(count: number): string {
  return `On ${count.toLocaleString('en-US')} ${count === 1 ? 'record' : 'records'}`;
}

/**
 * How many IDs an Artifact row's line names (MMR-1011): `widths` holds the
 * records' width naming one ID, then two, and so on; the most that fit in
 * `room`, or 0 when not even one does and the line gives the total instead.
 */
export function idsThatFit(widths: readonly number[], room: number): number {
  for (let named = widths.length; named > 0; named -= 1) {
    if ((widths[named - 1] ?? Number.POSITIVE_INFINITY) <= room) {
      return named;
    }
  }
  return 0;
}
