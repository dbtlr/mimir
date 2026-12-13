/**
 * The row a feed's selection moves to once a write removed `acted` from its
 * rows (ADR 0050, MMR-976 refinement). `sent` is the rows' order when the
 * write was sent and `keys` the rows now. The answer is the first row that
 * followed `acted` then and is still listed, else the nearest one that
 * preceded it then, else nothing. A row that arrived after the send is never
 * chosen, so a reorder or an arrival cannot land the selection on a task the
 * operator never saw beside it.
 */
export function nextAfterRemoval(
  sent: readonly string[],
  acted: string,
  keys: readonly string[],
): string | null {
  const at = sent.indexOf(acted);
  if (at === -1) {
    return null;
  }
  const listed = new Set(keys);
  const following = sent.slice(at + 1).find((key) => listed.has(key));
  if (following !== undefined) {
    return following;
  }
  const preceding = sent.slice(0, at).findLast((key) => listed.has(key));
  return preceding ?? null;
}
