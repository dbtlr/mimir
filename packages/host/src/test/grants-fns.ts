// Shared test seam module, not a test body.
// oxlint-disable vitest/require-hook
import { MimirError } from '@mimir/contract';

import { accessGrants, createAccessGrant, revokeAccessGrant } from '../api/fns/access-grants';
import type { ListedGrant } from '../api/fns/access-grants';

/*
 * The Access grants page's server functions served from a small world
 * (MMR-1131). A test file that renders the page mocks the module first —
 * `vi.mock('../api/fns/access-grants')` at the top of the file — and then calls
 * `serveGrants`. See setup.ts for the pattern.
 */

/** The token every created grant answers with. */
export const TOKEN = 'mJ2vT5nXc7RkLb0aYhE4sPfZ1uGi3oKxNq8dWcV6tBy';

/** A read grant on MMR, never used and with no end, but for what the case names. */
export function listedGrant({
  access = 'read',
  name,
  projects = ['MMR'],
  ...life
}: {
  access?: ListedGrant['access'];
  name: string;
  projects?: string[];
  expires_at?: string;
  last_used_at?: string;
}): ListedGrant {
  const facts = { expires_at: null, last_used_at: null, name, ...life };
  return access === 'manage'
    ? { ...facts, access, projects: { every: true } }
    : { ...facts, access, projects };
}

/**
 * Answer the page's server functions from `grants`; the returned state is
 * live. A create adds its grant and answers the token, a name on the list is
 * refused, and a revoke removes its grant. The host's store also refuses a
 * revoked grant's name, and lists by name.
 */
export function serveGrants(grants: ListedGrant[] = []): { grants: ListedGrant[] } {
  const state = { grants };
  vi.mocked(accessGrants).mockImplementation(async () => state.grants);
  vi.mocked(createAccessGrant).mockImplementation(async ({ data }) => {
    if (state.grants.some(({ name }) => name === data.name)) {
      throw new MimirError(
        'conflict',
        `the name ${data.name} is already taken`,
        'choose another name; the name of a revoked grant is not reused',
      );
    }
    const facts = { expires_at: data.expiresAt ?? null, last_used_at: null, name: data.name };
    const grant: ListedGrant =
      data.access === 'manage'
        ? { ...facts, access: data.access, projects: { every: true } }
        : { ...facts, access: data.access, projects: data.projects };
    state.grants = [...state.grants, grant];
    return { grant, token: TOKEN };
  });
  vi.mocked(revokeAccessGrant).mockImplementation(async ({ data }) => {
    if (!state.grants.some(({ name }) => name === data.name)) {
      throw new MimirError('not_found', `no active grant named ${data.name}`);
    }
    state.grants = state.grants.filter(({ name }) => name !== data.name);
    return { name: data.name };
  });
  return state;
}
