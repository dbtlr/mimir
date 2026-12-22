import { encodeCaller } from '@mimir/contract';
import type { Kysely, Selectable } from 'kysely';

import { assertBoardActive } from './archive-lock';
import {
  hashCredential,
  newCredential,
  normalizeClientName,
  USAGE_INTERVAL_MS,
} from './client-credential';
import { conflict, validation } from './errors';
import type { StoreDialect } from './store-sql/dialect';
import type { AccessGrantTable, DB, Executor } from './store-sql/schema';
import { isCanonicalInstant, now } from './time';

/** What a grant lets its client do: read its projects, or read and change them. */
export const ACCESS_LEVELS = ['read', 'write'] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];

/** A stored grant as an operator lists it, without its token's hash. */
export type AccessGrant = Omit<Selectable<AccessGrantTable>, 'projects' | 'token_hash'> & {
  projects: string[];
};
export type NewAccessGrant = {
  name: string;
  projects: string[];
  access: AccessLevel;
  /** The canonical instant the grant stops working; omit it for a grant that does not expire. */
  expiresAt?: string;
};
/** The authority a live token carries at the moment it was verified. */
export type VerifiedGrant = Pick<AccessGrant, 'access' | 'name' | 'projects'>;

/**
 * Access grants, one row per grant ever created. Revoking keeps the row. Creating
 * a grant and a fresh import both refuse a name that would make history credit two
 * grants; a resume import is not checked. Like device tokens, these rows stay
 * outside the Engine and the Store transfer.
 */
export type AccessGrantStore = {
  /** Store a new grant and return its token, which is not stored and cannot be read again. */
  create: (input: NewAccessGrant) => Promise<{ grant: AccessGrant; token: string }>;
  /** Every grant by name: the ones not revoked, or with `all` the revoked ones too. */
  list: (opts?: { all?: boolean }) => Promise<AccessGrant[]>;
  /** Revoke the grant so named; null when none by that name is left to revoke. */
  revoke: (name: string) => Promise<AccessGrant | null>;
  /** The grant a token carries now; null for an unknown, revoked, or expired one alike. */
  verify: (token: string) => Promise<VerifiedGrant | null>;
};

const COLUMNS = [
  'access',
  'created_at',
  'expires_at',
  'last_used_at',
  'name',
  'projects',
  'revoked_at',
] as const;

export function createAccessGrantStore({
  db,
  dialect,
  clock = now,
}: {
  db: Kysely<DB>;
  dialect: StoreDialect;
  clock?: () => string;
}): AccessGrantStore {
  const { list } = dialect.codecs;
  const toGrant = (row: Pick<Selectable<AccessGrantTable>, (typeof COLUMNS)[number]>) => ({
    ...row,
    projects: list.decode(row.projects),
  });
  return {
    create: async (input) => {
      const at = clock();
      const { access, expiresAt = null, name, projects } = checked(input, at);
      return dialect.write(db, async (tx) => {
        await requireActiveProjects(tx, projects);
        if (await historyCredits(tx, name)) {
          throw nameTaken(name);
        }
        const token = newCredential();
        const row = await tx
          .insertInto('access_grant')
          .values({
            access,
            created_at: at,
            expires_at: expiresAt,
            last_used_at: null,
            name,
            projects: list.encode(projects),
            revoked_at: null,
            token_hash: hashCredential(token),
          })
          .onConflict((oc) => oc.column('name').doNothing())
          .returning(COLUMNS)
          .executeTakeFirst();
        if (row === undefined) {
          throw nameTaken(name);
        }
        return { grant: toGrant(row), token };
      });
    },
    list: async ({ all = false } = {}) => {
      let query = db.selectFrom('access_grant').select(COLUMNS).orderBy('name');
      if (!all) {
        query = query.where('revoked_at', 'is', null);
      }
      return (await query.execute()).map(toGrant);
    },
    revoke: async (input) => {
      const row = await dialect.write(db, (tx) =>
        tx
          .updateTable('access_grant')
          .set({ revoked_at: clock() })
          .where('name', '=', normalizeClientName(input) ?? input)
          .where('revoked_at', 'is', null)
          .returning(COLUMNS)
          .executeTakeFirst(),
      );
      return row === undefined ? null : toGrant(row);
    },
    verify: async (token) => {
      const at = clock();
      const tokenHash = hashCredential(token);
      const row = await db
        .selectFrom('access_grant')
        .select(COLUMNS)
        .where('token_hash', '=', tokenHash)
        .where('revoked_at', 'is', null)
        .executeTakeFirst();
      if (row === undefined || (row.expires_at !== null && row.expires_at <= at)) {
        return null;
      }
      if (
        row.last_used_at === null ||
        Date.parse(at) - Date.parse(row.last_used_at) > USAGE_INTERVAL_MS
      ) {
        // The write names a live grant again: an operator may have revoked it since the read.
        const used = await dialect.write(db, (tx) =>
          tx
            .updateTable('access_grant')
            .set({ last_used_at: at })
            .where('token_hash', '=', tokenHash)
            .where('revoked_at', 'is', null)
            .returning('name')
            .executeTakeFirst(),
        );
        if (used === undefined) {
          return null;
        }
      }
      const { access, name, projects } = toGrant(row);
      return { access, name, projects };
    },
  };
}

/** The grant as it is stored: its name normalized, and its projects distinct and in key order. */
function checked(input: NewAccessGrant, at: string): NewAccessGrant {
  const name = normalizeClientName(input.name);
  if (name === null) {
    throw validation(
      'the grant name must be 1 to 128 characters without control or invisible characters',
      'name the grant with printable text',
    );
  }
  if (input.projects.length === 0) {
    throw validation('a grant needs at least one project');
  }
  if (
    input.expiresAt !== undefined &&
    (!isCanonicalInstant(input.expiresAt) || input.expiresAt <= at)
  ) {
    throw validation('the expiry must be in the future');
  }
  return { ...input, name, projects: [...new Set(input.projects)].toSorted() };
}

const nameTaken = (name: string) =>
  conflict(
    `the name ${name} is already taken`,
    'choose another name; the name of a revoked grant is not reused',
  );

const HISTORY_TABLES = [
  'transition_log',
  'seed_history',
  'decision_history',
  'delivery_history',
] as const;

/**
 * Whether any history row names a grant called `name` as its caller. A board
 * imported from another host brings that history without the grant's own row.
 */
async function historyCredits(tx: Executor, name: string): Promise<boolean> {
  const caller = encodeCaller({ kind: 'grant', name });
  for (const table of HISTORY_TABLES) {
    const row = await tx
      .selectFrom(table)
      .select('caller')
      .where('caller', '=', caller)
      .limit(1)
      .executeTakeFirst();
    if (row !== undefined) {
      return true;
    }
  }
  return false;
}

async function requireActiveProjects(tx: Executor, keys: readonly string[]): Promise<void> {
  const rows = await tx
    .selectFrom('project')
    .select(['key', 'archived_at'])
    .where('key', 'in', keys)
    .execute();
  for (const key of keys) {
    assertBoardActive(
      rows.find((row) => row.key === key),
      key,
    );
  }
}
