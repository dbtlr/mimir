import { engineSchemas, MimirError, parseEngineInput } from '@mimir/contract';
import type { EngineInput, EngineMethods, EngineOutput } from '@mimir/contract';
import { parseInstant, requireTimeZone } from '@mimir/core';
import type { AccessLevel } from '@mimir/core';
import type { Presentation } from '@mimir/render';
import { z } from 'zod';

import { managedPart } from './access-grant-rules';
import type { EngineMethod } from './access-grant-rules';
import { flatSchema } from './mcp-schema';
import type { JsonSchema } from './mcp-schema';

/*
 * What a tool of the remote catalog is made of. A tool groups operations, and
 * each operation is one Engine method: its fields come from the method's
 * contract schema, so the listed schema, the help, and the call cannot disagree.
 * The Engine parses every input. A tool refuses only what the Engine never sees:
 * an action it does not have, and a contract field the tool cannot honor.
 */

export type Args = Record<string, unknown>;

/** What a view needs beside the Engine's answer. */
export type Asked = { input: Args; presentation: Presentation };

type Spec<K extends EngineMethod> = {
  /** What calling it does or claims, for an agent with no other guide. */
  says: string;
  /** What to say instead to a manage grant, which can do more with it. */
  managedSays?: string;
  /** One call, without the action. */
  example: Args;
  /** The answer an agent reads. */
  text: (output: EngineOutput<K>, asked: Asked) => string;
  /** The option of a contract input that is a choice by `type`. */
  type?: string;
  /** What the tool always sends, so the caller cannot. */
  fixed?: Partial<EngineInput<K>>;
  /** Contract fields the tool does not take, because its answer could not honor them. */
  withheld?: readonly (keyof EngineInput<K> & string)[];
  /** The tool's names for contract fields whose own name is the tool's selector. */
  renamed?: Partial<Record<keyof EngineInput<K> & string, string>>;
  /** Fields that only pick this operation, which the Engine never sees. */
  picks?: Record<string, JsonSchema>;
  /** The answer prints times, so the call takes `timeZone`. */
  zoned?: boolean;
};

/** One Engine method as a tool offers it. */
export type Operation = {
  method: EngineMethod;
  says: string;
  managedSays: string | undefined;
  /** Only a manage grant may call it. */
  managed: boolean;
  /** The fields only a manage grant may send; a call still passes them on, for the grant to refuse. */
  managedFields: readonly string[];
  example: Args;
  /** Every field the caller may send, by name. */
  fields: Record<string, JsonSchema>;
  required: readonly string[];
  /** Contract fields a caller of this tool is refused. */
  withheld: readonly string[];
  /** The Engine's input for a call: instants read from text, and the tool's own fields taken out. */
  toEngine: (input: Args) => Args;
  /** Call the Engine and word its answer. The Engine's refusal passes through. */
  call: (engine: EngineMethods, input: Args) => Promise<string>;
};

/** A field's meaning, stated once for every action that takes it. */
export type FieldDoc =
  | string
  | {
      text: string;
      /** The meaning of each field inside an object, or inside each object of a list. */
      fields?: Record<string, string>;
      /** The type to list when the actions disagree, with the values in `text`. */
      schema?: JsonSchema;
    };

export type CatalogTool = {
  name: string;
  /** One line that says what the tool is for. */
  summary: string;
  /** What an agent must know before it picks an action. */
  notes?: string;
  /** The field that picks the operation; absent when the other fields decide. */
  selector?: 'action' | 'kind' | 'type';
  /** The operation a call without the selector asks for; without it the selector is required. */
  fallback?: string;
  /** Pick the operation when there is no selector. */
  pick?: (input: Args) => string;
  /** Every field of the tool, in the order to list them. */
  fields: Record<string, FieldDoc>;
  operations: Record<string, Operation>;
  /** Words that replace the tool's own for a manage grant, which can do more with it. */
  managed?: { summary?: string; fields?: Record<string, FieldDoc> };
};

const TIME_ZONE: JsonSchema = { type: 'string' };
const timeZoneInput = z.strictObject({ timeZone: z.string().optional() });

const invalid = (message: string, hint: string) => new MimirError('validation', message, hint);

/** How answers print: plain text for a reader without the CLI, in the caller's zone or in UTC. */
function presentationIn(timeZone: unknown): Presentation {
  const zone = typeof timeZone === 'string' ? requireTimeZone(timeZone) : undefined;
  return { commands: false, isTTY: false, plain: true, zone: zone ?? 'UTC' };
}

/** The contract's input for a method, or for one `type` of a method that takes several. */
function inputSchema(method: EngineMethod, type: string | undefined): z.ZodType {
  const { input } = engineSchemas[method];
  if (type === undefined) {
    return input;
  }
  const option =
    input instanceof z.ZodDiscriminatedUnion
      ? input.options.find((candidate) => {
          const literal: unknown = Reflect.get(candidate.shape, 'type');
          return literal instanceof z.ZodLiteral && literal.value === type;
        })
      : undefined;
  if (option === undefined) {
    throw new Error(`${method} has no input of type ${type}`);
  }
  return option;
}

/** Offer an Engine method as one operation of a tool. */
export function operation<K extends EngineMethod>(method: K, spec: Spec<K>): Operation {
  const {
    example,
    fixed = {},
    managedSays,
    picks = {},
    renamed = {},
    says,
    text,
    type,
    withheld = [],
    zoned = false,
  } = spec;
  const contract = flatSchema(inputSchema(method, type));
  const taken = contract.properties ?? {};
  const refused = [...withheld, ...Object.keys(fixed)];
  const names = new Map(Object.entries<string | undefined>(renamed));
  const toolName = (name: string): string => names.get(name) ?? name;
  const fields = Object.fromEntries(
    Object.entries(taken)
      .filter(([name]) => !refused.includes(name))
      .map(([name, schema]) => [toolName(name), schema]),
  );
  // Dates cross the wire as text. Only the contract says which fields they are.
  const instants = Object.keys(fields).filter((name) => fields[name]?.format === 'date-time');
  Object.assign(fields, picks);
  const ownZone = zoned && !Object.hasOwn(taken, 'timeZone');
  if (ownZone) {
    fields.timeZone = TIME_ZONE;
  }

  // The grant's own rules say what only a manage grant may do, so the list cannot disagree.
  const chosen: Args = type === undefined ? {} : { type };
  const managed = managedPart(method, chosen) !== undefined;
  const managedFields = Object.keys(fields).filter(
    (name) => managedPart(method, { [name]: true, ...chosen }) !== undefined,
  );

  const toEngine = (input: Args): Args => {
    const sent: Args = Object.fromEntries(
      Object.entries({ ...input, ...fixed }).filter(([name]) => !Object.hasOwn(picks, name)),
    );
    if (ownZone) {
      parseEngineInput(timeZoneInput, { timeZone: sent.timeZone });
      delete sent.timeZone;
    }
    for (const [name, shown] of names) {
      if (shown !== undefined && Object.hasOwn(sent, shown)) {
        sent[name] = sent[shown];
        delete sent[shown];
      }
    }
    for (const name of instants) {
      const value = sent[name];
      if (typeof value === 'string') {
        sent[name] = parseInstant(value);
      }
    }
    return sent;
  };

  return {
    call: async (engine, input) => {
      const presentation = presentationIn(zoned ? input.timeZone : undefined);
      // Unchecked here on purpose: the Engine parses every input itself.
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion
      const output = await engine[method](toEngine(input) as never);
      // The method's own output, which the generic index widens to every method's.
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion
      return text(output, { input, presentation });
    },
    example,
    fields,
    managed,
    managedFields,
    managedSays,
    method,
    required: (contract.required ?? []).map(toolName).filter((name) => Object.hasOwn(fields, name)),
    says,
    toEngine,
    withheld: refused,
  };
}

/** Whether every operation of a tool is a read. Reads and writes never share a tool. */
export const isReadTool = ({ operations }: CatalogTool): boolean =>
  Object.values(operations).every(({ method }) => engineSchemas[method].kind === 'query');

/** A tool as a manage grant is shown it: all of it, in the words that say so. */
function managedTool(tool: CatalogTool): CatalogTool {
  const worded = Object.entries(tool.operations).map(([name, offered]) => [
    name,
    { ...offered, says: offered.managedSays ?? offered.says },
  ]);
  return {
    ...tool,
    fields: { ...tool.fields, ...tool.managed?.fields },
    operations: Object.fromEntries(worded),
    summary: tool.managed?.summary ?? tool.summary,
  };
}

/**
 * A tool as a grant at this level is shown it. What only a manage grant may do is
 * left out for the others; a read grant is shown a tool that writes as a write grant is.
 */
export function toolFor(tool: CatalogTool, access: AccessLevel): CatalogTool {
  if (access === 'manage') {
    return managedTool(tool);
  }
  const operations = Object.fromEntries(
    Object.entries(tool.operations)
      .filter(([, { managed }]) => !managed)
      .map(([name, offered]) => {
        const fields = Object.entries(offered.fields).filter(
          ([field]) => !offered.managedFields.includes(field),
        );
        return [name, { ...offered, fields: Object.fromEntries(fields) }];
      }),
  );
  const taken = new Set(Object.values(operations).flatMap(({ fields }) => Object.keys(fields)));
  const fields = Object.entries(tool.fields).filter(([field]) => taken.has(field));
  return { ...tool, fields: Object.fromEntries(fields), operations };
}

/** The operation a call asks for, by the tool's selector or by what the call holds. */
function chooseOperation(tool: CatalogTool, access: AccessLevel, input: Args): Operation {
  const { fallback, name, operations, pick, selector } = tool;
  const wanted = selector === undefined ? pick?.(input) : (input[selector] ?? fallback);
  const chosen =
    typeof wanted === 'string' && Object.hasOwn(operations, wanted)
      ? operations[wanted]
      : undefined;
  if (chosen !== undefined) {
    return chosen;
  }
  const [first] = Object.values(operations);
  if (selector === 'type' && wanted !== undefined && first !== undefined) {
    // Every type is one Engine method's, which reads `type` itself and says why it is refused.
    return first;
  }
  const names = Object.keys(toolFor(tool, access).operations).join(', ');
  const field = selector ?? 'action';
  throw wanted === undefined
    ? invalid(
        `${name} needs ${field === 'action' ? 'an' : 'a'} ${field}`,
        `${field} is one of: ${names}`,
      )
    : invalid(`${name} has no ${field} ${JSON.stringify(wanted)}`, `${field} is one of: ${names}`);
}

/** Who calls a tool: the grant's level, and the Engine held to the grant. */
export type Caller = { access: AccessLevel; engine: EngineMethods };

/**
 * Run a call: pick its operation, and pass the Engine every field but the selector.
 * An operation the level is not shown still runs, so that the grant words the refusal.
 */
export async function runCatalogTool(
  tool: CatalogTool,
  { access, engine }: Caller,
  input: Args,
): Promise<string> {
  const chosen = chooseOperation(tool, access, input);
  const withheld = chosen.withheld.find((field) => input[field] !== undefined);
  if (withheld !== undefined) {
    throw invalid(
      `${tool.name} does not take ${withheld}${Object.hasOwn(tool.fields, withheld) ? ' for this record' : ''}`,
      `it takes: ${Object.keys(chosen.fields).join(', ')}`,
    );
  }
  // The Engine's `create` reads its own `type`; `action` and `kind` are the tool's alone.
  const { action, kind, ...rest } = input;
  const passed: Args = {
    ...rest,
    ...(tool.selector === 'action' || action === undefined ? {} : { action }),
    ...(tool.selector === 'kind' || kind === undefined ? {} : { kind }),
  };
  return chosen.call(engine, passed);
}
