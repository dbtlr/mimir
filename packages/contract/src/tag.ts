import { z } from 'zod';

/**
 * A tag never holds a comma (MMR-951) and is stored without outer whitespace
 * (MMR-995): the `in` filter splits its value on commas and trims each part, so
 * a tag with a comma or with outer whitespace could be matched by `eq` but
 * never by `in`. Every Engine write that sets tags takes its tags through
 * {@link tagText}, so the CLI, MCP, tRPC, and the console refuse the same input
 * with the same sentence, and stores them through {@link storedTags}. Transfer
 * import refuses the same tags with the same sentences and stores the same
 * tags.
 */
export function commaInTagRefusal(tag: string): string {
  return `a tag can't hold a comma: ${JSON.stringify(tag)}; use one tag per word and pass them separately`;
}

/** The refusal for a tag that is empty or only whitespace (MMR-995). */
export function emptyTagRefusal(tag: string): string {
  return `a tag can't be empty or only whitespace: ${JSON.stringify(tag)}; drop it or give it text`;
}

/** The refusal a tag earns, or `undefined` for a tag a write takes. */
export function tagRefusal(tag: string): string | undefined {
  if (tag.includes(',')) {
    return commaInTagRefusal(tag);
  }
  return tag.trim() === '' ? emptyTagRefusal(tag) : undefined;
}

/**
 * One tag as a write takes it: text without a comma that holds something other
 * than whitespace. JavaScript's `\s` is the set `String.prototype.trim` strips,
 * and the `in` filter trims with it, so the pattern and {@link storedTags} agree.
 */
export const tagText = z.string().regex(/^\s*[^,\s][^,]*$/, {
  error: (issue) => tagRefusal(String(issue.input)),
});

/** The tag list a write takes, each tag checked by {@link tagText}. */
export const tagList = z.array(tagText);

/**
 * The tags a write stores: each trimmed, inner spaces kept, and spellings that
 * trim to one tag kept once, in first-seen order. Untag takes its tags as
 * spelled, so a padded tag an earlier release stored stays removable.
 */
export function storedTags(tags: readonly string[]): string[] {
  return [...new Set(tags.map((tag) => tag.trim()))];
}
