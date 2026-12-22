import { useMutation, useQueryClient } from '@tanstack/react-query';

import { accessGrantsQuery } from './access-grant-queries';
import { createAccessGrant, revokeAccessGrant } from './fns/access-grants';
import type { CreatedGrant, NewGrantInput } from './fns/access-grants';

/**
 * Create a grant, then reread the list, a failed create included, since the
 * host may have made the grant before its answer was lost. A plain call, not a
 * mutation: the query client keeps a mutation's answer, and this one holds the
 * grant's token.
 */
export function useCreateAccessGrant(): (input: NewGrantInput) => Promise<CreatedGrant> {
  const qc = useQueryClient();
  return async (input) => {
    try {
      return await createAccessGrant({ data: input });
    } finally {
      void qc.invalidateQueries(accessGrantsQuery);
    }
  };
}

/** Revoke a grant. Offline it is refused at once rather than queued for the reconnect. */
export function useRevokeAccessGrant() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => revokeAccessGrant({ data: { name } }),
    networkMode: 'always',
    onSettled: () => void qc.invalidateQueries(accessGrantsQuery),
  });
}
