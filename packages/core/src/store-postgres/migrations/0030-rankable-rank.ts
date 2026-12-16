/**
 * Migration `0030_rankable_rank` (MMR-750) — only a rankable task holds a rank.
 *
 * ADR 0007 keeps rank dense over the rankable set: a task has a rank exactly
 * when it is `todo`, `queued`, or `in_progress` with no hold. Older binaries
 * left a rank on tasks outside that set (imports before MMR-700, and a
 * task-return bug that held a task without clearing it), so `reorder` moved
 * such a task and an import `--resume` refused it as differing from the
 * document, whose rank is null there. This clears the rank on every task
 * outside the set. Data only: `updated_at` is left alone because no one edited
 * the task. The lifecycle and hold words are frozen literals: a migration is a
 * historical fact.
 */
export const statements: readonly string[] = [
  `UPDATE node
     SET rank = NULL
     WHERE type = 'task'
       AND rank IS NOT NULL
       AND NOT (lifecycle IN ('todo', 'queued', 'in_progress') AND hold = 'none')`,
];
