import type { Expression, Kysely, RawBuilder, SqlBool } from 'kysely';
import { sql } from 'kysely';

import { invariant } from '../errors';
import type { Store } from '../store';
import type { StoreDialect, ValueCodecs } from '../store-sql/dialect';
import type { UpgradeReport } from '../store-sql/migrator';
import {
  readSchemaVersion as readSqlSchemaVersion,
  upgradeSchema as upgradeSqlSchema,
} from '../store-sql/migrator';
import type { DB, Executor, Stored } from '../store-sql/schema';
import { fromStored, toStored } from '../store-sql/schema';
import { createSqlStore } from '../store-sql/store';
import { holdingConnection } from './driver';
import { statements as init } from './migrations/0001-init';
import { statements as grooming } from './migrations/0002-grooming';
import { statements as blockOwner } from './migrations/0003-block-owner';
import { statements as seedParked } from './migrations/0004-seed-parked';
import { statements as projectPinned } from './migrations/0005-project-pinned';
import { statements as projectRemote } from './migrations/0006-project-remote';
import { statements as taskQueued } from './migrations/0007-task-queued';
import { statements as mainWorker } from './migrations/0008-main-worker';
import { statements as deviceTokens } from './migrations/0009-device-tokens';
import { statements as pairingRequests } from './migrations/0010-pairing-requests';
import { statements as terminalHold } from './migrations/0011-terminal-hold';
import { statements as hostSecrets } from './migrations/0012-host-secrets';
import { statements as runs } from './migrations/0013-runs';
import { statements as taskStaged } from './migrations/0014-task-staged';
import { statements as delivery } from './migrations/0015-delivery';
import { statements as deliveryMembership } from './migrations/0016-delivery-membership';
import { statements as decision } from './migrations/0017-decision';
import { statements as checklistItem } from './migrations/0018-checklist-item';
import { statements as deliveryFinding } from './migrations/0019-delivery-finding';
import { statements as deliverySinceIndexes } from './migrations/0020-delivery-since-indexes';
import { statements as deliveryFollowUp } from './migrations/0021-delivery-follow-up';
import { statements as decisionOptionDetails } from './migrations/0022-decision-option-details';
import { statements as pushSubscriptions } from './migrations/0023-push-subscriptions';
import { statements as pushSubscriptionMutedKinds } from './migrations/0024-push-subscription-muted-kinds';
import { statements as briefFoundation } from './migrations/0025-brief-foundation';
import { statements as briefStore } from './migrations/0026-brief-store';
import { statements as briefSchedule } from './migrations/0027-brief-schedule';
import { statements as splitCommaTags } from './migrations/0028-split-comma-tags';
import { statements as canonicalUpstream } from './migrations/0029-canonical-upstream';
import { statements as rankableRank } from './migrations/0030-rankable-rank';
import { statements as deliveryBlockOwner } from './migrations/0031-delivery-block-owner';
import { statements as inboxEntry } from './migrations/0032-inbox-entry';
import { statements as inboxKindSetting } from './migrations/0033-inbox-kind-setting';
import { statements as pushMutedInboxKinds } from './migrations/0034-push-muted-inbox-kinds';
import { statements as historyCaller } from './migrations/0035-history-caller';
import { statements as accessGrant } from './migrations/0036-access-grant';
import { statements as discardedScratchpad } from './migrations/0037-discarded-scratchpad';
import { statements as manageGrant } from './migrations/0038-manage-grant';
import { statements as guidance } from './migrations/0039-guidance';
import { statements as guidanceCheck } from './migrations/0040-guidance-check';
import { statements as guidanceFollowUp } from './migrations/0041-guidance-follow-up';
import { statements as taskCheck } from './migrations/0042-task-check';
import { statements as agreement } from './migrations/0043-agreement';
import { statements as workflowSettings } from './migrations/0044-workflow-settings';
import { statements as workflowActivation } from './migrations/0045-workflow-activation';
import { statements as agreementMemberOnly } from './migrations/0046-agreement-member-only';
import { statements as workflowProgress } from './migrations/0047-workflow-progress';
import { statements as deliveryApproval } from './migrations/0048-delivery-approval';
import { statements as deliveryCloseout } from './migrations/0049-delivery-closeout';
import { statements as retireWorkflow } from './migrations/0050-retire-workflow';
import { statements as launchReceipts } from './migrations/0051-launch-receipts';
import { statements as localAgreements } from './migrations/0052-local-agreements';

/**
 * The SQLite dialect of the shared SQL store — the local tier's
 * answers to everything the query code under `core/store-sql` defers to.
 */

/**
 * The extended result codes a unique-key violation raises. SQLite reports a
 * primary-key collision under its own code, where Postgres folds both into
 * `23505`.
 */
const UNIQUE_VIOLATIONS: ReadonlySet<unknown> = new Set([
  'SQLITE_CONSTRAINT_PRIMARYKEY',
  'SQLITE_CONSTRAINT_UNIQUE',
]);

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    UNIQUE_VIOLATIONS.has(error.code)
  );
}

/**
 * SQLite stores a boolean as 0 or 1, and a list or a JSON document as JSON
 * text (see the migration).
 */
const codecs: ValueCodecs = {
  bool: {
    decode: (stored) => (fromStored(stored) as unknown) === 1,
    encode: (value) => toStored(value ? 1 : 0),
  },
  json: {
    decode: <T>(stored: Stored<T>) => parseJson<T>(stored),
    encode: (value) => toStored(JSON.stringify(value)),
  },
  list: {
    decode: (stored) => parseJson<string[]>(stored),
    encode: (value) => toStored(JSON.stringify(value)),
  },
};

function parseJson<T>(stored: Stored<T>): T {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the column holds only the JSON text this codec's encode half wrote.
  return JSON.parse(fromStored(stored) as unknown as string) as T;
}

/** One `PRAGMA foreign_key_check` row: a child row whose parent is missing. */
type ForeignKeyViolation = { table: string; rowid: number; parent: string };

/** The date and time an ISO 8601 instant opens with, as a GLOB pattern. */
const ISO_PREFIX = '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9]';

/**
 * `StoreDialect.instant` in SQLite, which has no regular expression: GLOB
 * fixes the shape, the date and time must survive strftime unchanged (it
 * would carry February 30 on to March 2), the hour must be below 24, which
 * strftime keeps as written, the offset must lie within 14:00, and strftime
 * applies the offset.
 */
function instantKey(value: Expression<string>): RawBuilder<string | null> {
  const zoned = sql`(${value} glob ${`${ISO_PREFIX}*Z`} or (${value} glob ${`${ISO_PREFIX}*[+-][01][0-9]:[0-5][0-9]`} and (substr(${value}, -5, 2) < '14' or substr(${value}, -5) = '14:00')))`;
  const zone = sql`(case when ${value} glob '*Z' then 1 else 6 end)`;
  // What lies between the seconds and the zone: nothing, or a point and 1 to 9 digits.
  const fraction = sql`substr(${value}, 20, length(${value}) - 19 - ${zone})`;
  const shaped = sql`(${fraction} = '' or (${fraction} glob '.[0-9]*' and substr(${fraction}, 2) not glob '*[^0-9]*' and length(${fraction}) <= 10))`;
  const local = sql`substr(${value}, 1, 19)`;
  const utc = sql`strftime('%Y-%m-%dT%H:%M:%S', ${local} || (case when ${value} glob '*Z' then 'Z' else substr(${value}, -6) end))`;
  return sql<string | null>`(case when ${value} glob ${`${ISO_PREFIX}*`} and ${zoned} and ${shaped}
    and strftime('%Y-%m-%dT%H:%M:%S', ${local}) = ${local} and substr(${value}, 12, 2) < '24'
    and length(${utc}) = 19 and substr(${utc}, 1, 4) >= '0100'
    then ${utc} || '.' || substr(substr(${fraction}, 2) || '000000000', 1, 9) end)`;
}

export const sqliteDialect: StoreDialect = {
  // SQLite has no `SET CONSTRAINTS`: the deferred `node.parent_id` key is only
  // checked at COMMIT, so the preview asks for every violation outright and
  // turns the first into the refusal a COMMIT would have raised.
  checkDeferredConstraints: async (tx) => {
    const violations = await sql<ForeignKeyViolation>`pragma foreign_key_check`.execute(tx);
    const first = violations.rows.at(0);
    if (first !== undefined) {
      throw invariant(
        `a ${first.table} row references a missing ${first.parent} row`,
        'the import would leave a dangling reference; nothing was written',
      );
    }
  },
  codecs,
  databaseInstant: (offsetMs = 0) =>
    sql<string>`strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ${`${offsetMs / 1000} seconds`})`,
  hasSchemaVersionTable: async (ex) => {
    const probe = await sql<{ present: number }>`
      select 1 as present from sqlite_schema where type = 'table' and name = 'schema_version'
    `.execute(ex);
    return probe.rows.length > 0;
  },
  instant: instantKey,
  isUniqueViolation,
  jsonArrayLength: (value) => sql<number>`json_array_length(${value})`,
  label: 'SQLite',
  // A write transaction already holds the database's one write lock from
  // `BEGIN IMMEDIATE` (see ./driver), so no other admission can interleave.
  lockRunAdmission: async () => {},
  // SQLITE_MAX_VARIABLE_NUMBER's default since SQLite 3.32.
  maxParameters: 32_766,
  migrations: {
    '0001_init': init,
    '0002_grooming': grooming,
    '0003_block_owner': blockOwner,
    '0004_seed_parked': seedParked,
    '0005_project_pinned': projectPinned,
    '0006_project_remote': projectRemote,
    '0007_task_queued': taskQueued,
    '0008_main_worker': mainWorker,
    '0009_device_tokens': deviceTokens,
    '0010_pairing_requests': pairingRequests,
    '0011_terminal_hold': terminalHold,
    '0012_host_secrets': hostSecrets,
    '0013_runs': runs,
    '0014_task_staged': taskStaged,
    '0015_delivery': delivery,
    '0016_delivery_membership': deliveryMembership,
    '0017_decision': decision,
    '0018_checklist_item': checklistItem,
    '0019_delivery_finding': deliveryFinding,
    '0020_delivery_since_indexes': deliverySinceIndexes,
    '0021_delivery_follow_up': deliveryFollowUp,
    '0022_decision_option_details': decisionOptionDetails,
    '0023_push_subscriptions': pushSubscriptions,
    '0024_push_subscription_muted_kinds': pushSubscriptionMutedKinds,
    '0025_brief_foundation': briefFoundation,
    '0026_brief_store': briefStore,
    '0027_brief_schedule': briefSchedule,
    '0028_split_comma_tags': splitCommaTags,
    '0029_canonical_upstream': canonicalUpstream,
    '0030_rankable_rank': rankableRank,
    '0031_delivery_block_owner': deliveryBlockOwner,
    '0032_inbox_entry': inboxEntry,
    '0033_inbox_kind_setting': inboxKindSetting,
    '0034_push_muted_inbox_kinds': pushMutedInboxKinds,
    '0035_history_caller': historyCaller,
    '0036_access_grant': accessGrant,
    '0037_discarded_scratchpad': discardedScratchpad,
    '0038_manage_grant': manageGrant,
    '0039_guidance': guidance,
    '0040_guidance_check': guidanceCheck,
    '0041_guidance_follow_up': guidanceFollowUp,
    '0042_task_check': taskCheck,
    '0043_agreement': agreement,
    '0044_workflow_settings': workflowSettings,
    '0045_workflow_activation': workflowActivation,
    '0046_agreement_member_only': agreementMemberOnly,
    '0047_workflow_progress': workflowProgress,
    '0048_delivery_approval': deliveryApproval,
    '0049_delivery_closeout': deliveryCloseout,
    '0050_retire_workflow': retireWorkflow,
    '0051_launch_receipts': launchReceipts,
    '0052_local_agreements': localAgreements,
  },
  // A local store migrates forward whenever it is opened, so a gap only shows to a reader
  // that skipped the opener.
  schemaRemedy: {
    behind: 'open the store with this binary; a local store migrates forward on open',
    missing: 'open the store with this binary; a local store creates its schema on open',
  },
  snapshot: (db, fn) =>
    db
      .transaction()
      .setAccessMode('read only')
      .execute((tx) => holdingConnection(() => fn(tx))),
  // Not `octet_length`, which SQLite gained only in 3.43; `length` of text
  // counts characters and stops at the first NUL.
  textBytes: (value) => sql<number>`length(cast(${value} as blob))`,
  // `BEGIN IMMEDIATE` (see ./driver) takes the database's one write lock up
  // front, so a migration step excludes every other writer and upgrader.
  upgrade: (db, fn) => db.transaction().execute((tx) => holdingConnection(() => fn(tx))),
  // SQLite has no regex operator; GLOB has character classes. Padding the
  // text with a space on each side gives the edges a boundary to match.
  wholeWord: (text, word) =>
    sql<SqlBool>`(' ' || lower(${text}) || ' ') glob ${`*[^a-z0-9]${word}[^a-z0-9]*`}`,
  // Writers serialize on the write lock rather than abort, so there is nothing
  // to replay: a contended write waits out the busy timeout.
  write: (db, fn) => db.transaction().execute((tx) => holdingConnection(() => fn(tx))),
};

/**
 * The SQLite `Store` over one Kysely handle. The caller must have migrated it
 * first ({@link upgradeSchema}); `openSqlite` does both.
 */
export function createSqliteStore(db: Kysely<DB>): Store {
  return createSqlStore(db, sqliteDialect);
}

/** The schema version the SQLite store carries, or `null` when it has none. */
export function readSchemaVersion(ex: Executor): Promise<number | null> {
  return readSqlSchemaVersion(ex, sqliteDialect);
}

/** Apply every pending migration; refuse a schema newer than this binary's. */
export function upgradeSchema(
  db: Kysely<DB>,
  onMigration?: (name: string) => void,
): Promise<UpgradeReport> {
  return upgradeSqlSchema(db, sqliteDialect, onMigration);
}
