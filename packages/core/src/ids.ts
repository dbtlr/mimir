/**
 * Human-readable IDs and the identity grammar (MMR-32). Every
 * entity has exactly one rendered id, spoken by every surface — echoes,
 * errors, facets, history, JSON/MCP, and the core/store seam.
 *
 *   project   bare `KEY`     (MMR)
 *   node      `KEY-seq`      (MMR-22)
 *   artifact  `KEY-aN`       (MMR-a1) — project-scoped, like tasks
 *   seed      `KEY-sN`       (MMR-s1) — project-anchored grooming record (MMR-244)
 *   delivery  `KEY-dN`       (MMR-d1) — project-anchored phase attempt (MMR-676)
 *   rule      `KEY-gN`       (MMR-g1) — a guidance rule (MMR-1103)
 *   change    `KEY-cN`       (MMR-c1) — a guidance change (MMR-1103)
 *
 * Any id-position accepts the full grammar; the *verb* rejects types it
 * can't act on (a behavioral error, not a parse error).
 */

import { ID_KEY_SOURCE, PROJECT_KEY_PATTERN, RECORD_ID_LETTERS } from '@mimir/contract';

export { ID_KEY_SOURCE, RECORD_ID_LETTERS } from '@mimir/contract';

export type NodeRef = {
  key: string;
  seq: number;
};

/** A parsed rendered id — which entity kind a token names. */
export type Identity =
  | { kind: 'project'; key: string }
  | { kind: 'node'; key: string; seq: number }
  | { kind: 'artifact'; key: string; seq: number }
  | { kind: 'seed'; key: string; seq: number }
  | { kind: 'decision'; key: string; seq: number }
  | { kind: 'brief'; key: string; seq: number }
  | { kind: 'delivery'; key: string; seq: number }
  | { kind: 'guidance_rule'; key: string; seq: number }
  | { kind: 'guidance_change'; key: string; seq: number };

/** A sequence is canonical: `0`, or digits with no leading zero. */
const idPattern = (letter: string) => new RegExp(`^(${ID_KEY_SOURCE})-${letter}(0|[1-9]\\d*)$`);

const PROJECT_PATTERN = PROJECT_KEY_PATTERN;
const NODE_PATTERN = idPattern('');
const ARTIFACT_PATTERN = idPattern(RECORD_ID_LETTERS.artifact);
const SEED_PATTERN = idPattern(RECORD_ID_LETTERS.seed);
const DECISION_PATTERN = idPattern(RECORD_ID_LETTERS.decision);
const DELIVERY_PATTERN = idPattern(RECORD_ID_LETTERS.delivery);
const BRIEF_PATTERN = idPattern(RECORD_ID_LETTERS.brief);
const RULE_PATTERN = idPattern(RECORD_ID_LETTERS.guidance_rule);
const CHANGE_PATTERN = idPattern(RECORD_ID_LETTERS.guidance_change);

/** Render a project key + sequence as the external `KEY-seq` node id. */
export function renderId(ref: NodeRef): string {
  return `${ref.key}-${String(ref.seq)}`;
}

/** Render a project key + artifact sequence as the external `KEY-aN` artifact id. */
export function renderArtifactRef(ref: NodeRef): string {
  return `${ref.key}-a${String(ref.seq)}`;
}

/** Render a project key + seed sequence as the external `KEY-sN` seed id (MMR-244). */
export function renderSeedRef(ref: NodeRef): string {
  return `${ref.key}-s${String(ref.seq)}`;
}

/** Parse a `KEY-sN` seed id back into its parts, or `null` if it isn't one (MMR-244). */
export function parseSeedRef(id: string): NodeRef | null {
  const match = SEED_PATTERN.exec(id);
  if (match === null) {
    return null;
  }
  const [, key, seqText] = match;
  if (key === undefined || seqText === undefined) {
    return null;
  }
  return { key, seq: Number(seqText) };
}

/** Does `value` parse as a seed id (`KEY-sN`)? The grammar the transport `upstream`
 * boundaries (CLI/MCP/HTTP) share (MMR-245/M5); the throw stays per-transport (CLI
 * usage/exit-2, MCP/HTTP validation) and core create/update stay tolerant-write. */
export function isSeedRef(value: string): boolean {
  return parseSeedRef(value) !== null;
}

/**
 * The explicit `upstream` clearing sentinel (MMR-301). Blank/absent never
 * clears (MMR-284 rejected that as ambiguous with "not touching the field") —
 * clearing takes the same deliberate wire token everywhere: CLI
 * `--upstream none`, the MCP `upstream` tool arg, and the HTTP PATCH body's
 * `upstream` field all read the literal string `"none"` and translate it to
 * `null` before it reaches `UpdateFields`. Collision-free: `SEED_PATTERN`
 * requires `[A-Z]{2,4}-s\d+`, so a real seed id can never render as `none`.
 */
export const UPSTREAM_CLEAR = 'none';

/**
 * Parse an `upstream` wire value into the shape `UpdateFields.upstream`
 * expects: the clear sentinel becomes `null`, a valid seed id passes through,
 * and anything else is `undefined` — not ours to validate; the caller throws
 * its own transport-shaped error (CLI usage/exit-2, MCP/HTTP validation) when
 * it sees `undefined` back for a non-empty input.
 */
export function parseUpstreamField(value: string): string | null | undefined {
  if (value === UPSTREAM_CLEAR) {
    return null;
  }
  return isSeedRef(value) ? value : undefined;
}

/** Parse a `KEY-seq` node id back into its parts, or `null` if it isn't one. */
export function parseId(id: string): NodeRef | null {
  const match = NODE_PATTERN.exec(id);
  if (match === null) {
    return null;
  }
  const [, key, seqText] = match;
  if (key === undefined || seqText === undefined) {
    return null;
  }
  return { key, seq: Number(seqText) };
}

/** Parse any rendered identity — `KEY` | `KEY-seq` | `KEY-aN` | `KEY-sN` | `KEY-dN` | `KEY-qN` | `KEY-bN` | `KEY-gN` | `KEY-cN` — or `null` if malformed. */
export function parseIdentity(token: string): Identity | null {
  if (PROJECT_PATTERN.test(token)) {
    return { key: token, kind: 'project' };
  }
  const artifact = ARTIFACT_PATTERN.exec(token);
  if (artifact !== null) {
    const [, key, seqText] = artifact;
    if (key !== undefined && seqText !== undefined) {
      return { key, kind: 'artifact', seq: Number(seqText) };
    }
  }
  const seed = SEED_PATTERN.exec(token);
  if (seed !== null) {
    const [, key, seqText] = seed;
    if (key !== undefined && seqText !== undefined) {
      return { key, kind: 'seed', seq: Number(seqText) };
    }
  }
  const decision = DECISION_PATTERN.exec(token);
  if (decision?.[1] !== undefined && decision[2] !== undefined) {
    return { key: decision[1], kind: 'decision', seq: Number(decision[2]) };
  }
  const delivery = parseDeliveryRef(token);
  if (delivery !== null) {
    return { ...delivery, kind: 'delivery' };
  }
  const brief = parseBriefRef(token);
  if (brief !== null) {
    return { ...brief, kind: 'brief' };
  }
  const rule = parseRuleRef(token);
  if (rule !== null) {
    return { ...rule, kind: 'guidance_rule' };
  }
  const change = parseChangeRef(token);
  if (change !== null) {
    return { ...change, kind: 'guidance_change' };
  }
  const node = parseId(token);
  if (node !== null) {
    return { key: node.key, kind: 'node', seq: node.seq };
  }
  return null;
}

/** Render the project-scoped delivery identity. */
export function renderDeliveryRef(ref: NodeRef): string {
  return `${ref.key}-d${String(ref.seq)}`;
}
/** Parse a delivery identity without treating it as a tree node. */
export function parseDeliveryRef(id: string): NodeRef | null {
  const match = DELIVERY_PATTERN.exec(id);
  const key = match?.[1];
  const seq = match?.[2];
  return key === undefined || seq === undefined ? null : { key, seq: Number(seq) };
}

export function renderDecisionRef(ref: NodeRef): string {
  return `${ref.key}-q${String(ref.seq)}`;
}

/** Render a project key + brief sequence as the external `KEY-bN` brief id (MMR-864). */
export function renderBriefRef(ref: NodeRef): string {
  return `${ref.key}-b${String(ref.seq)}`;
}

/** Parse a `KEY-bN` brief id without treating it as a tree node, or `null` if it isn't one. */
export function parseBriefRef(id: string): NodeRef | null {
  const match = BRIEF_PATTERN.exec(id);
  const key = match?.[1];
  const seq = match?.[2];
  return key === undefined || seq === undefined ? null : { key, seq: Number(seq) };
}

/** Render a project key + rule sequence as the external `KEY-gN` guidance rule id (MMR-1103). */
export function renderRuleRef(ref: NodeRef): string {
  return `${ref.key}-g${String(ref.seq)}`;
}

/** Parse a `KEY-gN` guidance rule id, or `null` if it isn't one. */
export function parseRuleRef(id: string): NodeRef | null {
  const match = RULE_PATTERN.exec(id);
  const key = match?.[1];
  const seq = match?.[2];
  return key === undefined || seq === undefined ? null : { key, seq: Number(seq) };
}

/** Render a project key + change sequence as the external `KEY-cN` guidance change id (MMR-1103). */
export function renderChangeRef(ref: NodeRef): string {
  return `${ref.key}-c${String(ref.seq)}`;
}

/** Parse a `KEY-cN` guidance change id, or `null` if it isn't one. */
export function parseChangeRef(id: string): NodeRef | null {
  const match = CHANGE_PATTERN.exec(id);
  const key = match?.[1];
  const seq = match?.[2];
  return key === undefined || seq === undefined ? null : { key, seq: Number(seq) };
}
