import { MimirError, parseEngineInput } from '@mimir/contract';
import type { AccessLevel } from '@mimir/core';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';

import type { CredentialKind } from './access-grant';
import { GRANT_RULES } from './access-grant-rules';
import { isReadTool, runCatalogTool, toolFor } from './mcp-catalog';
import type { Args, Caller, CatalogTool, FieldDoc, Operation } from './mcp-catalog';
import { either } from './mcp-schema';
import type { JsonSchema } from './mcp-schema';
import { CATALOG } from './mcp-tools';

/*
 * What a client sees of the catalog: the list of tools, the help, and the
 * instructions it gets when it connects. The list and the help are both made
 * from the catalog's own table.
 */

/** What a client is told when it connects, and needs no other guidance to begin. */
export const MCP_INSTRUCTIONS = [
  'Mimir is a board of projects and the work in them.',
  'To begin: projects lists the projects you can reach, overview shows where one stands, next lists its ready tasks, and get reads a task.',
  'Then act: with write access, start a task with task_status before you change anything, and submit it or mark it done when that is true.',
  'Rules are for planning and review: when you plan, groom, or review a task, search with kind rules.',
  'To build a task whose guidance is current, work from the task alone: its text already says what the rules it relies on ask of it, so leave them unopened.',
  'A choice the task leaves open is yours: note it on the task, with anything a later task may need to know and the evidence. Record a choice that needs the operator’s judgment with decision, and keep working. When something the task rests on is wrong, block it at once.',
  'When you review a task, or mark one done without a review, ask of each such note what goes wrong in another task that chooses otherwise, and what on the board shows it. A good reason, or a choice made twice, shows nothing: note why it stays on the task. When something does show it, propose a rule with guidance.',
  'Call help with a tool, and an action if it has them, for its fields, rules, and an example.',
  'A refused call says what is wrong and writes nothing. Answers give each id in full; use them as they are.',
].join(' ');

const textOf = (doc: FieldDoc): string => (typeof doc === 'string' ? doc : doc.text);

/** The operations that take a field. */
const takersOf = ({ operations }: CatalogTool, field: string): [string, Operation][] =>
  Object.entries(operations).filter(([, { fields }]) => Object.hasOwn(fields, field));

/** Which actions take a field, with `*` on those that need it; nothing when every one does alike. */
function actionsOf(tool: CatalogTool, field: string): string {
  const takers = takersOf(tool, field);
  const needs = takers.filter(([, { required }]) => required.includes(field)).length;
  const everyone = Object.keys(tool.operations);
  const alike = needs === 0 || needs === takers.length;
  if (tool.selector === undefined || (takers.length === everyone.length && alike)) {
    return '';
  }
  const others = everyone.filter((name) => !takers.some(([taker]) => taker === name));
  if (alike && others.length < 3 && takers.length > 3) {
    return ` [all but ${others.join(', ')}${needs === 0 ? '' : '; required'}]`;
  }
  const names = takers.map(([name, { required }]) =>
    required.includes(field) ? `${name}*` : name,
  );
  return ` [${names.join(', ')}]`;
}

/** The words for the fields inside an object, or inside each object of a list. */
function describeInside(schema: JsonSchema, words: Record<string, string>): JsonSchema {
  if (schema.items !== undefined) {
    return { ...schema, items: describeInside(schema.items, words) };
  }
  const fields = Object.entries(schema.properties ?? {}).map(([name, field]) => {
    const description = words[name];
    return [name, description === undefined ? field : { ...field, description }];
  });
  return { ...schema, properties: Object.fromEntries(fields) };
}

/** One field as every operation that takes it can take it. */
function fieldSchema(tool: CatalogTool, field: string, doc: FieldDoc): JsonSchema {
  const schemas = takersOf(tool, field).flatMap(([, { fields }]) => fields[field] ?? []);
  const [first, ...rest] = schemas;
  if (first === undefined) {
    throw new Error(`no operation of ${tool.name} takes ${field}`);
  }
  if (typeof doc === 'string') {
    return rest.reduce(either, first);
  }
  const merged = doc.schema ?? rest.reduce(either, first);
  return doc.fields === undefined ? merged : describeInside(merged, doc.fields);
}

/** A tool's input as one flat object: its selector, then every field any operation takes. */
function inputOf(tool: CatalogTool): Tool['inputSchema'] {
  const { fallback, fields, operations, selector } = tool;
  const every = Object.values(operations);
  const shown = Object.entries(fields)
    .filter(([field]) => field !== selector)
    .map(([field, doc]) => {
      const schema = fieldSchema(tool, field, doc);
      const description = `${textOf(doc)}${actionsOf(tool, field)}`;
      return [field, { ...schema, description }] as const;
    });
  const required = Object.keys(fields).filter((field) =>
    every.every((operation) => operation.required.includes(field)),
  );
  return {
    additionalProperties: false,
    properties: {
      ...(selector === undefined
        ? {}
        : { [selector]: { enum: Object.keys(operations), type: 'string' } }),
      ...Object.fromEntries(shown),
    },
    required: [
      ...(selector === undefined || fallback !== undefined ? [] : [selector]),
      ...required,
    ],
    type: 'object',
  };
}

/** Whether a listed field needs the reader to know what `*` means. */
const usesStar = (input: Tool['inputSchema']): boolean => JSON.stringify(input).includes('*');

const annotationsFor = (reads: boolean): Tool['annotations'] => ({
  // Advice to the client. The grant decides what a call may do.
  destructiveHint: false,
  openWorldHint: false,
  readOnlyHint: reads,
});

function listed(tool: CatalogTool): Tool {
  const inputSchema = inputOf(tool);
  const star = usesStar(inputSchema)
    ? `Brackets name the ${tool.selector ?? 'action'}s that take a field; * requires it.`
    : undefined;
  return {
    annotations: annotationsFor(isReadTool(tool)),
    description: [tool.summary, tool.notes, star].filter((part) => part !== undefined).join(' '),
    inputSchema,
    name: tool.name,
  };
}

const HELP_SUMMARY = 'Explain a tool or one of its actions: fields, rules, and an example.';

const HELP: Tool = {
  annotations: annotationsFor(true),
  description: `${HELP_SUMMARY} Without a tool, list the tools.`,
  inputSchema: {
    additionalProperties: false,
    properties: {
      action: { description: 'An action, kind, or type of that tool.', type: 'string' },
      tool: { description: 'A tool name.', type: 'string' },
    },
    required: [],
    type: 'object',
  },
  name: 'help',
};
const helpInput = z.strictObject({ action: z.string().optional(), tool: z.string().optional() });

/** A device has manage access plus the operations reserved for paired clients. */
type Audience = AccessLevel | 'device';
const audienceOf = (access: AccessLevel, kind?: CredentialKind): Audience =>
  kind === 'device' ? 'device' : access;

const catalogFor = (audience: Audience) =>
  CATALOG.filter(({ operations }) =>
    Object.values(operations).every(({ method }) => {
      const rule = GRANT_RULES[method];
      return (
        rule !== undefined && !('refused' in rule) && (audience === 'device' || !rule.deviceOnly)
      );
    }),
  ).map((tool) => toolFor(tool, audience === 'device' ? 'manage' : audience));

const SHOWN: Record<Audience, CatalogTool[]> = {
  device: catalogFor('device'),
  manage: catalogFor('manage'),
  read: catalogFor('read'),
  write: catalogFor('write'),
};

const reads = (access: Audience): Tool[] => [...SHOWN[access].filter(isReadTool).map(listed), HELP];
const everything = (access: Audience): Tool[] => [
  ...reads(access),
  ...SHOWN[access].filter((tool) => !isReadTool(tool)).map(listed),
];
const LISTED: Record<Audience, Tool[]> = {
  device: everything('device'),
  manage: everything('manage'),
  read: reads('read'),
  write: everything('write'),
};

/** The tools a grant at this level can use. */
export function listTools(access: AccessLevel, kind?: CredentialKind): Tool[] {
  return LISTED[audienceOf(access, kind)];
}

/** A schema's type and allowed values, for the help. */
function typeText({ enum: values, format, items, type }: JsonSchema): string {
  if (values !== undefined) {
    return values.map((value) => String(value)).join(' | ');
  }
  const names = [type ?? []].flat().map((name) => (name === 'array' ? 'list' : name));
  const base = format === 'date-time' ? 'zoned timestamp' : names.join(' or ');
  return items === undefined
    ? base
    : `${base} of ${items.properties === undefined ? typeText(items) : 'objects'}`;
}

/** The fields inside an object, or inside each object of a list, one per line. */
function insideLines(schema: JsonSchema, doc: FieldDoc): string[] {
  const inner = schema.items ?? schema;
  const described = typeof doc === 'string' ? undefined : doc.fields;
  return Object.entries(inner.properties ?? {}).map(([name, field]) => {
    const words = described?.[name];
    const need = inner.required?.includes(name) === true ? '*' : '';
    return `    ${name}${need} (${typeText(field)})${words === undefined ? '' : `: ${words}`}`;
  });
}

/** Everything about one operation: what it claims, each field, and a call to copy. */
function operationHelp(tool: CatalogTool, name: string, operation: Operation): string {
  const { example, fields, required, says } = operation;
  const { selector } = tool;
  const title = Object.keys(tool.operations).length === 1 ? tool.name : `${tool.name} ${name}`;
  const selected = selector === undefined ? {} : { [selector]: name };
  const lines: string[] = [];
  for (const [field, doc] of Object.entries(tool.fields)) {
    // This operation's own schema, which can be narrower than the one the tool lists.
    const schema = fields[field];
    if (schema !== undefined && field !== selector) {
      const need = required.includes(field) ? '*' : '';
      lines.push(`  ${field}${need} (${typeText(schema)}): ${textOf(doc)}`);
      lines.push(...insideLines(schema, doc));
    }
  }
  return [
    `${title}: ${says}`,
    lines.length === 0 ? 'No fields.' : `Fields (* is required):\n${lines.join('\n')}`,
    `Example: ${JSON.stringify({ ...selected, ...example })}`,
  ].join('\n');
}

const ACCESS_NOTE = 'It writes, so it needs a grant with write access.';

/** A tool's help: its one operation in full, or each of its operations in a line. */
function toolHelp(tool: CatalogTool, access: AccessLevel): string {
  const operations = Object.entries(tool.operations);
  const intro = [
    tool.summary,
    tool.notes,
    access !== 'read' || isReadTool(tool) ? undefined : ACCESS_NOTE,
  ]
    .filter((part) => part !== undefined)
    .join(' ');
  const [only] = operations;
  if (only !== undefined && operations.length === 1) {
    return `${intro}\n${operationHelp(tool, ...only)}`;
  }
  const noun = tool.selector ?? 'form';
  const lines = operations.map(([name, { example, fields, required, says }]) => {
    const names = Object.keys(tool.fields)
      .filter((field) => Object.hasOwn(fields, field) && field !== tool.selector)
      .map((field) => (required.includes(field) ? `${field}*` : field));
    const call = tool.selector === undefined ? example : { [tool.selector]: name, ...example };
    return `  ${name}: ${says}\n    fields: ${names.join(', ') || 'none'}\n    example: ${JSON.stringify(call)}`;
  });
  return [
    `${tool.name}: ${intro}`,
    `Each ${noun}, with its fields (* is required):`,
    ...lines,
    `Call help with tool ${tool.name} and action <${noun}> for what each field takes.`,
  ].join('\n');
}

/** Answer a call to `help`. A reader may ask about a write, and learns that it needs more access. */
function help({ access, credentialKind }: Caller, input: Args): string {
  const { action, tool: name } = parseEngineInput(helpInput, input);
  const catalog = SHOWN[audienceOf(access, credentialKind)];
  if (name === undefined && action === undefined) {
    const tools = listTools(access, credentialKind).map((tool) => {
      const summary = catalog.find((entry) => entry.name === tool.name)?.summary ?? HELP_SUMMARY;
      return `${tool.name}: ${summary}`;
    });
    return [...tools, 'Call help with a tool for its fields and rules.'].join('\n');
  }
  const names = catalog.map((tool) => tool.name).join(', ');
  if (name === undefined) {
    throw new MimirError('validation', 'help needs the tool the action is in', `tools: ${names}`);
  }
  const tool = catalog.find((entry) => entry.name === name);
  if (tool === undefined) {
    throw new MimirError(
      'not_found',
      `there is no tool named ${name} to explain`,
      `tools: ${names}`,
    );
  }
  if (action === undefined) {
    return toolHelp(tool, access);
  }
  const operation = Object.hasOwn(tool.operations, action) ? tool.operations[action] : undefined;
  if (operation === undefined) {
    throw new MimirError(
      'not_found',
      `${name} has no action ${JSON.stringify(action)}`,
      `it has: ${Object.keys(tool.operations).join(', ')}`,
    );
  }
  return operationHelp(tool, action, operation);
}

/** The call for a tool by this name, whatever the grant's level: the Engine refuses what the grant does not allow. */
export function findTool(
  name: string,
): ((caller: Caller, input: Args) => Promise<string>) | undefined {
  if (name === HELP.name) {
    return async (caller, input) => help(caller, input);
  }
  const tool = CATALOG.find((entry) => entry.name === name);
  return tool === undefined ? undefined : (caller, input) => runCatalogTool(tool, caller, input);
}
