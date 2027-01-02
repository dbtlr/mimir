import type { Expression, Kysely, RawBuilder, SqlBool } from 'kysely';
import { sql } from 'kysely';

import type { Store } from '../store';
import type { StoreDialect, ValueCodecs } from '../store-sql/dialect';
import type { SchemaRemedy, UpgradeReport } from '../store-sql/migrator';
import {
  assertSchemaCurrent as assertSqlSchemaCurrent,
  OWNER_SCHEMA_REMEDY,
  readSchemaVersion as readSqlSchemaVersion,
  upgradeSchema as upgradeSqlSchema,
} from '../store-sql/migrator';
import type { DB, Executor } from '../store-sql/schema';
import { fromStored, toStored } from '../store-sql/schema';
import { createSqlStore } from '../store-sql/store';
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
import { serializable, snapshotRead } from './tx';

/**
 * The Postgres dialect of the shared SQL store —
 * everything Postgres-specific the query code under `core/store-sql` defers to
 * — and that store and its schema gate bound to it, which is the surface the
 * barrel exports.
 */

/** PostgreSQL SQLSTATE `unique_violation`. */
const UNIQUE_VIOLATION = '23505';

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === UNIQUE_VIOLATION
  );
}

/**
 * The advisory-lock key an upgrade serializes on. An arbitrary constant, fixed
 * forever: two binaries must pick the SAME number or they do not exclude each
 * other.
 */
const UPGRADE_LOCK = 379_231_001;

/**
 * The advisory-lock key run admissions serialize on, fixed forever
 * like {@link UPGRADE_LOCK}, so every host process sharing the store excludes
 * the others.
 */
const RUN_ADMISSION_LOCK = 379_231_002;

/**
 * The probe SCANS `pg_class` rather than calling `to_regclass`. `to_regclass` is
 * a syscache lookup, and a negative lookup a connection already made can still
 * be cached when a later transaction on that same connection asks again — which
 * is precisely the losing side of a concurrent upgrade, where the table appeared
 * between the two asks. Reading `pg_class` as a relation takes a lock on it, and
 * that is what makes the backend accept the other connection's invalidation
 * messages and answer from the current catalog.
 */
const hasSchemaVersionTable: StoreDialect['hasSchemaVersionTable'] = async (ex) => {
  const probe = await sql<{ present: string }>`
    select c.oid::text as present
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where c.relname = 'schema_version'
       and n.nspname = any(current_schemas(false))
  `.execute(ex);
  return probe.rows.length > 0;
};

/**
 * Both drivers (`pg` and PGlite) already speak the store's shapes: a `boolean`
 * is a boolean, a `text[]` is a string array, and a `jsonb` is parsed on read.
 * The one encoding is a `jsonb` write, handed over as JSON text so the driver
 * never has to guess the parameter's type.
 */
const codecs: ValueCodecs = {
  bool: { decode: fromStored, encode: toStored },
  json: { decode: fromStored, encode: (value) => toStored(JSON.stringify(value)) },
  list: { decode: fromStored, encode: toStored },
};

/** An instant as `StoreDialect.instant` reads one: date, time, a fraction of 1 to 9 digits, and `Z` or an offset from -14:00 to +14:00. */
const ISO_INSTANT = String.raw`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]((0\d|1[0-3]):[0-5]\d|14:00))$`;

/** The digits after an instant's decimal point. */
const FRACTION = String.raw`\.(\d+)`;

/**
 * `StoreDialect.instant` in Postgres. The pattern fixes the shape; the date
 * and time must read back unchanged (`timestamp` would carry a leap second
 * or 24:00 on), each step guarded so no cast raises. The fraction is kept as
 * written, never rounded through a `timestamp`'s microseconds.
 */
function instantKey(value: Expression<string>): RawBuilder<string | null> {
  const local = sql`substr(${value}, 1, 19)`;
  const zone = sql`(case when right(${value}, 1) = 'Z' then '+00:00' else right(${value}, 6) end)`;
  const utc = sql`to_char((${local} || ${zone})::timestamptz at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS')`;
  return sql<string | null>`(case when ${value} ~ ${ISO_INSTANT} then
    case when pg_input_is_valid(${local}, 'timestamp') then
      case when to_char(${local}::timestamp, 'YYYY-MM-DD"T"HH24:MI:SS') = ${local} then
        case when length(${utc}) = 19 and substr(${utc}, 1, 4) >= '0100' then
          ${utc} || '.' || rpad(coalesce(substring(${value} from ${FRACTION}), ''), 9, '0')
        end
      end
    end
  end)`;
}

export const postgresDialect: StoreDialect = {
  // Force the deferred constraints (the `node.parent_id` foreign key) now.
  checkDeferredConstraints: async (tx) => {
    await sql`set constraints all immediate`.execute(tx);
  },
  codecs,
  // statement_timestamp(), not now(): now() is the transaction's start, so
  // admission's cutoff would predate its wait for the admission lock and keep
  // a run that went stale during that wait counted as live.
  databaseInstant: (offsetMs = 0) =>
    sql<string>`to_char((statement_timestamp() + ${offsetMs}::double precision * interval '1 millisecond') at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`,
  hasSchemaVersionTable,
  instant: instantKey,
  isUniqueViolation,
  jsonArrayLength: (value) => sql<number>`jsonb_array_length(${value})`,
  label: 'Postgres',
  // A transaction-scoped advisory lock: a second admission waits here until
  // the first commits or rolls back. Its SERIALIZABLE snapshot was taken at
  // this statement, before the wait, so once the first admission has written
  // a row the second fails serialization and `write` replays it on a fresh
  // snapshot that sees that row.
  lockRunAdmission: async (tx) => {
    await sql`select pg_advisory_xact_lock(${RUN_ADMISSION_LOCK}::bigint)`.execute(tx);
  },
  maxParameters: 65_535,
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
  // A shared store is migrated by the host that owns it when it starts, never as
  // a side effect of another binary opening it.
  schemaRemedy: { behind: OWNER_SCHEMA_REMEDY.behind, missing: OWNER_SCHEMA_REMEDY.missing },
  snapshot: snapshotRead,
  textBytes: (value) => sql<number>`octet_length(${value})`,
  upgrade: (db, fn) =>
    db.transaction().execute(async (tx) => {
      await sql`select pg_advisory_xact_lock(${UPGRADE_LOCK}::bigint)`.execute(tx);
      return fn(tx);
    }),
  // An explicit ASCII class rather than `\m`/`\M`, whose word characters
  // follow the locale: both backends must agree on what a boundary is.
  wholeWord: (text, word) => sql<SqlBool>`lower(${text}) ~ ${`(^|[^a-z0-9])${word}([^a-z0-9]|$)`}`,
  write: serializable,
};

/**
 * The Postgres `Store` over one Kysely handle. The caller must have
 * passed the schema gate ({@link assertSchemaCurrent}) first.
 */
export function createPostgresStore(db: Kysely<DB>): Store {
  return createSqlStore(db, postgresDialect);
}

/** The schema version the Postgres store carries, or `null` when it has none. */
export function readSchemaVersion(ex: Executor): Promise<number | null> {
  return readSqlSchemaVersion(ex, postgresDialect);
}

/** Refuse a Postgres store whose schema this binary does not exactly match. */
export function assertSchemaCurrent(db: Kysely<DB>, remedy?: SchemaRemedy): Promise<void> {
  return assertSqlSchemaCurrent(db, postgresDialect, remedy);
}

/** Apply every pending migration — the host runs it before serving. */
export function upgradeSchema(
  db: Kysely<DB>,
  onMigration?: (name: string) => void,
): Promise<UpgradeReport> {
  return upgradeSqlSchema(db, postgresDialect, onMigration);
}
