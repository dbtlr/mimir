import { BRIEF_HINT, idTokensOf } from '@mimir/contract';

import { validation } from './errors';
import { parseIdentity } from './ids';
import type { Identity } from './ids';

/** The hint a refused delivery id carries: the verbs that do act on one. */
export const DELIVERY_HINT = 'read it with get KEY-dN and change its terms with update KEY-dN';

/** The hint a refused guidance id carries: a rule or a change takes only the guidance reads and writes, and a change the inbox marks. */
export const GUIDANCE_HINT =
  'guidance has reads and writes of its own, and this is not one of them';

const DECISION_HINT = 'use get, update, confirm, or overturn; decide records a new decision';
const ARTIFACT_HINT = 'an artifact takes get and update; attach adds one';
const SEED_NODE_HINT = 'act on a seed with promote / reject / resolve';
/** The hint for a project key given where a node id belongs; `noun` names what the caller accepts. */
const nodeIdHint = (noun = 'task, phase, or initiative') => `name a ${noun} (KEY-seq)`;
const SEED_ID_HINT = 'seed ids look like KEY-sN; list them with seeds';

/** What a verb acts on: a task or container node, or a seed. */
export type ExpectedKind = 'node' | 'seed';

const KIND_PHRASE: Record<Identity['kind'], string> = {
  artifact: 'an artifact',
  brief: 'a brief',
  decision: 'a decision',
  delivery: 'a delivery',
  guidance_change: 'a guidance change',
  guidance_rule: 'a guidance rule',
  node: 'a task or container',
  project: 'a project',
  seed: 'a seed',
};

/** The hint naming the verbs that apply to a wrong-kind id given to a node verb. */
const NODE_VERB_HINTS: Record<Identity['kind'], string | undefined> = {
  artifact: ARTIFACT_HINT,
  brief: BRIEF_HINT,
  decision: DECISION_HINT,
  delivery: DELIVERY_HINT,
  guidance_change: GUIDANCE_HINT,
  guidance_rule: GUIDANCE_HINT,
  node: undefined,
  project: undefined,
  seed: SEED_NODE_HINT,
};

/** The hint for a refused id of `kind`: seed verbs point at seed ids, node verbs at the verbs that fit. */
function wrongKindHint(kind: Identity['kind'], expected: ExpectedKind, noun?: string) {
  if (expected === 'seed') {
    return SEED_ID_HINT;
  }
  return kind === 'project' ? nodeIdHint(noun) : NODE_VERB_HINTS[kind];
}

/**
 * Refuse a well-formed id of a kind the verb cannot act on: a
 * behavioral `validation` error naming the id's actual kind, with a hint at the
 * verbs that do apply. A string that parses as no id passes through, so the
 * caller's own lookup reports it `not_found`. `noun` names what the verb acts
 * on, for the message (default: the expected kind's own phrase).
 */
export function refuseWrongKind(id: string, expected: ExpectedKind, noun?: string): void {
  const kind = parseIdentity(id)?.kind;
  if (kind === undefined || kind === expected) {
    return;
  }
  const target = noun ?? (expected === 'node' ? 'task or container' : 'seed');
  throw validation(
    `${id} is ${KIND_PHRASE[kind]}, not a ${target}`,
    wrongKindHint(kind, expected, noun),
  );
}

/**
 * Refuse a guidance rule or change named in any id-valued field: only the
 * guidance methods take one, whatever the field.
 */
export function refuseGuidanceInput(input: unknown): void {
  for (const id of idTokensOf(input)) {
    const kind = parseIdentity(id)?.kind;
    if (kind === 'guidance_rule' || kind === 'guidance_change') {
      throw validation(`${id} is ${KIND_PHRASE[kind]}`, GUIDANCE_HINT);
    }
  }
}

/** The hint a refused id carries when a verb takes only the records that have inbox entries. */
const INBOX_RECORD_HINT =
  'name a task, delivery, decision, guidance change, or brief (see mimir inbox -f ids)';

/** The kinds of record that never have an inbox entry. */
const NO_INBOX_ENTRY: ReadonlySet<Identity['kind']> = new Set([
  'artifact',
  'guidance_rule',
  'project',
  'seed',
]);

/**
 * Refuse a well-formed id whose record has no inbox entry as a `validation` error
 * that names the kinds `read` and `dismiss` take. Any other string passes through,
 * so the caller's own lookup reports it `not_found`.
 */
export function refuseNonInboxRecord(id: string): void {
  const kind = parseIdentity(id)?.kind;
  if (kind !== undefined && NO_INBOX_ENTRY.has(kind)) {
    throw validation(
      `${id} is ${KIND_PHRASE[kind]}, not a record with an inbox entry`,
      INBOX_RECORD_HINT,
    );
  }
}

/**
 * Refuse a decision or brief identity before another record's write checks its
 * fields: a behavioral refusal, not a parse error, for a verb that cannot act on it.
 * A guidance rule or change is refused with them, in any field that names a record.
 */
export function refuseDecisionOrBriefInput(input: unknown): void {
  refuseGuidanceInput(input);
  if (typeof input !== 'object' || input === null) {
    return;
  }
  const ids: unknown[] = [];
  if ('id' in input) {
    ids.push(input.id);
  }
  if ('ids' in input && Array.isArray(input.ids)) {
    ids.push(...input.ids);
  }
  for (const id of ids) {
    if (typeof id !== 'string') {
      continue;
    }
    const kind = parseIdentity(id)?.kind;
    if (kind === 'decision') {
      throw validation(`${id} is a decision`, DECISION_HINT);
    }
    if (kind === 'brief') {
      throw validation(`${id} is a brief`, BRIEF_HINT);
    }
  }
}
