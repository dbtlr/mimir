import type { Identity } from './ids';

/**
 * The project-only applicability rule, shared by every transport that accepts a
 * project-only write: only a project can be pinned (MMR-493), given a daily brief (MMR-863), or renamed through
 * `name` (MMR-499). A task, container, seed, or artifact refuses it, so a caller
 * who typed the wrong id learns so rather than having the flag silently dropped.
 */

/** What an id names, in the words a kind refusal uses. */
export function identityNoun(kind: Identity['kind']): string {
  switch (kind) {
    case 'project': {
      return 'a project';
    }
    case 'artifact': {
      return 'an artifact';
    }
    case 'decision': {
      return 'a decision (use get, update, confirm, or overturn; decide records a new decision)';
    }
    case 'brief': {
      return 'a brief';
    }
    case 'delivery': {
      return 'a delivery';
    }
    case 'guidance_change': {
      return 'a guidance change';
    }
    case 'guidance_rule': {
      return 'a guidance rule';
    }
    case 'seed': {
      return 'a seed';
    }
    case 'node': {
      return 'a task or container';
    }
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
}

/**
 * The refusal text for a project-only field (`pinned`, `name`) aimed at the thing
 * `kind` names, or `null` when it is a project. `subject` is the transport's
 * spelling of the field (`--pinned`, `pinned`) so each refusal reads in its own
 * voice; `rule` completes "only a project can be …" (`pinned`, `renamed`).
 */
export function projectOnlyRefusal(
  kind: Identity['kind'],
  subject: string,
  rule: string,
): string | null {
  return kind === 'project'
    ? null
    : `${subject} doesn't apply to ${identityNoun(kind)} — only a project can be ${rule}`;
}
