import { notFound, validation } from '../errors';
import { parseIdentity } from '../ids';
import { identityNoun } from '../project-only';
import type { Executor } from './schema';

/* The rules a delivery and a guidance change keep alike when they link follow-ups. */

export type FollowUpEdit = { follow: readonly string[]; unfollow: readonly string[] };

const canonical = (id: string): string => {
  const ref = parseIdentity(id);
  if (ref?.kind === 'node') {
    return `${ref.key}-${String(ref.seq)}`;
  }
  if (ref?.kind === 'seed') {
    return `${ref.key}-s${String(ref.seq)}`;
  }
  return id;
};

/** The two columns a link row names its record in. */
export const followUpColumns = (id: string) => {
  const isSeed = parseIdentity(id)?.kind === 'seed';
  return { seed: isSeed ? id : null, task: isSeed ? null : id };
};

/**
 * The canonical ids of an edit of `owner`'s follow-ups, refused in the
 * contract's order: duplicates, grammar, existence, type, project, and last
 * whether each link in `standing` allows it.
 */
export async function checkedFollowUps(
  ex: Executor,
  owner: { id: string; project: string },
  links: FollowUpEdit,
  standing: readonly string[],
): Promise<{ follow: string[]; unfollow: string[] }> {
  const ids = [...links.unfollow, ...links.follow];
  const named = ids.map(canonical);
  const twice = named.find((id, index) => named.indexOf(id) !== index);
  if (twice !== undefined) {
    throw validation(`the follow-up ${twice} occurs more than once`);
  }
  const refs = ids.map((id) => {
    const ref = parseIdentity(id);
    if (!ref) {
      throw notFound(`${id} doesn't exist`);
    }
    if (ref.kind !== 'node' && ref.kind !== 'seed') {
      throw validation(`${id} is ${identityNoun(ref.kind)}, not a task or seed`);
    }
    return { id: canonical(id), key: ref.key, kind: ref.kind };
  });
  const records = [];
  for (const ref of refs) {
    const board = await ex
      .selectFrom('project')
      .select('archived_at')
      .where('key', '=', ref.key)
      .executeTakeFirst();
    const record =
      ref.kind === 'node'
        ? await ex
            .selectFrom('node')
            .select(['type', 'project_key'])
            .where('id', '=', ref.id)
            .executeTakeFirst()
        : await ex
            .selectFrom('seed')
            .select('project_key')
            .where('id', '=', ref.id)
            .executeTakeFirst();
    if (!board || board.archived_at !== null || !record) {
      throw notFound(`${ref.id} doesn't exist`);
    }
    records.push({ ...ref, record });
  }
  for (const { id, record } of records) {
    if ('type' in record && record.type !== 'task') {
      const article = record.type === 'initiative' ? 'an' : 'a';
      throw validation(`${id} is ${article} ${String(record.type)}, not a task`);
    }
  }
  for (const { id, kind, key } of records) {
    if (kind === 'node' && key !== owner.project) {
      throw validation(`${id} is a task in another project than ${owner.id}`);
    }
  }
  for (const [index, { id }] of records.entries()) {
    const unlink = index < links.unfollow.length;
    if (unlink !== standing.includes(id)) {
      throw validation(`${id} is ${unlink ? 'not linked' : 'already linked'} to ${owner.id}`);
    }
  }
  const checked = records.map(({ id }) => id);
  return {
    follow: checked.slice(links.unfollow.length),
    unfollow: checked.slice(0, links.unfollow.length),
  };
}
