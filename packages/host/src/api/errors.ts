import { MimirError } from '@mimir/contract';

/**
 * An HTTP-answered failure: the server was reachable and returned a non-2xx
 * status. Carrying the status lets callers separate "the server said no"
 * from "the server never answered" — e.g. a board whose project 404s under
 * archived-404 semantics renders a not-found notice instead of
 * the false Offline banner. Lives apart from health.ts so components can
 * import the type guard without dragging in the fetch seam (which tests
 * routinely mock away).
 */
export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

/**
 * Whether `error` is an Engine refusal (`MimirError`). By name, not
 * `instanceof`: the host may load core's copy of the class apart from the
 * console's, and either copy is the same refusal.
 */
export function isEngineRefusal(error: unknown): error is MimirError {
  return error instanceof Error && error.name === 'MimirError' && 'code' in error;
}

/**
 * Whether `error` is a `conflict`: the record moved on from what the caller
 * read, so the write is not wrong, only late. A surface that can show what
 * changed does so instead of the refusal alone.
 */
export function isConflict(error: unknown): error is MimirError {
  return isEngineRefusal(error) && error.code === 'conflict';
}

/**
 * Whether a failed write's error is the host's definite refusal, so the write
 * did not land. A transport failure or a host fault (an Engine invariant fault
 * included) leaves it unknown whether the write landed.
 */
export function refusedByHost(reason: unknown): reason is MimirError {
  return isEngineRefusal(reason) && reason.code !== 'invariant';
}

/**
 * A server function that faulted inside the host, as the console receives it:
 * the same house-voice refusal `/trpc` gives an internal fault. The
 * cause stays in the host's log; nothing of it crosses the wire.
 */
export class HostFaultError extends Error {
  readonly hint = "run 'mimir-host doctor' inside the host container";

  constructor() {
    super('the request did not complete');
    this.name = 'HostFaultError';
  }
}

/** True when the server answered not found — gone/archived, not unreachable. */
export function isNotFound(error: unknown): boolean {
  return (
    (error instanceof ApiError && error.status === 404) ||
    (error instanceof MimirError && error.code === 'not_found')
  );
}
