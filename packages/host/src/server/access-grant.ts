import { engineSchemas, MimirError, parseEngineInput } from '@mimir/contract';
import type { CallerIdentity, EngineMethods, EngineOutput } from '@mimir/contract';
import { isScratchpadId, searchEngine } from '@mimir/core';
import type { AccessGrantStore, GrantReach, Store, TokenStore } from '@mimir/core';

import { doesNotExist, GRANT_RULES, managedPart } from './access-grant-rules';
import type { EngineMethod, GrantReads, GrantRule, ParsedInput } from './access-grant-rules';
import { projectScope } from './project-scope';
import type { ProjectScope } from './project-scope';

/*
 * The authority of an MCP client. A client presents an access grant's token,
 * and gets the Engine held to that grant: its projects, its level, and the
 * rule for each method. A paired device's token carries what a manage grant
 * does. The endpoint says which of the two it admits, and refuses the other as
 * it refuses a dead one. The token is verified again on every method call, so a client that
 * keeps its Engine for a whole session loses it at the next call after the
 * operator revokes the grant, unpairs the device, or the grant expires.
 */

/** The one refusal of a credential that is not live, whatever is wrong with it. */
export class UnauthorizedError extends Error {
  override name = 'UnauthorizedError';

  constructor() {
    super('unauthorized');
  }
}

/** Whose credential was verified: the caller its writes are stored as. */
export type NamedClient = Extract<CallerIdentity, { name: string }>;
/** The kind of token an endpoint admits. */
export type CredentialKind = NamedClient['kind'];

export type GrantAccessOptions = {
  verifyDevice: TokenStore['verify'];
  verifyGrant: AccessGrantStore['verify'];
  /** The Engine whose writes are stored as this client's. */
  engineFor: (client: NamedClient) => EngineMethods;
  /** The project of the Scratchpad with this id, whether live or frozen into an artifact. */
  padProject: (id: string) => Promise<string | undefined>;
  /** The reads that are told what the grant sees. */
  reads: GrantReads;
};

/** Read a Scratchpad's project from the store: a frozen pad leaves it on the artifact it became. */
export function padProjectIn(
  store: Pick<Store, 'artifacts' | 'scratchpads'>,
): GrantAccessOptions['padProject'] {
  return async (id) =>
    (await store.scratchpads.load(id))?.project ??
    (await store.artifacts.findBySourceScratch(id))?.key;
}

/** Make the reads that are told what a grant sees from the store. */
export function grantReadsIn(store: Store): GrantReads {
  return { search: (input, linksFrom) => searchEngine(store, input, { linksFrom }) };
}

/** The authority a live token carries, and the client that holds it. */
type Authority = GrantReach & { client: NamedClient };

/** What a live credential admits a request to. */
export type GrantAccess = {
  credentialKind?: CredentialKind;
  /** The client's level, for what to offer it. The Engine enforces it on every call. */
  access: Authority['access'];
  /** The Engine held to the grant. It has no `console` namespace. */
  engine: EngineMethods;
};

/**
 * Admit a request by its `Authorization: Bearer` token of the kind given, or
 * reject with {@link UnauthorizedError}.
 */
export function createGrantAccess(options: GrantAccessOptions) {
  return async (request: Request, kind: CredentialKind): Promise<GrantAccess> => {
    const token = bearerOf(request);
    const live = async (): Promise<Authority> => {
      const authority = token === null ? null : await authorityOf(token, kind, options);
      if (authority === null) {
        throw new UnauthorizedError();
      }
      return authority;
    };
    const { access } = await live();
    const engine = grantEngine(async (method, input) =>
      callAs(await live(), options, method, input),
    );
    return { access, credentialKind: kind, engine };
  };
}

/** What a token carries now: a grant's own reach, or for a paired device a manage grant's. */
async function authorityOf(
  token: string,
  kind: CredentialKind,
  { verifyDevice, verifyGrant }: GrantAccessOptions,
): Promise<Authority | null> {
  if (kind === 'device') {
    const name = await verifyDevice(token);
    return name === null
      ? null
      : { access: 'manage', client: { kind, name }, projects: { every: true } };
  }
  const grant = await verifyGrant(token);
  if (grant === null) {
    return null;
  }
  const { name, ...reach } = grant;
  return { ...reach, client: { kind, name } };
}

function bearerOf(request: Request): string | null {
  const header = request.headers.get('authorization') ?? '';
  return /^Bearer +([A-Za-z0-9\-._~+/]+=*)$/i.exec(header)?.[1] ?? null;
}

/** An Engine whose every contract method goes through `call`. */
function grantEngine(
  call: <K extends EngineMethod>(method: K, input: unknown) => Promise<EngineOutput<K>>,
): EngineMethods {
  // The contract's schemas list exactly the Engine's methods.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const names = Object.keys(engineSchemas) as EngineMethod[];
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return Object.fromEntries(
    names.map((method) => [method, (input: unknown) => call(method, input)]),
  ) as unknown as EngineMethods;
}

/** Run one method as `grant`: every refusal comes before the Engine is asked to do anything. */
async function callAs<K extends EngineMethod>(
  grant: Authority,
  { engineFor, padProject, reads }: GrantAccessOptions,
  method: K,
  input: unknown,
): Promise<EngineOutput<K>> {
  const schema = engineSchemas[method];
  const rule: GrantRule<K> | undefined = GRANT_RULES[method];
  if (rule && !('refused' in rule) && rule.deviceOnly && grant.client.kind !== 'device') {
    throw new MimirError(
      'validation',
      `${method} is not available through an access grant`,
      'only a paired device can record the operator’s answer through MCP',
    );
  }
  if (schema.kind !== 'query' && grant.access === 'read') {
    const needed = managedPart(method, fieldsOf(input)) === undefined ? 'write' : 'manage';
    throw new MimirError(
      'validation',
      'this access grant is read-only; nothing was written',
      `ask the operator for a grant with ${needed} access`,
    );
  }
  if (rule === undefined || 'refused' in rule) {
    throw new MimirError(
      'validation',
      `${method} is not available through an access grant`,
      rule?.refused,
    );
  }
  const scope = projectScope(
    grant.access === 'manage' ? () => true : (key) => grant.projects.includes(key),
  );
  // `schema` is this method's own, which the indexed access widens to every method's.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const parsed = parseEngineInput(schema.input, input) as ParsedInput<K>;
  requireNamed(scope, rule.names(parsed));
  const managed = managedPart(method, fieldsOf(parsed));
  if (managed !== undefined && grant.access !== 'manage') {
    throw new MimirError(
      'validation',
      `a ${grant.access} grant cannot ${managed}`,
      'ask the operator to do it, or for a grant with manage access',
    );
  }
  if (rule.pad !== undefined) {
    // A Scratchpad's id carries no project, so the store says which one it is in.
    const id = rule.pad(parsed);
    const project = isScratchpadId(id) ? await padProject(id) : undefined;
    if (project === undefined || !scope.has(project)) {
      throw doesNotExist(id);
    }
  }
  const engine = engineFor(grant.client);
  const run = () =>
    rule.run === undefined
      ? // The method's input is what its schema parsed; the generic index loses that link.
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion
        engine[method](parsed as never)
      : rule.run(reads, parsed, scope);
  let output: EngineOutput<K>;
  try {
    output = await run();
  } catch (error) {
    throw scope.refusal(error);
  }
  return rule.redact(scope, output);
}

/** The fields of an input that may not be parsed yet; none when it is no object. */
const fieldsOf = (input: unknown): Record<string, unknown> =>
  typeof input === 'object' && input !== null ? { ...input } : {};

/** Refuse a name that does not start with a granted project's key, before anything looks it up. */
function requireNamed(scope: ProjectScope, names: readonly (string | null | undefined)[]): void {
  for (const name of names) {
    if (name !== null && name !== undefined && !scope.has(name)) {
      throw doesNotExist(name);
    }
  }
}
