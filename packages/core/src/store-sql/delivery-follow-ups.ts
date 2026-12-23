import { checkedFollowUps, followUpColumns } from './follow-up-links';
import type { FollowUpEdit } from './follow-up-links';
import type { Executor } from './schema';
import { toRowId } from './schema';

/** Visible rows only: archive hides both standing links and their events. */
export async function visibleFollowUps(ex: Executor, delivery: string) {
  const rows = await ex
    .selectFrom('delivery_follow_up as link')
    .leftJoin('node', 'node.id', 'link.task')
    .leftJoin('seed', 'seed.id', 'link.seed')
    .innerJoin('project', (join) =>
      join.on((eb) =>
        eb.or([
          eb('project.key', '=', eb.ref('node.project_key')),
          eb('project.key', '=', eb.ref('seed.project_key')),
        ]),
      ),
    )
    .select([
      'link.id',
      'link.task',
      'link.seed',
      'link.linked_at',
      'link.unlinked_at',
      'seed.title as seed_title',
      'seed.lifecycle as seed_lifecycle',
    ])
    .where('link.delivery_id', '=', delivery)
    .where('project.archived_at', 'is', null)
    .orderBy('link.id')
    .execute();
  return rows.flatMap((row) => {
    const record = row.task ?? row.seed;
    if (record === null) {
      return [];
    }
    const { seed_lifecycle, seed_title, ...link } = row;
    // A seed's title and lifecycle ride the join, so a read costs no query per seed.
    const seed =
      row.seed !== null && seed_title !== null && seed_lifecycle !== null
        ? { lifecycle: seed_lifecycle, title: seed_title }
        : null;
    return [{ ...link, id: toRowId(row.id), record, seed }];
  });
}

/** Unlink and link in caller order, once every id passes {@link checkedFollowUps}. */
export async function writeFollowUps(
  ex: Executor,
  delivery: string,
  project: string,
  links: FollowUpEdit,
  at: string,
) {
  const standing = await ex
    .selectFrom('delivery_follow_up')
    .selectAll()
    .where('delivery_id', '=', delivery)
    .where('unlinked_at', 'is', null)
    .execute();
  const { follow, unfollow } = await checkedFollowUps(
    ex,
    { id: delivery, project },
    links,
    standing.flatMap(({ seed, task }) => task ?? seed ?? []),
  );
  for (const row of standing) {
    if (unfollow.includes(row.task ?? row.seed ?? '')) {
      await ex
        .updateTable('delivery_follow_up')
        .set({ unlinked_at: at < row.linked_at ? row.linked_at : at })
        .where('id', '=', row.id)
        .execute();
    }
  }
  for (const id of follow) {
    await ex
      .insertInto('delivery_follow_up')
      .values({
        ...followUpColumns(id),
        delivery_id: delivery,
        linked_at: at,
        unlinked_at: null,
      })
      .execute();
  }
}
