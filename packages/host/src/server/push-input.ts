// The contract, not core: the console's server-function module loads this file too.
import { INBOX_KIND_VALUES, parseEngineInput } from '@mimir/contract';
import type { InboxKind } from '@mimir/contract';
import { z } from 'zod';

import { kindsOfOldKeys } from './push-states';

/*
 * The Web Push server functions' inputs.
 * The structure is checked here; what the channel judges (the origin, the
 * key, the endpoint's allowlist, the browser keys, and the label's form) is
 * left well-formed so it answers a refusal rather than a thrown error.
 *
 * A console can keep running an older build after the host updates, so Subscribe
 * and Set kind also read the field names that build sends, whose values are the
 * old keys. The device list answers both vocabularies (`PushDevice`).
 */

/*
 * Each field is bounded well above any value the channel accepts, so an
 * oversized request is refused before the channel parses or decodes it. The
 * label is still cut to 60 characters after normalization.
 */
const ENDPOINT_MAX = 2048;
const KEY_MAX = 256;
const LABEL_MAX = 1000;

/*
 * Subscribe's muted kinds are names the channel filters to the kinds it knows,
 * so a console build that knows another kind never fails a heal. Only their size is bounded here.
 */
const MUTED_MAX = 16;
const KIND_NAME_MAX = 64;
const mutedSchema = z.array(z.string().max(KIND_NAME_MAX)).max(MUTED_MAX);

const subscribeSchema = z.strictObject({
  auth: z.string().max(KEY_MAX),
  endpoint: z.string().max(ENDPOINT_MAX),
  label: z.string().max(LABEL_MAX),
  /** An older build's mutes, as old keys. */
  muted: mutedSchema.optional(),
  /** The inbox kinds to mute; absent keeps a known row's own. */
  mutedKinds: mutedSchema.optional(),
  p256dh: z.string().max(KEY_MAX),
  /** The `applicationServerKey` the browser subscribed with, base64url. */
  serverKey: z.string().max(KEY_MAX),
});

/** What Subscribe takes: the browser's subscription, the key it used, and a label. */
export type PushSubscribeInput = Omit<z.output<typeof subscribeSchema>, 'muted'>;
export const parsePushSubscribeInput = (input: unknown): PushSubscribeInput => {
  const { muted, ...rest } = parseEngineInput(subscribeSchema, input);
  return muted === undefined || rest.mutedKinds !== undefined
    ? rest
    : { ...rest, mutedKinds: kindsOfOldKeys(muted) };
};

const endpointSchema = z.strictObject({ endpoint: z.string() });

/** What Unsubscribe and Send test take: one endpoint. */
export type PushEndpointInput = z.output<typeof endpointSchema>;
export const parsePushEndpointInput = (input: unknown): PushEndpointInput =>
  parseEngineInput(endpointSchema, input);

const kindSchema = z.union([
  z
    .strictObject({
      endpoint: z.string(),
      inboxKind: z.enum(INBOX_KIND_VALUES),
      muted: z.boolean(),
    })
    .transform(({ inboxKind, ...rest }) => ({ ...rest, kinds: [inboxKind] })),
  // An older build's switch: one old key, which may stand for two kinds.
  z
    .strictObject({
      endpoint: z.string(),
      kind: z.string().refine((key) => kindsOfOldKeys([key]).length > 0),
      muted: z.boolean(),
    })
    .transform(({ kind, ...rest }) => ({ ...rest, kinds: kindsOfOldKeys([kind]) })),
]);

/** What Set kind takes: one endpoint, one kind, and whether that kind is muted. */
export type PushKindInput = { endpoint: string; inboxKind: InboxKind; muted: boolean };
/** What Set kind changes: every kind the input named. */
export type PushKindChange = z.output<typeof kindSchema>;
export const parsePushKindInput = (input: unknown): PushKindChange =>
  parseEngineInput(kindSchema, input);
