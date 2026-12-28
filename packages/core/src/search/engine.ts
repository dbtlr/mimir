import { engineSchemas, intentViews } from '@mimir/contract';
import type { EngineInput } from '@mimir/contract';

import { parseStoredInput } from '../engine-input';
import { refuseDecisionOrBriefInput } from '../record-refusal';
import type { Store } from '../store';
import { searchRecords } from './intent';
import type { SearchOptions } from './intent';

/**
 * The Engine's `search` as a function over a Store. A host that answers for a
 * reader held to some projects passes `linksFrom`, which is no field of the
 * contract: what a client may see is never the client's to say.
 */
export async function searchEngine(
  store: Store,
  input: EngineInput<'search'>,
  { linksFrom }: Pick<SearchOptions, 'linksFrom'> = {},
) {
  refuseDecisionOrBriefInput(input);
  const opts = parseStoredInput(engineSchemas.search.input, input);
  return intentViews.searchSet.parse(
    await searchRecords(store, {
      ...opts,
      projectOnly: true,
      ...(linksFrom === undefined ? {} : { linksFrom }),
    }),
  );
}
