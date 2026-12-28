/**
 * The core — transport-agnostic, storage-committed domain logic. The one public
 * entry of `@mimir/core`: create + mutation verbs, the live derivation (status
 * word, rollup, predicates), rank ops, id rendering/resolution, and the error
 * vocabulary, plus the store backends, the doctor, the installation record, and
 * the runtime config the transports compose. Imports `contract` and `helpers`;
 * never a transport. Test fixtures live behind `@mimir/core/testing`.
 */
export * from './create';
export * from './engine';
export * from './field-spec';
export * from './ops';
export { outlineRecordIds } from './outline';
export * from './mutations';
export * from './derive';
export * from './predicates';
export { packedPageOf } from './packed-page';
export * from './daily-brief';
export * from './rank';
export * from './ids';
export * from './resolve-set';
export * from './query';
export * from './dates';
export type * from './store';
export * from './export';
export * from './transfer-source';
export { projectOnlyRefusal } from './project-only';
export * from './resource';
export * from './errors';
export * from './binding';
export { gitPortAt } from './git-port';
export * from './remote';
export * from './status';
export * from './intent';
export { searchEngine } from './search/engine';
export { DEFAULT_SEARCH_LIMIT, MAX_SEARCH_LIMIT, searchRecords } from './search/intent';
export type { SearchOptions } from './search/intent';
export * from './format';
export { now } from './time';
export type * from './artifacts';
export * from './seeds';
export * from './deliveries';
export * from './scratchpads';
export type * from './body-sections';
export type * from './transitions';
export type { Node } from './model';
export * from './health';
export type { ArtifactStore } from './artifacts/store';
export type { ScratchpadStore } from './scratchpads/store';
export * from './env';
export * from './config';
export { assertWritable } from './writable';
export { configDeclaresStore, planHostUrl, setHostUrl, writeHostUrlPlan } from './config-write';
export {
  CredentialsOriginError,
  credentialsPath,
  readCredentials,
  recordedPairing,
  writeCredentials,
} from './credentials';
export type { Credentials } from './credentials';
export { acceptedHosts, hostnameOf, isHostName, normalizeServeUrl } from './address';
export type { ServeConfig } from './address';
export { buildStore } from './store-backend';
export type { BuiltStore, StoreOverride } from './store-backend';
export { buildSqliteStore } from './store-sqlite-backend';
export { assertPostgresAccess } from './postgres-access';
export { findingLine, isUnscoped } from './doctor/contract';
export type {
  DoctorBackend,
  DoctorDiagnosis,
  DoctorFinding,
  DoctorScopeMatch,
} from './doctor/contract';
export { emptyDoctorFacet } from './doctor/facet';
export type { DoctorFacet } from './doctor/facet';
export { SQLITE_FILE } from './store-sqlite/client';
export { openSqlite } from './store-sqlite/index';
export { SCHEMA_VERSION } from './store-sql/migrator';
export { readInstallationAt, registerInstallation } from './installation';
export { runInstallationCommand } from './installation/command';
export { scriptRecordDirectory } from './installation/script-record';
export {
  INSTALLATION_PROTOCOL_RESPONSE,
  requireInstallationProtocol,
} from './installation/protocol';

export { createAccessGrantStore } from './access-grants';
export type {
  AccessGrant,
  AccessGrantStore,
  AccessLevel,
  GrantReach,
  NewAccessGrant,
} from './access-grants';
export { ACCESS_LEVELS } from './access-grants';
export { normalizeClientName } from './client-credential';
export {
  createTokenStore,
  formatPairingCode,
  normalizePairingCode,
  PAIRING_POLL_INTERVAL,
} from './tokens';
export type {
  DeviceToken,
  PairingPoll,
  PairingRequest,
  PendingPairing,
  TokenStore,
} from './tokens';
export { createHostSecretStore } from './host-secrets';
export type { HostSecretStore } from './host-secrets';
export { createKindSettingStore } from './kind-settings';
export type { KindSettingName, KindSettingRecord, KindSettingStore } from './kind-settings';
export { createPushSubscriptionStore } from './push-subscriptions';
export type {
  PushSubscriptionMatch,
  PushSubscriptionRecord,
  PushSubscriptionStore,
} from './push-subscriptions';
export { chargedTokens, createRunStore } from './runs';
export type {
  AdmitResult,
  AdmitRun,
  CloseRun,
  Run,
  RunClosingState,
  RunStore,
  RunUsage,
  RunWrite,
} from './runs';
export { openSecret, parseSecretKey, sealSecret } from './secret-seal';
export type { SecretKey } from './secret-seal';
export type { StoreDialect } from './store-sql/dialect';
export { sqliteDialect } from './store-sqlite/dialect';
export { postgresDialect } from './store-postgres/dialect';

export { renderDecisionRef, parseDeliveryRef, renderDeliveryRef } from './ids';
