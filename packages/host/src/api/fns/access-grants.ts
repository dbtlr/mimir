import { createServerFn } from '@tanstack/react-start';

import {
  createGrantHandlers,
  parseGrantNameInput,
  parseNewGrantInput,
} from '../../server/console-grants';
import type { GrantNameInput, NewGrantInput } from '../../server/console-grants';
import { accessGrantStore } from './engine';

export type { CreatedGrant, ListedGrant, NewGrantInput } from '../../server/console-grants';

/*
 * The Access grants page's server functions (MMR-1131). They act on the host's
 * access-grant store, not the Engine; each body is a handler in
 * server/console-grants.ts. The query policy lives in access-grant-queries.ts and
 * access-grant-mutations.ts.
 */

const handlers = async () => createGrantHandlers(await accessGrantStore());

/** The grants not revoked, expired ones included: never a token. */
export const accessGrants = createServerFn({ method: 'GET' }).handler(async () =>
  (await handlers()).accessGrants(),
);

/** Create a grant. Its answer is the one place the token exists. */
export const createAccessGrant = createServerFn({ method: 'POST' })
  .validator((input: NewGrantInput) => parseNewGrantInput(input))
  .handler(async ({ data }) => (await handlers()).createGrant(data));

/** Revoke a grant: its token is refused from the client's next call. */
export const revokeAccessGrant = createServerFn({ method: 'POST' })
  .validator((input: GrantNameInput) => parseGrantNameInput(input))
  .handler(async ({ data }) => (await handlers()).revokeGrant(data.name));
