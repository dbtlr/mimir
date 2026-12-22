import { useQuery } from '@tanstack/react-query';

import { reviewQuery } from '../api/view-queries';
import { needsYouCounts } from './needs-you-deck-model';
import type { NeedsYouCounts } from './needs-you-deck-model';

/** The needs-you counts of the review read, or undefined until it lands. */
export function useNeedsYouCounts(): NeedsYouCounts | undefined {
  return useQuery({ ...reviewQuery(), select: needsYouCounts }).data;
}
