import { z } from 'zod';

import { handles } from './engine-node-writes';
import { NODE_TYPE_VALUES } from './enums';

/**
 * `createOutline`: phases, tasks, and the dependencies between them, filed under
 * one existing record in one transaction (MMR-1144). Entries refer to each other
 * by temporary names, because no id exists until the outline is filed.
 */

/** The most entries one outline holds. A larger plan is filed as several outlines. */
export const MAX_OUTLINE_ENTRIES = 100;

/**
 * A temporary name: a lowercase letter, then letters, digits, `-`, or `_`, up to
 * 64 characters. Every record id starts with an uppercase key, so no name reads as an id.
 */
const OUTLINE_NAME_PATTERN = /^[a-z][A-Za-z0-9_-]{0,63}$/;

/** Whether `token` is a temporary name; anything else in an outline is read as a record id. */
export function isOutlineName(token: string): boolean {
  return OUTLINE_NAME_PATTERN.test(token);
}

/**
 * The fields every entry takes. Values a rule decides (a name, a priority, a
 * tag) stay plain strings here, so the Engine can refuse them together with the
 * outline's other problems and name the entry each one is in.
 */
const entryFields = {
  dependsOn: z.array(z.string()).optional(),
  description: z.string().optional(),
  name: z.string(),
  parent: z.string().optional(),
  summary: z.string().optional(),
  tags: z.array(z.string()).optional(),
  title: z.string(),
};

const outlineEntry = z.discriminatedUnion('type', [
  z.strictObject({
    ...entryFields,
    openEnded: z.boolean().optional(),
    target: z.string().optional(),
    type: z.literal('phase'),
  }),
  z.strictObject({
    ...entryFields,
    externalRef: z.string().optional(),
    groomed: z.boolean().optional(),
    handles: handles.optional(),
    priority: z.string().optional(),
    size: z.string().optional(),
    type: z.literal('task'),
    upstream: z.string().optional(),
  }),
]);

/** An outline as filed, or in a preview as it would be. A preview has no ids for its entries. */
const outlineView = z.object({
  /** In the order given, which is the order the tasks rank in. */
  entries: z.array(
    z.object({
      /** Each prerequisite once. `name` is null for a record that existed before the outline. */
      dependsOn: z.array(
        z.object({ id: z.string().nullable(), name: z.string().nullable(), title: z.string() }),
      ),
      id: z.string().nullable(),
      name: z.string(),
      /** The phase entry that holds this one, or null under the outline's own parent. */
      parent: z.string().nullable(),
      title: z.string(),
      type: z.enum(['phase', 'task']),
    }),
  ),
  /**
   * Each entry's name and the id it was filed under; empty in a preview. A list,
   * because Superjson refuses an object key such as `constructor`, which is a name.
   */
  ids: z.array(z.object({ id: z.string(), name: z.string() })),
  parent: z.object({ id: z.string(), title: z.string(), type: z.enum(NODE_TYPE_VALUES) }),
  preview: z.boolean(),
});

export type OutlineEntry = z.output<typeof outlineEntry>;
export type OutlineView = z.output<typeof outlineView>;

export function outlineSchemas() {
  return {
    createOutline: {
      input: z.strictObject({
        entries: z.array(outlineEntry).min(1).max(MAX_OUTLINE_ENTRIES),
        parent: z.string(),
        preview: z.boolean().optional(),
      }),
      kind: 'mutation',
      output: outlineView,
    },
  } as const;
}
