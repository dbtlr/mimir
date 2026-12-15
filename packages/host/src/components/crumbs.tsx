import type { EngineTree } from '@mimir/contract';
import { Link } from '@tanstack/react-router';

import { ancestorsOf } from '../lib/ancestry';
import { nodeLink } from '../lib/record-url';

/**
 * A step's link: a name, so sans at the meta size (DESIGN.md, Type). On a phone
 * each link reserves 44 across so even one-letter names have separate targets,
 * and the trail's wrapped lines sit 24 apart (20 of text and 24 of gap make
 * 44), so one step's target never overlaps the next line's (DESIGN.md, Sizes).
 */
const CRUMB =
  "relative rounded-sm text-meta wrap-anywhere text-accent-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-accent max-md:min-w-11 max-md:after:absolute max-md:after:inset-x-0 max-md:after:top-1/2 max-md:after:h-[max(100%,2.75rem)] max-md:after:-translate-y-1/2 max-md:after:content-['']";

/**
 * The path above a record: its project, then each container down to its parent.
 * Record and work pages retired it for the sidebar outline (MMR-496); the focus
 * queue keeps it, because its cards come from any project and the sidebar shows
 * only the current one.
 */
export function Crumbs({
  projectKey,
  tree,
  nodeId,
}: {
  projectKey: string;
  tree?: EngineTree;
  nodeId: string;
}) {
  const ancestors = tree === undefined ? [] : (ancestorsOf(tree, nodeId) ?? []);
  return (
    <nav
      aria-label="Path"
      className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-meta max-md:gap-y-6"
    >
      <Link to="/p/$key" params={{ key: projectKey }} className={CRUMB}>
        {tree?.title ?? projectKey}
      </Link>
      {ancestors.map((a) => (
        <span key={a.id} className="flex items-baseline gap-1.5">
          <span aria-hidden className="text-ink-faint">
            ›
          </span>
          <Link {...nodeLink(a.id)} className={CRUMB}>
            {a.title}
          </Link>
        </span>
      ))}
    </nav>
  );
}
