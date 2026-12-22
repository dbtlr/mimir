import { queryOptions } from '@tanstack/react-query';

import { accessGrants } from './fns/access-grants';

/**
 * The access grants not revoked. They are not board state, so the offline
 * snapshot leaves them out (UNPERSISTED_QUERY_KEY_ROOTS in queries.ts).
 */
export const accessGrantsQuery = queryOptions({
  queryFn: () => accessGrants(),
  queryKey: ['access-grants'],
});
