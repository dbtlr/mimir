import { ENDED_TASK_LIFECYCLES } from '../deliveries/membership';
import { inLists } from './batch';
import type { StoreDialect } from './dialect';
import type { Executor } from './schema';

/**
 * The members of each named delivery, in task sequence order. The caller names
 * only non-terminal deliveries, since a terminal one has no members; of the
 * tasks naming one, the live ones are its members.
 */
export async function membersOf(
  ex: Executor,
  dialect: StoreDialect,
  ids: readonly string[],
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const chunk of inLists(ids, dialect.maxParameters)) {
    const rows = await ex
      .selectFrom('node')
      .select(['id', 'delivery'])
      .where('delivery', 'in', chunk)
      .where('lifecycle', 'not in', ENDED_TASK_LIFECYCLES)
      .orderBy('seq')
      .execute();
    for (const row of rows) {
      if (row.delivery !== null) {
        out.get(row.delivery)?.push(row.id);
      }
    }
  }
  return out;
}
