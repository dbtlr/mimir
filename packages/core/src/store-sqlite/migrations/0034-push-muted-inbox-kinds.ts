/**
 * Migration `0034_push_muted_inbox_kinds` (MMR-1123) — a subscription's muted
 * kinds are inbox kinds. Each old device switch becomes the kinds it stood for.
 * Plain text replacement on the stored JSON, with no parsing or cast, so a
 * malformed value never stops a host from starting; the quotes are part of each
 * match, so no key matches inside another. The words are frozen literals: a
 * migration is a historical fact.
 */
export const statements: readonly string[] = [
  `UPDATE push_subscriptions
     SET muted_kinds = replace(replace(replace(replace(muted_kinds,
       '"task_blocked"', '"blocked_holding","blocked"'),
       '"decisions"', '"decisions_milestone","decisions"'),
       '"task_needs_answers"', '"needs_answers"'),
       '"briefs"', '"brief"')`,
];
