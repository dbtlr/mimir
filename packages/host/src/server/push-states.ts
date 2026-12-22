/*
 * The Web Push channel's tagged states,
 * shared by the console server and the console's device control: types, and
 * the plain constant lists they are built from. The console's server-function
 * module and the browser both read this file, so it imports only the contract,
 * the transport-free leaf the console's browser code reads too.
 */

import { INBOX_KIND_VALUES } from '@mimir/contract';
import type { InboxKind } from '@mimir/contract';

/** A setting the Web Push channel depends on. */
export type PushSetting =
  | 'MIMIR_HOSTS'
  | 'MIMIR_PUSH_CONTACT'
  | 'MIMIR_SECRET_KEY'
  | 'MIMIR_SECRET_KEY_FILE'
  | 'MIMIR_URL';

/** What is wrong with that setting; never its value. */
export type PushProblem = 'malformed' | 'missing' | 'not HTTPS' | 'unreadable' | 'unset';

/** One configuration problem: the setting and the problem kind. */
export type PushMisconfiguration = { setting: PushSetting; problem: PushProblem };

/** The states every push server function answers before it touches a table. */
export type PushUnavailable =
  | { state: 'unconfigured' }
  | ({ state: 'misconfigured' } & PushMisconfiguration);

/** The status read: the key a browser subscribes with and the origin a push opens. */
export type PushStatus =
  | PushUnavailable
  | { state: 'key_unusable' }
  | { state: 'ready'; publicKey: string; consoleOrigin: string };

/** Why a subscribe wrote nothing. */
export const PUSH_SUBSCRIBE_REFUSALS = [
  'endpoint_not_allowed',
  'invalid_keys',
  'key_unusable',
  'stale_key',
  'too_many_devices',
  'wrong_origin',
] as const;
export type PushSubscribeRefusal = (typeof PUSH_SUBSCRIBE_REFUSALS)[number];

/** What a subscribe answers. */
export type PushSubscribeResult =
  | PushUnavailable
  | { state: 'subscribed' }
  | { state: PushSubscribeRefusal };

/** A failed push's record: the push service's status, no answer in time, or no answer. */
export type PushFailure = `HTTP ${number}` | 'timeout' | 'unreachable';

/** What a test push answers. */
export type PushSendTestResult =
  | PushUnavailable
  | { state: 'delivered' }
  | { state: 'gone' }
  | { state: 'failed'; failure: PushFailure }
  | { state: 'not_found' }
  | { state: 'stale_key' }
  | { state: 'key_unusable' };

/**
 * The keys a device's mutes named before they named inbox kinds, and the kinds
 * each stood for. A console from before still reads and sends them, and a
 * browser's stored record may hold them. That build outlives the host's update:
 * the service worker serves it, reloads included, until the operator accepts the
 * update.
 */
const OLD_KEY_KINDS = new Map<string, readonly InboxKind[]>([
  ['briefs', ['brief']],
  ['decisions', ['decisions_milestone', 'decisions']],
  ['delivery_stopped', ['delivery_stopped']],
  ['task_blocked', ['blocked_holding', 'blocked']],
  ['task_needs_answers', ['needs_answers']],
]);

/** The known kinds among `names`, each once, in {@link INBOX_KIND_VALUES} order. */
export function orderedKinds(names: readonly string[]): InboxKind[] {
  return INBOX_KIND_VALUES.filter((kind) => names.includes(kind));
}

/** The kinds the old keys among `keys` stood for, ordered; an unknown key stands for none. */
export function kindsOfOldKeys(keys: readonly string[]): InboxKind[] {
  return orderedKinds(keys.flatMap((key) => OLD_KEY_KINDS.get(key) ?? []));
}

/** The old keys whose every kind is among `kinds`; half of a pair names none, as no old key can say it. */
export function oldKeysOf(kinds: readonly InboxKind[]): string[] {
  return [...OLD_KEY_KINDS].flatMap(([key, stoodFor]) =>
    stoodFor.every((kind) => kinds.includes(kind)) ? [key] : [],
  );
}

/** `muted` with one kind's change applied, the others kept, in {@link INBOX_KIND_VALUES} order. */
export function withKind(
  muted: readonly InboxKind[],
  kind: InboxKind,
  mutedNow: boolean,
): InboxKind[] {
  const others = muted.filter((name) => name !== kind);
  return orderedKinds(mutedNow ? [...others, kind] : others);
}

/** One subscribed device, without its keys. Times are ISO 8601. */
export type PushDevice = {
  endpoint: string;
  label: string;
  createdAt: string;
  lastSuccessAt?: string;
  lastFailureAt?: string;
  lastFailure?: PushFailure;
  /** Whether the row was made for the key the channel signs with now. */
  currentKey: boolean;
  /** The inbox kinds this device is not sent, in {@link INBOX_KIND_VALUES} order. */
  mutedKinds: InboxKind[];
  /**
   * The same mutes as old keys, for a console build from before `mutedKinds`: its
   * page and its healer, which runs on every page, both read this list. This
   * build reads `mutedKinds` alone.
   */
  muted?: string[];
};

/** What the device list answers, newest first. */
export type PushDeviceList = PushUnavailable | { state: 'listed'; devices: PushDevice[] };

/** What an unsubscribe answers; an endpoint with no row is not an error. */
export type PushUnsubscribeResult = PushUnavailable | { state: 'unsubscribed' };

/** What muting or unmuting one kind on a device answers. */
export type PushSetKindResult = PushUnavailable | { state: 'saved' } | { state: 'not_found' };

/** What a key reset answers: the new public key. */
export type PushResetResult = PushUnavailable | { state: 'reset'; publicKey: string };
