/** Keep every historical merge plan intact while allowing local work and operator handback. */
export const statements: readonly string[] = [
  `ALTER TABLE agreement
    ALTER COLUMN target DROP NOT NULL,
    ALTER COLUMN method DROP NOT NULL,
    ALTER COLUMN merge_by DROP NOT NULL,
    ADD CONSTRAINT agreement_plan CHECK (
      (target IS NULL AND method IS NULL AND merge_by IS NULL)
      OR (target IS NOT NULL AND merge_by IS NOT NULL AND (merge_by = 'operator' OR method IS NOT NULL))
    ),
    ADD CONSTRAINT agreement_group_plan CHECK (
      method IS NOT NULL OR (delivery IS NULL AND time_cap_minutes IS NULL AND member_only IS NULL)
    )`,
];
