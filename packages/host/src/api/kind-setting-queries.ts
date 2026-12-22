import { queryOptions } from '@tanstack/react-query';

import { kindSettings } from './fns/attention';

/**
 * Every inbox kind's badge and push setting, once for the whole host. The
 * client's default poll shows a change `mimir-host kinds` or another browser
 * makes. Host configuration, not board state, so the offline snapshot leaves it
 * out (UNPERSISTED_QUERY_KEY_ROOTS in queries.ts).
 */
export const kindSettingsQuery = queryOptions({
  queryFn: () => kindSettings(),
  queryKey: ['kind-settings'],
});
