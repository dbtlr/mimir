/**
 * Domain errors the core raises. Each carries a stable `code` the transports
 * map to an exit status / error envelope (Phase 3). The DB owns row-local
 * integrity; these cover the *behavioral* invariants it can't express
 * (parent type-correctness, cycle-freedom, named-target existence).
 *
 * The error class and code live in `@mimir/contract` so a RemoteEngine can
 * reconstruct the same error without importing the store-owning core.
 */
// re-exported AND used locally — a plain `export … from` wouldn't bind it here
// oxlint-disable-next-line unicorn/prefer-export-from
import { MimirError } from '@mimir/contract';
import type { ErrorCode } from '@mimir/contract';

export type { ErrorCode } from '@mimir/contract';
export { MimirError };
export { blankProse, projectNotFound } from '@mimir/contract';

export const notFound = (message: string, hint?: string): MimirError =>
  new MimirError('not_found', message, hint);

export const validation = (message: string, hint?: string): MimirError =>
  new MimirError('validation', message, hint);
export const conflict = (message: string, hint?: string): MimirError =>
  new MimirError('conflict', message, hint);
/** The write-lock's one refusal. Few callers can lift it, so the hint says whose move it is. */
export const projectArchived = (key: string): MimirError =>
  conflict(
    `project ${key} is archived — no changes are allowed`,
    'the operator, a paired device, or a manage grant can restore it with unarchive',
  );
export const invariant = (message: string, hint?: string): MimirError =>
  new MimirError('invariant', message, hint);

/**
 * A refusal that names records the caller did not, such as the ones of a loop. A
 * reader who may not see them all is given it through {@link RecordsRefusalError.seenBy}.
 */
export class RecordsRefusalError extends MimirError {
  readonly #words: RefusalWords;

  // It keeps the name `MimirError`, by which the console tells a refusal from a fault.
  // oxlint-disable-next-line unicorn/custom-error-definition
  constructor(code: ErrorCode, words: RefusalWords) {
    const { hint, message } = words((id) => id);
    super(code, message, hint);
    this.#words = words;
  }

  /** The same refusal, with each record named as `see` names it: by its id, or by what stands in for it. */
  seenBy(see: (id: string) => string): MimirError {
    const { hint, message } = this.#words(see);
    return new MimirError(this.code, message, hint);
  }
}

/** A refusal's words, given how its reader sees each record they name. */
type RefusalWords = (see: (id: string) => string) => { hint?: string | undefined; message: string };
