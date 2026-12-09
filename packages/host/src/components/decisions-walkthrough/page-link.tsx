import { Link } from '@tanstack/react-router';
import type { LinkOptions } from '@tanstack/react-router';
import type { MouseEvent, ReactNode } from 'react';

import { isPlainClick } from '../../lib/plain-click';
import { deliveryLink, deliveryPath } from '../../lib/record-url';
import { linkBackAction, useBackToOpener, useOpenerMark } from '../../lib/walkthrough-mark';
import type { WalkScope } from './model';

/** A page the link back leads to: its router target, and its path, which an opener records. */
export type BackTarget = {
  link: LinkOptions;
  path: string;
};

/**
 * The link back to the page a walkthrough belongs to: the same address
 * without the mode. It replaces the walkthrough's history entry, and goes
 * back instead when an entry opened the walkthrough from this very page, so
 * history never holds a second copy of the page (MMR-704 refinement).
 */
export function BackLink({
  target,
  className,
  children,
}: {
  target: BackTarget;
  className?: string;
  children: ReactNode;
}) {
  const mark = useOpenerMark();
  const back = useBackToOpener();
  const onClick = (event: MouseEvent) => {
    if (
      mark !== undefined &&
      linkBackAction(mark.opener, target.path) === 'back' &&
      isPlainClick(event)
    ) {
      event.preventDefault();
      back(mark);
    }
  };
  return (
    <Link {...target.link} replace onClick={onClick} className={className}>
      {children}
    </Link>
  );
}

/** The decisions walkthrough's link back to the page it opened on. */
export function PageLink({ scope, className }: { scope: WalkScope; className?: string }) {
  const target: BackTarget =
    scope.kind === 'delivery'
      ? { link: deliveryLink(scope.id), path: deliveryPath(scope.id) }
      : { link: { params: { key: scope.key }, to: '/p/$key' }, path: `/p/${scope.key}` };
  return (
    <BackLink target={target} className={className}>
      Back to {scope.kind === 'delivery' ? scope.id : scope.key}
    </BackLink>
  );
}
