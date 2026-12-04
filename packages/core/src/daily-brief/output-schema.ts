import { BRIEF_THEMES } from '@mimir/contract';

import { ID_KEY_SOURCE, RECORD_ID_LETTERS } from '../ids';
import {
  MAX_ACTION_PROMPT,
  MAX_ACTION_STATEMENT,
  MAX_BRIEF,
  MAX_PIECES,
  MAX_RELATED_RECORDS,
  MAX_TITLE,
} from './validate';

/** A JSON Schema document, as the Agent SDK's `outputFormat` takes it. */
export type JsonSchema = Record<string, unknown>;

/** Text with at least one character that is not white space. */
const NOT_BLANK = String.raw`\S`;

/** Every id kind a piece may cite: a node, or a seed, artifact, delivery, or decision; never a brief. */
const CITABLE_LETTERS = Object.entries(RECORD_ID_LETTERS)
  .filter(([kind]) => kind !== 'brief')
  .map(([, letter]) => letter)
  .join('');
const CITABLE_ID = String.raw`^${ID_KEY_SOURCE}-[${CITABLE_LETTERS}]?\d+$`;

const text = (maxLength: number): JsonSchema => ({
  maxLength,
  minLength: 1,
  pattern: NOT_BLANK,
  type: 'string',
});

const textOrNull = (maxLength: number): JsonSchema => ({
  anyOf: [text(maxLength), { type: 'null' }],
});

/**
 * The brief writer's answer as a JSON Schema, for structured output (ADR 0048,
 * MMR-865). It states what a schema can: the shape, the project, the themes,
 * the number of pieces and citations, each field's length in code points, and
 * that text is not blank. The host's checks stay the authority and judge the
 * rest when the brief is saved: zero-width and other hidden characters, action pairing,
 * citations that resolve, and record ids in prose.
 */
export function briefOutputSchema(project: string): JsonSchema {
  const piece: JsonSchema = {
    additionalProperties: false,
    properties: {
      action_prompt: textOrNull(MAX_ACTION_PROMPT),
      action_statement: textOrNull(MAX_ACTION_STATEMENT),
      brief: text(MAX_BRIEF),
      related_records: {
        items: { pattern: CITABLE_ID, type: 'string' },
        maxItems: MAX_RELATED_RECORDS,
        minItems: 1,
        type: 'array',
        uniqueItems: true,
      },
      theme: { enum: [...BRIEF_THEMES], type: 'string' },
      title: text(MAX_TITLE),
    },
    required: ['theme', 'title', 'brief', 'related_records', 'action_statement', 'action_prompt'],
    type: 'object',
  };
  return {
    additionalProperties: false,
    properties: {
      pieces: { items: piece, maxItems: MAX_PIECES, type: 'array' },
      project: { const: project, type: 'string' },
    },
    required: ['project', 'pieces'],
    type: 'object',
  };
}
