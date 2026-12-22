import { createHash, randomBytes } from 'node:crypto';

/**
 * What every credential a client holds shares, whether a paired device's token
 * or an access grant's: how it is named, minted, stored, and counted as used.
 */

const CLIENT_NAME_MAX = 128;
/**
 * Characters that render as nothing or reorder text: every \p{C} (control, format, bidi,
 * surrogate, private use, unassigned), default-ignorables such as fillers and variation
 * selectors, line and paragraph separators, and the braille blank.
 */
const NON_PRINTING = /[\p{C}\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}\u2800]/u;
/** How stale a last-used time may grow before a verified use writes it again. */
export const USAGE_INTERVAL_MS = 5 * 60 * 1000;

/** A fresh secret; the host shows it once and keeps only its hash. */
export function newCredential(): string {
  return randomBytes(32).toString('base64url');
}

export function hashCredential(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/**
 * Normalize a client's name to NFC, trimmed, with each run of spaces as one ASCII space;
 * refuse an empty, overlong, or non-printing name. Names that differ only in hidden
 * characters, composition, or spacing cannot pass for one another where the operator
 * reads them; look-alike letters from other scripts stay distinct.
 * Emoji that need a joiner or variation selector are refused with the rest.
 */
export function normalizeClientName(name: string): string | null {
  const normalized = name
    .normalize('NFC')
    .trim()
    .replace(/\p{Zs}+/gu, ' ');
  return normalized.length > 0 &&
    normalized.length <= CLIENT_NAME_MAX &&
    !NON_PRINTING.test(normalized)
    ? normalized
    : null;
}
