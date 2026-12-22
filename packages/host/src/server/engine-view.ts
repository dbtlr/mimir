import { consoleSchemas, encodeCaller, engineSchemas } from '@mimir/contract';
import type { Caller, Engine, EngineInput } from '@mimir/contract';

import type { Actor, MutationMarks } from './notifier';

/*
 * An Engine view: one caller's Engine as one actor sees it. Every call
 * goes to the Engine unchanged and returns the Engine's own result or error;
 * around each mutation the view tells the notifier it began, then succeeded or
 * failed. The contract's `kind` says which methods are mutations. The view tells
 * the notifier nothing about a mutation the contract flags `writes: 'attention'`,
 * because it changes no work state, nor about a call that only rehearses its write.
 * The notifier is never awaited and a fault in it never reaches the caller.
 */

type Call = (input: unknown) => Promise<unknown>;
type Kinded = Record<string, { kind: string; writes?: 'attention' }>;

/** The flag that makes a mutation run its checks and write nothing. */
const REHEARSAL_FLAGS: Partial<Record<string, string>> = {
  createOutline: 'preview',
  triage: 'dryRun',
} satisfies {
  createOutline: keyof EngineInput<'createOutline'>;
  triage: keyof EngineInput<'triage'>;
};

const flagged = (input: unknown, flag: string): boolean =>
  typeof input === 'object' && input !== null && Reflect.get(input, flag) === true;

/** Tell the notifier something; its fault never reaches the write. */
function tell(mark: (actor: Actor) => void, actor: Actor): void {
  try {
    mark(actor);
  } catch {
    // The notifier's fault is not the write's.
  }
}

function markMutation(
  call: Call,
  actor: Actor,
  marks: MutationMarks,
  rehearsal: string | undefined,
): Call {
  return async (input) => {
    if (rehearsal !== undefined && flagged(input, rehearsal)) {
      return call(input);
    }
    tell(marks.began, actor);
    try {
      const result = await call(input);
      tell(marks.succeeded, actor);
      return result;
    } catch (error) {
      tell(marks.failed, actor);
      throw error;
    }
  };
}

function wrapNamespace(
  target: object,
  schemas: Kinded,
  actor: Actor,
  marks: MutationMarks,
  rehearsals: Partial<Record<string, string>> = {},
): Record<string, Call> {
  // A contract method name indexes the Engine; the schemas list only methods.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const methods = target as Record<string, Call>;
  const view: Record<string, Call> = {};
  for (const [name, schema] of Object.entries(schemas)) {
    // Called on the target, so a method keeps its `this`.
    const call: Call = (input) => methods[name]!.call(target, input);
    const causesChange = schema.kind === 'mutation' && schema.writes !== 'attention';
    view[name] = causesChange ? markMutation(call, actor, marks, rehearsals[name]) : call;
  }
  return view;
}

/** The schema maps a view wraps: the flat methods, and each namespace of the Engine by name. */
export type ViewSchemas = {
  flat: Kinded;
  // A namespace is any key of `Engine` that is not a flat method: a new one fails to compile
  // here until the default below names its schemas.
  namespaces: Record<Exclude<keyof Engine, keyof typeof engineSchemas>, Kinded>;
};

const CONTRACT_SCHEMAS: ViewSchemas = {
  flat: engineSchemas,
  namespaces: { console: consoleSchemas },
};

/** The Engine as `actor` sees it: the same methods, with each mutation of work state marked. */
export function createEngineView(
  engine: Engine,
  actor: Actor,
  marks: MutationMarks,
  schemas: ViewSchemas = CONTRACT_SCHEMAS,
): Engine {
  const flat = wrapNamespace(engine, schemas.flat, actor, marks, REHEARSAL_FLAGS);
  const namespaces: Record<string, Record<string, Call>> = {};
  for (const [name, namespaceSchemas] of Object.entries(schemas.namespaces)) {
    const target: unknown = Reflect.get(engine, name);
    if (typeof target !== 'object' || target === null) {
      throw new TypeError(`the Engine has no namespace ${name}`);
    }
    namespaces[name] = wrapNamespace(target, namespaceSchemas, actor, marks);
  }
  // The view has exactly the Engine's methods, one per contract schema.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return { ...flat, ...namespaces } as unknown as Engine;
}

/** The Engine's views by the consumer they are for. */
export type EngineViews = {
  /** A remote client's access grant: the board as `name` writes to it, before the grant's limits. */
  accessGrant: (name: string) => Engine;
  /** An agent run's grant. */
  agentRuns: Engine;
  /** The console's server functions. */
  console: Engine;
  /** The paired CLI on `device` at `/trpc`, and its `mimir mcp` at `/device/mcp`. */
  device: (device: string) => Engine;
  /** The T3 adapter's writes for a console action. */
  t3: Engine;
};

/**
 * The one place that says which actor and which caller each consumer writes as:
 * the console and the T3 adapter are the operator, and write as `console`;
 * paired devices, access grants, and agent runs are `other`, and write as the device,
 * as the grant, or as `agent-run`.
 * `engineFor` builds the Engine whose writes store a caller. One view per
 * caller, shared by its consumers.
 */
export function createEngineViews(
  engineFor: (caller: Caller) => Engine,
  marks: MutationMarks,
): EngineViews {
  const viewFor = (caller: Caller, actor: Actor) =>
    createEngineView(engineFor(caller), actor, marks);
  const operator = viewFor('console', 'operator');
  // One per paired device or access grant that has called since boot.
  const named = new Map<Caller, Engine>();
  const namedView = (kind: 'device' | 'grant') => (name: string) => {
    const caller = encodeCaller({ kind, name });
    const view = named.get(caller) ?? viewFor(caller, 'other');
    named.set(caller, view);
    return view;
  };
  return {
    accessGrant: namedView('grant'),
    agentRuns: viewFor('agent-run', 'other'),
    console: operator,
    device: namedView('device'),
    t3: operator,
  };
}
