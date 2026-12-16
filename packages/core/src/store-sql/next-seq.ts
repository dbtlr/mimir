import { validation } from '../errors';

/** The largest seq both stores can hold: the columns and the transfer schema are int32. */
export const MAX_SEQ = 2_147_483_647;

/**
 * The seq after a project's `last` counter for one kind of id, refused as
 * validation when `last` already stands at the int32 maximum (an import may set
 * it). Call it inside the write transaction, before incrementing the counter,
 * so a refusal leaves nothing written.
 */
export function nextSeq(last: number, key: string, kind: string): number {
  if (last >= MAX_SEQ) {
    throw validation(`project ${key} has used every ${kind} id it can hold`);
  }
  return last + 1;
}
