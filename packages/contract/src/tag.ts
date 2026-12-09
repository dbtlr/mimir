import { z } from 'zod';

/**
 * A tag never holds a comma (MMR-951): the `in` filter splits its value on
 * commas, so a tag with one could be matched by `eq` but never by `in`. Every
 * Engine write that sets tags takes its tags through {@link tagText}, so the
 * CLI, MCP, tRPC, and the console refuse the same input with the same
 * sentence; transfer import refuses a comma tag through
 * {@link commaInTagRefusal}, the same sentence.
 */
export function commaInTagRefusal(tag: string): string {
  return `a tag can't hold a comma: ${JSON.stringify(tag)}; use one tag per word and pass them separately`;
}

/** One tag as a write takes it: any text without a comma. */
export const tagText = z.string().regex(/^[^,]*$/, {
  error: (issue) => commaInTagRefusal(String(issue.input)),
});

/** The tag list a write takes, each tag checked by {@link tagText}. */
export const tagList = z.array(tagText);
