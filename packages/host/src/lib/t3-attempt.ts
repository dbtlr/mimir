/** A fresh launch attempt id: 16 random bytes as 22 base64url characters (ADR 0040, Launch). */
export function newAttempt(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCodePoint(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

/** An attempt and what it sends, serialized: one launch with one choice (and, for a piece, one text). */
export type HeldAttempt = { attempt: string; sent: string };

/**
 * The attempt for a send of `sent` (ADR 0040, Launch): the held one when it
 * sends the same thing, so a retry reaches the same thread, else a new one.
 */
export function attemptFor(held: HeldAttempt | null, sent: string): HeldAttempt {
  return held !== null && held.sent === sent ? held : { attempt: newAttempt(), sent };
}

/**
 * Held attempts by what they start (a brief piece's `MMR-b12#1`), kept by a
 * component that outlives the one sending, so a remount keeps a retry's attempt.
 */
export type HeldAttempts = Map<string, HeldAttempt>;
