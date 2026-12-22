import { isDeepStrictEqual } from 'node:util';

import { z } from 'zod';

/*
 * The JSON Schema a tool lists, made from the contract's Zod schemas. An MCP
 * client shows an agent one flat object, so a choice between shapes becomes one
 * shape that holds every field. The listing is advice: the Engine parses each
 * call with the contract's own schema and words the refusal.
 */

/** The part of JSON Schema the tools list. */
export type JsonSchema = {
  type?: string | string[];
  description?: string;
  enum?: unknown[];
  format?: string;
  items?: JsonSchema;
  maxItems?: number;
  minItems?: number;
  minLength?: number;
  minimum?: number;
  properties?: Record<string, JsonSchema>;
  required?: string[];
};

/** What Zod prints before the choices in it are flattened. */
type Printed = Omit<JsonSchema, 'items' | 'properties'> & {
  anyOf?: Printed[];
  const?: unknown;
  items?: Printed;
  oneOf?: Printed[];
  properties?: Record<string, Printed>;
};

/** The limits a field keeps; the rest, such as a pattern, is left for the Engine to refuse. */
const LIMITS = ['format', 'maxItems', 'minItems', 'minLength', 'minimum'] as const;

const typesOf = ({ type }: JsonSchema): string[] => (type === undefined ? [] : [type].flat());

const unique = <T>(values: readonly T[]): T[] => [...new Set(values)];

/** The one schema that admits what either admits; it may admit more, and the Engine decides. */
export function either(a: JsonSchema, b: JsonSchema): JsonSchema {
  if (isDeepStrictEqual(a, b)) {
    return a;
  }
  const types = unique([...typesOf(a), ...typesOf(b)]);
  const merged: JsonSchema = { type: types.length === 1 ? types[0] : types };
  for (const limit of LIMITS) {
    if (a[limit] === b[limit] && a[limit] !== undefined) {
      Object.assign(merged, { [limit]: a[limit] });
    }
  }
  // `null` lists no values of its own, so a closed list stays closed beside it.
  const lists = [a, b].map((side) => (side.type === 'null' ? [null] : side.enum));
  if (lists.every((list) => list !== undefined)) {
    merged.enum = unique(lists.flat());
  }
  const items = [a.items, b.items].filter((side) => side !== undefined);
  if (items.length > 0) {
    merged.items = items.reduce(either);
  }
  if (a.properties !== undefined && b.properties !== undefined) {
    merged.properties = { ...a.properties };
    for (const [name, field] of Object.entries(b.properties)) {
      const known = a.properties[name];
      merged.properties[name] = known === undefined ? field : either(known, field);
    }
    merged.required = (a.required ?? []).filter((name) => b.required?.includes(name));
  }
  return merged;
}

function flatten(printed: Printed): JsonSchema {
  const choices = printed.anyOf ?? printed.oneOf;
  if (choices !== undefined) {
    return choices.map(flatten).reduce(either);
  }
  const flat: JsonSchema = printed.type === undefined ? {} : { type: printed.type };
  for (const limit of LIMITS) {
    if (printed[limit] !== undefined) {
      Object.assign(flat, { [limit]: printed[limit] });
    }
  }
  const values = printed.const === undefined ? printed.enum : [printed.const];
  if (values !== undefined) {
    flat.enum = values;
  }
  if (printed.items !== undefined) {
    flat.items = flatten(printed.items);
  }
  if (printed.properties !== undefined) {
    flat.properties = Object.fromEntries(
      Object.entries(printed.properties).map(([name, field]) => [name, flatten(field)]),
    );
    flat.required = printed.required ?? [];
  }
  return flat;
}

/** A contract input as flat JSON Schema. A Date is listed as the ISO text a JSON call sends. */
export function flatSchema(schema: z.ZodType): JsonSchema {
  const printed = z.toJSONSchema(schema, {
    io: 'input',
    override: ({ jsonSchema, zodSchema }) => {
      if (zodSchema._zod.def.type === 'date') {
        jsonSchema.type = 'string';
        jsonSchema.format = 'date-time';
      }
    },
    unrepresentable: 'any',
  });
  // Zod prints plain JSON Schema; `Printed` names the keywords the contract's schemas use.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return flatten(printed as Printed);
}
