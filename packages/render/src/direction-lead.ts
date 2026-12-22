/**
 * The overview's direction, opening only (MMR-825). `## Next` prose is
 * uncapped in storage, and the overview is a session-boot surface an agent
 * reads in one pass: printed whole, a few long narratives pushed it past what
 * one tool read holds. The overview therefore shows each narrative's first
 * paragraph, capped in length, and names the `get` that prints the rest.
 */
import type { OverviewDirection } from '@mimir/contract';

/** The longest lead paragraph the overview prints before cutting it. */
export const DIRECTION_LEAD_CAP = 600;

const PARAGRAPH_BREAK = /\n[ \t]*\n/;
const HIGH_SURROGATE_AT_END = /[\uD800-\uDBFF]$/;

/**
 * Cut `text` to at most the cap, at the last word boundary when one exists. The
 * search reads one character past the cap, so a word ending exactly at the cap
 * stays whole; a cut with no boundary steps back off a surrogate pair's high half.
 */
function capped(text: string): string {
  if (text.length <= DIRECTION_LEAD_CAP) {
    return text;
  }
  const space = text.slice(0, DIRECTION_LEAD_CAP + 1).search(/\s\S*$/);
  if (space > 0) {
    return `${text.slice(0, space).trimEnd()}…`;
  }
  const head = text.slice(0, DIRECTION_LEAD_CAP);
  return `${HIGH_SURROGATE_AT_END.test(head) ? head.slice(0, -1) : head}…`;
}

/**
 * The opening of one narrative: its first paragraph within the cap, followed by
 * a line naming `mimir get <id>` whenever anything was left out.
 */
export function directionLead(text: string, id: string): string {
  const trimmed = text.trim();
  const [first = ''] = trimmed.split(PARAGRAPH_BREAK);
  const lead = capped(first.trimEnd());
  if (lead === trimmed) {
    return trimmed;
  }
  return `${lead}\n\n(opening only — run 'mimir get ${id}' for the full direction)`;
}

/** The direction block with every narrative cut to its opening; `count` is unchanged. */
export function leadDirection(direction: OverviewDirection, projectId: string): OverviewDirection {
  return {
    containers: direction.containers.map((container) => ({
      ...container,
      next: directionLead(container.next, container.id),
    })),
    count: direction.count,
    project: direction.project === null ? null : directionLead(direction.project, projectId),
  };
}
