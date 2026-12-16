import type { Expression, Kysely, RawBuilder, SqlBool, Transaction } from 'kysely';

import type { MigrationStatements } from './migrations';
import type { DB, Executor, Stored } from './schema';

/**
 * The dialect seam of the shared SQL store (ADR 0032 Decision 2) — everything
 * the store's query code cannot say once for every database.
 *
 * The query code under `core/store-sql` is plain Kysely builder code; a dialect
 * supplies the transaction and retry policy, the schema-version probe and the
 * upgrade lock, the DDL, the few statements no portable form exists for, the
 * column shapes that differ by driver, and the reading of driver errors. The
 * connection itself is not here: a backend builds its `Kysely<DB>` and hands it
 * in beside its dialect.
 *
 * Named `StoreDialect` so it never reads as Kysely's own `Dialect`, which is
 * the driver plumbing one layer down.
 */
export type StoreDialect = {
  /** How the backend names itself in the schema gate's refusals ("the Postgres store …"). */
  label: string;

  /**
   * Run `fn` as one write transaction that either lands whole or not at all,
   * however many writers contend — replaying it, if the dialect's isolation
   * aborts rather than blocks. Behind `Store.transact` and every slice's write.
   */
  write: <T>(db: Kysely<DB>, fn: (tx: Transaction<DB>) => Promise<T>) => Promise<T>;

  /**
   * Run `fn` over one consistent snapshot: the bulk read is several queries the
   * core derives over as one projection, so no write may land between them.
   */
  snapshot: <T>(db: Kysely<DB>, fn: (tx: Transaction<DB>) => Promise<T>) => Promise<T>;

  /**
   * Check every deferred constraint now. An import preview rolls back instead
   * of committing, so this stands in for the COMMIT that would otherwise check
   * them (MMR-380).
   */
  checkDeferredConstraints: (tx: Transaction<DB>) => Promise<void>;

  /**
   * Inside a `write`, wait until no other run admission is in flight, and
   * hold that exclusion until the transaction ends (ADR 0041). Admission sums
   * the day's charged tokens and then inserts; two admissions interleaving
   * there could both fit a budget only one fits. The first statement of an
   * admission's transaction.
   */
  lockRunAdmission: (tx: Transaction<DB>) => Promise<void>;

  /**
   * The database server's clock, `offsetMs` from now, as a stored instant: ISO
   * 8601 with milliseconds and a Z, the format `Date#toISOString` writes. Run
   * liveness (heartbeats and the stale cutoff) reads it so hosts need not
   * agree on wall time (ADR 0041).
   */
  databaseInstant: (offsetMs?: number) => Expression<string>;

  /**
   * A stored instant column as its sort key at full precision, or null when
   * it holds no instant (MMR-822). The store writes canonical instants, but an
   * import copies a log row's `at` as it stands, so a read that compares or
   * orders imported instants compares this key, never the raw text.
   *
   * An instant is `YYYY-MM-DDTHH:MM:SS`, an optional fraction of 1 to 9
   * digits, and `Z` or an offset from `-14:00` to `+14:00`. Its date and time
   * must name a real calendar moment (no February 30, no 24:00, no leap
   * second), and its UTC year must be 0100 to 9999, the range of Mimir's
   * canonical instants (`MIN_YEAR` in `../time`): an extended `+010000` year
   * is no instant. The key is the UTC date and time and the fraction padded
   * to nine digits, `YYYY-MM-DDTHH:MM:SS.fffffffff`, so keys compare as text
   * and `…T04:00:20.0001-05:00` sorts after `…T09:00:20.000Z`.
   */
  instant: (value: Expression<string>) => RawBuilder<string | null>;

  /** The element count of a JSON array column (`brief.pieces`). */
  jsonArrayLength: (value: Expression<unknown>) => Expression<number>;

  /** The size in bytes of a text value, counted without decoding it and past any NUL. */
  textBytes: (value: Expression<string>) => RawBuilder<number>;

  /** Is this driver error a unique-key violation? */
  isUniqueViolation: (error: unknown) => boolean;

  /**
   * Does the store carry a `schema_version` table? Absence is PROBED, never
   * caught from a failed select (see `readSchemaVersion`).
   */
  hasSchemaVersionTable: (ex: Executor) => Promise<boolean>;

  /**
   * Run one migration step in a transaction that excludes every other upgrade
   * of the same store, so two processes upgrading at once serialize rather
   * than interleave.
   */
  upgrade: <T>(db: Kysely<DB>, fn: (tx: Transaction<DB>) => Promise<T>) => Promise<T>;

  /** Each migration's literal DDL in this dialect, by migration name. */
  migrations: MigrationStatements;

  /**
   * What the schema gate tells the operator to do about a store with no
   * schema, or one behind this binary — restarting the host that owns a shared
   * store, or reopening a local store that migrates on open.
   */
  schemaRemedy: { missing: string; behind: string };

  /**
   * The bind parameters one statement may carry. Batched inserts and `IN`
   * lists are chunked under it (see `./batch`).
   */
  maxParameters: number;

  /** The column shapes that differ by driver (see {@link Stored}). */
  codecs: ValueCodecs;

  /**
   * Does `text` hold `word` as a whole word (MMR-447)? `word` is a lowercase
   * ASCII alphanumeric run; a word boundary is the text's edge or any other
   * character, matched case-insensitively. A null `text` never matches. The
   * one matching rule no portable SQL spells: Postgres has a regex operator,
   * SQLite has none.
   */
  wholeWord: (text: Expression<string | null>, word: string) => Expression<SqlBool>;
};

/** One column shape: the value the store speaks, and the form the driver stores. */
export type Codec<T> = {
  encode: (value: T) => Stored<T>;
  decode: (stored: Stored<T>) => T;
};

/**
 * The codecs for every column whose JS shape differs by driver. A dialect
 * whose driver already speaks the store's shape implements them as identity.
 */
export type ValueCodecs = {
  /** A boolean column (`next_present`, `open_ended`). */
  bool: Codec<boolean>;
  /** A list-of-text column (`seed.spawned`, `scratchpad.anchors`). */
  list: Codec<string[]>;
  /** A JSON document column (`handles`, `journal`, `agenda`). */
  json: {
    encode: <T>(value: T) => Stored<T>;
    decode: <T>(stored: Stored<T>) => T;
  };
};

/** An instant key (`StoreDialect.instant`) as the instant it shows: to the millisecond, in UTC. */
export function shownInstant(key: string): string {
  return `${key.slice(0, 23)}Z`;
}
