import { canonicalSetOrder, canonicalStringOrder } from '../export';
import type { ExportedGuidanceRelation, ExportedGuidanceSource } from '../export';
import { parseIdentity } from '../ids';
import type { RuleLinks } from './store';

const sequence = (id: string): number => {
  const ref = parseIdentity(id);
  return ref === null || ref.kind === 'project' ? 0 : ref.seq;
};

const projectOf = (id: string): string => parseIdentity(id)?.key ?? id;

const isTask = (id: string): boolean => parseIdentity(id)?.kind === 'node';

const bySource = (a: string, b: string): number =>
  Number(isTask(b)) - Number(isTask(a)) || sequence(a) - sequence(b);

/**
 * A rule's links in the order every answer and history row lists them: tags in
 * text order, related rules by sequence, and source tasks before artifacts, each
 * by sequence. Sorted here because each database collates text its own way.
 */
export function orderedLinks({ related, sources, tags }: RuleLinks): RuleLinks {
  return {
    related: related.toSorted((a, b) => sequence(a) - sequence(b)),
    sources: sources.toSorted(bySource),
    tags: canonicalSetOrder(tags),
  };
}

/**
 * A change's linked work in the order every answer, history row and export lists
 * it: tasks by sequence, then seeds by project and sequence.
 */
export const orderedFollowUps = (ids: readonly string[]): string[] =>
  ids.toSorted(
    (a, b) =>
      Number(isTask(b)) - Number(isTask(a)) ||
      canonicalStringOrder(projectOf(a), projectOf(b)) ||
      sequence(a) - sequence(b),
  );

/** The rules a task check names, by their sequence, in every answer and export. */
export const orderedByRule = <Row extends { rule: string }>(rows: readonly Row[]): Row[] =>
  rows.toSorted((a, b) => sequence(a.rule) - sequence(b.rule));

/** Exported sources in the order {@link orderedLinks} gives them. */
export const orderedSources = (sources: readonly ExportedGuidanceSource[]) =>
  sources.toSorted((a, b) => bySource(a.task ?? a.artifact ?? '', b.task ?? b.artifact ?? ''));

/** Related pairs by project, then by the sequence of each rule. */
export const orderedRelations = (pairs: readonly ExportedGuidanceRelation[]) =>
  pairs.toSorted(
    (a, b) =>
      canonicalStringOrder(projectOf(a.rule_id), projectOf(b.rule_id)) ||
      sequence(a.rule_id) - sequence(b.rule_id) ||
      sequence(a.related_id) - sequence(b.related_id),
  );
