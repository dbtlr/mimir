import { GUIDANCE_RULE_KIND_VALUES } from '@mimir/contract';
import type { GuidanceRuleKind, GuidanceRuleState } from '@mimir/contract';

import { csv } from './comma-list';

/*
 * What a `/p/KEY/guidance` URL asks for, and the words a rule's kind and state take.
 */

/** What a Guidance URL carries, as the route validates it. */
export type GuidanceListSearch = {
  /** The kinds, a comma list (`principle,product`); any kind when absent. */
  kind?: string;
  q?: string;
  tag?: string;
};

/** A rule's kind in words. The kinds sort in the contract's order, which is the list's. */
export const RULE_KIND_WORD: Record<GuidanceRuleKind, string> = {
  architecture: 'Architecture',
  branding: 'Branding',
  principle: 'Principle',
  product: 'Product',
};

/** A rule's state in words. */
export const RULE_STATE_WORD: Record<GuidanceRuleState, string> = {
  in_force: 'In force',
  proposed: 'Proposed',
  retired: 'Retired',
};

/** The kinds a URL's comma list names, in order, each once; words that name no kind drop out. */
export function guidanceKinds(kind: string | undefined): GuidanceRuleKind[] {
  return csv(kind).flatMap((word) => GUIDANCE_RULE_KIND_VALUES.find((each) => each === word) ?? []);
}
