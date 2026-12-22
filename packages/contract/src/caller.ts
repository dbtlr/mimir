/**
 * Which client made a change, as each history row stores it. The host names the
 * caller; no Engine input carries one. A write with no caller stores null.
 */
export type Caller = `device:${string}` | `grant:${string}` | 'console' | 'agent-run';

/** A caller by its parts: a paired device or an access grant has a name. */
export type CallerIdentity =
  | { kind: 'device' | 'grant'; name: string }
  | { kind: 'console' | 'agent-run' };

export function encodeCaller(identity: CallerIdentity): Caller {
  return 'name' in identity ? `${identity.kind}:${identity.name}` : identity.kind;
}

/** The parts of a stored caller, or null when `text` has none of the four forms. */
export function parseCaller(text: string): CallerIdentity | null {
  if (text === 'console' || text === 'agent-run') {
    return { kind: text };
  }
  const colon = text.indexOf(':');
  if (colon === -1) {
    return null;
  }
  const kind = text.slice(0, colon);
  const name = text.slice(colon + 1);
  return (kind === 'device' || kind === 'grant') && name !== '' ? { kind, name } : null;
}
