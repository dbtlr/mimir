import type { Expression, Transaction } from 'kysely';

import type { StreamedBody } from '../transfer-source';
import { insertBatched } from './batch';
import type { StoreDialect } from './dialect';
import type { DB } from './schema';

/**
 * The artifact bodies of one import, staged inside its transaction (MMR-953).
 *
 * A board's artifact bodies are most of its bytes, so the import never holds
 * them: each body goes into a temporary table as the document streams in, and
 * the artifacts are written from it once the document has been validated. The
 * table is created in the import's transaction and dropped before it commits,
 * so a refused or previewed import rolls it back with everything else. It is
 * temporary on both engines, so it lives in the connection's own temporary
 * store, which spills to disk: Postgres's temporary buffers, and SQLite's
 * temporary database, which the SQLite client keeps in a file (see
 * `setConnectionPragmas` in store-sqlite/client.ts).
 *
 * The portable builder spells every statement here, so no dialect member is
 * needed beyond the bind-parameter ceiling the inserts chunk under.
 */
type Staging = { import_artifact_body: { id: string; content: string } };

const TABLE = 'import_artifact_body';

export type BodyStaging = {
  /** Stage `bodies`, the last one standing when one identity comes twice. */
  stage: (bodies: readonly StreamedBody[]) => Promise<void>;
  /** The staged body of artifact `id`, as an expression a write reads it through. */
  bodyOf: (id: string) => Expression<string>;
  /** The artifacts the target stores with a body other than the staged one. */
  differing: () => Promise<ReadonlySet<string>>;
  /** Drop the table, before the transaction commits. */
  close: () => Promise<void>;
};

/** Create the staging table in `tx`, the import's write transaction. */
export async function openBodyStaging(
  tx: Transaction<DB>,
  dialect: StoreDialect,
): Promise<BodyStaging> {
  const staged = tx.withTables<Staging>();
  await staged.schema
    .createTable(TABLE)
    .temporary()
    .addColumn('id', 'text', (column) => column.primaryKey())
    .addColumn('content', 'text', (column) => column.notNull())
    .execute();
  return {
    bodyOf: (id) => staged.selectFrom(TABLE).select('content').where('id', '=', id).$asScalar(),
    close: async () => {
      await staged.schema.dropTable(TABLE).execute();
    },
    differing: async () => {
      const rows = await staged
        .selectFrom(TABLE)
        .innerJoin('artifact', 'artifact.id', `${TABLE}.id`)
        .select(`${TABLE}.id`)
        .whereRef('artifact.content', '<>', `${TABLE}.content`)
        .execute();
      return new Set(rows.map((row) => row.id));
    },
    stage: async (bodies) => {
      // A repeated identity is refused by validation once the document has
      // been read; until then the later body stands, as it would in a parse.
      const rows = [...new Map(bodies.map((body) => [body.id, body])).values()];
      await insertBatched(rows, dialect.maxParameters, (chunk) =>
        staged
          .insertInto(TABLE)
          .values(chunk)
          .onConflict((conflict) =>
            conflict.column('id').doUpdateSet((eb) => ({ content: eb.ref('excluded.content') })),
          )
          .execute(),
      );
    },
  };
}
