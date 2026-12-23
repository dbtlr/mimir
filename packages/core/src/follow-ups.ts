import type { DerivationSet } from './derive';
import { findNodeInSet, nodeStatusWord } from './derive';
import { parseIdentity } from './ids';

/** A linked task or seed, with the seed's own words when it is one. */
type FollowUpLink = { id: string; seed: { lifecycle: string; title: string } | null };

/**
 * What each record a delivery or a guidance change links says now. One
 * derivation serves every linked task's status word, and none is loaded when
 * only seeds are linked.
 */
export async function describeFollowUps<Link extends FollowUpLink>(
  links: readonly Link[],
  loadSet: () => DerivationSet | Promise<DerivationSet>,
): Promise<(Omit<Link, 'seed'> & { status: string; title: string })[]> {
  const set = links.some(({ id }) => parseIdentity(id)?.kind !== 'seed')
    ? await loadSet()
    : undefined;
  return links.flatMap(({ seed, ...link }) => {
    if (seed !== null) {
      return [{ ...link, status: seed.lifecycle, title: seed.title }];
    }
    // A task the derivation cannot see (archived between reads) is left out, as archived boards are.
    const task = set === undefined ? null : findNodeInSet(set, link.id);
    return set === undefined || !task || set.archivedProjects.has(task.project_id)
      ? []
      : [{ ...link, status: nodeStatusWord(set, task), title: task.title }];
  });
}
