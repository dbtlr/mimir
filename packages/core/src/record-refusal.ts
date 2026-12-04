import { BRIEF_HINT } from '@mimir/contract';

import { validation } from './errors';
import { parseIdentity } from './ids';

/**
 * Refuse a decision or brief identity before another record's write checks its
 * fields: a behavioral refusal, not a parse error, for a verb that cannot act on it.
 */
export function refuseDecisionOrBriefInput(input: unknown): void {
  if (typeof input !== 'object' || input === null) {
    return;
  }
  const ids: unknown[] = [];
  if ('id' in input) {
    ids.push(input.id);
  }
  if ('ids' in input && Array.isArray(input.ids)) {
    ids.push(...input.ids);
  }
  for (const id of ids) {
    if (typeof id !== 'string') {
      continue;
    }
    const kind = parseIdentity(id)?.kind;
    if (kind === 'decision') {
      throw validation(
        `${id} is a decision`,
        'use get, update, confirm, or overturn; decide records a new decision',
      );
    }
    if (kind === 'brief') {
      throw validation(`${id} is a brief`, BRIEF_HINT);
    }
  }
}
