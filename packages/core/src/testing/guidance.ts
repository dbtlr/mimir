import type { Kysely } from 'kysely';

import type { DB } from '../store-sql/schema';

/**
 * Put an open change in force, as the approval that MMR-1104 builds will: each
 * reworded or added rule gets its next version, each retired one its instant,
 * and the change closes as approved with its drafts. Test-only: no Engine
 * method settles a change yet, and `@mimir/core` does not export this.
 */
export async function settleGuidanceChange(
  { db }: { db: Kysely<DB> },
  change: string,
  at = new Date().toISOString(),
): Promise<void> {
  await db.transaction().execute(async (tx) => {
    const drafts = await tx
      .selectFrom('guidance_draft')
      .selectAll()
      .where('change_id', '=', change)
      .where('state', '=', 'held')
      .orderBy('id')
      .execute();
    if (drafts.length === 0) {
      throw new Error(`${change} is not an open change with drafts`);
    }
    for (const draft of drafts) {
      const { applies_to, rule_id, title, why, wording } = draft;
      const retired = draft.action === 'retire';
      if (!retired) {
        if (title === null || wording === null || applies_to === null || why === null) {
          throw new Error(`the draft of ${rule_id} has no text`);
        }
        await tx
          .insertInto('guidance_version')
          .values({
            applies_to,
            change_id: change,
            replaces: draft.replaces,
            rule_id,
            settled_at: at,
            title,
            version: (draft.base_version ?? 0) + 1,
            why,
            wording,
          })
          .execute();
      }
      await tx
        .updateTable('guidance_rule')
        .set({ updated_at: at, ...(retired ? { retired_at: at } : {}) })
        .where('id', '=', rule_id)
        .execute();
    }
    await tx
      .updateTable('guidance_draft')
      .set({ state: 'closed' })
      .where('change_id', '=', change)
      .where('state', '=', 'held')
      .execute();
    await tx
      .updateTable('guidance_change')
      .set({ lifecycle: 'approved', updated_at: at })
      .where('id', '=', change)
      .execute();
    await tx
      .insertInto('guidance_history')
      .values({
        at,
        caller: 'console',
        change_id: change,
        from_value: 'open',
        kind: 'lifecycle',
        reason: null,
        rule_id: null,
        session: null,
        to_value: 'approved',
      })
      .execute();
  });
}
