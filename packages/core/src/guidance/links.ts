import { canonicalSetOrder } from '../export';
import { parseIdentity } from '../ids';
import type { RuleLinks } from './store';

const sequence = (id: string): number => {
  const ref = parseIdentity(id);
  return ref === null || ref.kind === 'project' ? 0 : ref.seq;
};

const isTask = (id: string): boolean => parseIdentity(id)?.kind === 'node';

/**
 * A rule's links in the order every answer and history row lists them: tags in
 * text order, related rules by sequence, and source tasks before artifacts, each
 * by sequence. Sorted here because each database collates text its own way.
 */
export function orderedLinks({ related, sources, tags }: RuleLinks): RuleLinks {
  return {
    related: related.toSorted((a, b) => sequence(a) - sequence(b)),
    sources: sources.toSorted(
      (a, b) => Number(isTask(b)) - Number(isTask(a)) || sequence(a) - sequence(b),
    ),
    tags: canonicalSetOrder(tags),
  };
}
