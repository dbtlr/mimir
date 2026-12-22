// The contract, not core: the console's server-function module loads this file too, and core
// holds the store drivers a browser-side test environment cannot bundle.
import { MimirError, parseEngineInput } from '@mimir/contract';
import type { AccessGrant, AccessGrantStore, NewAccessGrant } from '@mimir/core';
import { z } from 'zod';

/**
 * The access-grant store's methods the console uses. The server functions in
 * api/fns/access-grants.ts hand these to {@link createGrantHandlers}, so the
 * logic runs, and is tested, without the Start runtime.
 */
export type ConsoleGrantStore = Pick<AccessGrantStore, 'create' | 'list' | 'revoke'>;

/** What a grant reaches, as the store types it: its projects, or every one for `manage`. */
type Reach =
  | Pick<Extract<AccessGrant, { access: 'manage' }>, 'access' | 'projects'>
  | Pick<Exclude<AccessGrant, { access: 'manage' }>, 'access' | 'projects'>;

/** An access grant as the console lists it: never its token or hash. */
export type ListedGrant = Reach & Pick<AccessGrant, 'expires_at' | 'last_used_at' | 'name'>;

/** The create answer, the one place a grant's token exists. */
export type CreatedGrant = { grant: ListedGrant; token: string };

function listed(grant: AccessGrant): ListedGrant {
  const { expires_at, last_used_at, name } = grant;
  const facts = { expires_at, last_used_at, name };
  return grant.access === 'manage'
    ? { ...facts, access: grant.access, projects: grant.projects }
    : { ...facts, access: grant.access, projects: grant.projects };
}

/** The console's side of access grants: list, create, and revoke, over the host's store. */
export function createGrantHandlers(grants: ConsoleGrantStore) {
  return {
    accessGrants: async (): Promise<ListedGrant[]> => (await grants.list()).map(listed),
    createGrant: async (input: NewAccessGrant): Promise<CreatedGrant> => {
      const { grant, token } = await grants.create(input);
      return { grant: listed(grant), token };
    },
    revokeGrant: async (name: string): Promise<{ name: string }> => {
      const revoked = await grants.revoke(name);
      if (revoked === null) {
        throw new MimirError('not_found', `no active grant named ${name}`);
      }
      return { name: revoked.name };
    },
  };
}

// The shape alone: the store owns the rules for a name, an expiry, and the projects.
const facts = { expiresAt: z.string().optional(), name: z.string() };
const newGrantSchema = z.discriminatedUnion('access', [
  z.strictObject({ ...facts, access: z.literal('manage') }),
  z.strictObject({
    ...facts,
    access: z.enum(['read', 'write']),
    projects: z.array(z.string()),
  }),
]);
const grantNameSchema = z.strictObject({ name: z.string() });

/** What the create function takes. */
export type NewGrantInput = z.output<typeof newGrantSchema>;
export const parseNewGrantInput = (input: unknown): NewGrantInput =>
  parseEngineInput(newGrantSchema, input);

/** What the revoke function takes. */
export type GrantNameInput = z.output<typeof grantNameSchema>;
export const parseGrantNameInput = (input: unknown): GrantNameInput =>
  parseEngineInput(grantNameSchema, input);
