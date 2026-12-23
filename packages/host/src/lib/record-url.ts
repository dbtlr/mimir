/**
 * Record URLs: a record's path is its ID split at
 * the hyphen, under its project — `MMR-417` lives at `/p/MMR/417`. The
 * translation is mechanical in both directions, so no lookup is ever needed.
 */

import type { SearchKind } from '@mimir/contract';

/** The inbox of every kind of entry across projects, a top-level page. */
export const INBOX_PATH = '/inbox';

/** The Needs you page: the whole needs-you set, grouped by project, which the focus queue returns to. */
export const NEEDS_YOU_PATH = '/needs-you';

const KEY = /^[A-Z]{2,4}$/;
const NODE_SUFFIX = /^\d+$/;
const BARE_NODE = /^([A-Z]{2,4})-(\d+)$/;
/** A record id with a letter before its number: a seed's, an artifact's, and so on. */
const BARE_LETTERED = /^([A-Z]{2,4})-([ABCDGS])(\d+)$/;

/** Router target for a work node's page: `nodeLink('MMR-417')` → `/p/MMR/417`. */
export function nodeLink(id: string) {
  const dash = id.indexOf('-');
  return {
    params: { key: id.slice(0, dash), seq: id.slice(dash + 1) },
    to: '/p/$key/$seq' as const,
  };
}

/** Router target for a seed's page: `seedLink('MMR-s41')` → `/p/MMR/s41`. */
export function seedLink(id: string) {
  const dash = id.indexOf('-');
  return {
    params: { key: id.slice(0, dash), seq: id.slice(dash + 2) },
    to: '/p/$key/s{$seq}' as const,
  };
}

/** A seed page's path as text, for copying and display: `/p/MMR/s41`. */
export function seedPath(id: string): string {
  const { params } = seedLink(id);
  return `/p/${params.key}/s${params.seq}`;
}

/** Router target for an artifact's page: `artifactLink('MMR-a219')` → `/p/MMR/a219`. */
export function artifactLink(id: string) {
  const dash = id.indexOf('-');
  return {
    params: { key: id.slice(0, dash), seq: id.slice(dash + 2) },
    to: '/p/$key/a{$seq}' as const,
  };
}

/** An artifact page's path as text, for copying and display: `/p/MMR/a219`. */
export function artifactPath(id: string): string {
  const { params } = artifactLink(id);
  return `/p/${params.key}/a${params.seq}`;
}

/** Router target for any record's page, by kind. */
export function recordLink(record: { kind: SearchKind; id: string }) {
  switch (record.kind) {
    case 'project': {
      return { params: { key: record.id }, to: '/p/$key' as const };
    }
    case 'seed': {
      return seedLink(record.id);
    }
    case 'artifact': {
      return artifactLink(record.id);
    }
    default: {
      return nodeLink(record.id);
    }
  }
}

/** A project key typed as text (`mmr`, `MMR`) in its canonical spelling, or undefined when it is not a key. */
export function canonicalProjectKey(text: string | undefined): string | undefined {
  const upper = text?.toUpperCase();
  return upper !== undefined && KEY.test(upper) ? upper : undefined;
}

/** The node id a record path names, or undefined when the suffix is not a node's. */
export function nodeIdOf(key: string, suffix: string): string | undefined {
  const upper = key.toUpperCase();
  return KEY.test(upper) && NODE_SUFFIX.test(suffix) ? `${upper}-${suffix}` : undefined;
}

/** The seed id a seed path names (`s41` arrives as `41`), or undefined off the grammar. */
export function seedIdOf(key: string, seq: string): string | undefined {
  const upper = key.toUpperCase();
  return KEY.test(upper) && NODE_SUFFIX.test(seq) ? `${upper}-s${seq}` : undefined;
}

/** The artifact id an artifact path names (`a219` arrives as `219`), or undefined off the grammar. */
export function artifactIdOf(key: string, seq: string): string | undefined {
  const upper = key.toUpperCase();
  return KEY.test(upper) && NODE_SUFFIX.test(seq) ? `${upper}-a${seq}` : undefined;
}

/**
 * Where an unmatched path that is a bare ID or project key goes, judged by
 * grammar alone and in any case: `/mmr-417` → `/p/MMR/417`, `/mmr-s41` →
 * `/p/MMR/s41`, and the same for an artifact, a brief, a delivery, a rule (`/mmr-g7` →
 * `/p/MMR/g7`), and a guidance change; `/MMR` → `/p/MMR`.
 * The record page owns the not-found state when no such record exists.
 */
export function bareIdRedirect(segment: string) {
  const upper = segment.toUpperCase();
  if (KEY.test(upper)) {
    return { params: { key: upper }, to: '/p/$key' as const };
  }
  if (BARE_NODE.test(upper)) {
    return nodeLink(upper);
  }
  const [, key, letter, seq] = BARE_LETTERED.exec(upper) ?? [];
  if (key === undefined || letter === undefined) {
    return undefined;
  }
  const id = `${key}-${letter.toLowerCase()}${seq ?? ''}`;
  switch (letter) {
    case 'A': {
      return artifactLink(id);
    }
    case 'B': {
      return briefLink(id);
    }
    case 'C': {
      return changeLink(id);
    }
    case 'D': {
      return deliveryLink(id);
    }
    case 'G': {
      return ruleLink(id);
    }
    default: {
      return seedLink(id);
    }
  }
}

/** Router target for a daily brief's page: `briefLink('MMR-b4')` → `/p/MMR/b4`. */
export function briefLink(id: string) {
  const dash = id.indexOf('-');
  return {
    params: { key: id.slice(0, dash), seq: id.slice(dash + 2) },
    to: '/p/$key/b{$seq}' as const,
  };
}

/** A brief page's path as text: `/p/MMR/b4`. */
export function briefPath(id: string): string {
  const { params } = briefLink(id);
  return `/p/${params.key}/b${params.seq}`;
}

/** The brief id a brief path names (`b4` arrives as `4`), or undefined off the grammar. */
export function briefIdOf(key: string, seq: string): string | undefined {
  const upper = key.toUpperCase();
  return KEY.test(upper) && NODE_SUFFIX.test(seq) ? `${upper}-b${seq}` : undefined;
}

/** Router target and canonical address for a delivery record. */
export function deliveryLink(id: string) {
  const dash = id.indexOf('-');
  return {
    params: { key: id.slice(0, dash), seq: id.slice(dash + 2) },
    to: '/p/$key/d{$seq}' as const,
  };
}
export function deliveryPath(id: string): string {
  const { params } = deliveryLink(id);
  return `/p/${params.key}/d${params.seq}`;
}
export function deliveryIdOf(key: string, seq: string): string | undefined {
  const upper = key.toUpperCase();
  return KEY.test(upper) && NODE_SUFFIX.test(seq) ? `${upper}-d${seq}` : undefined;
}

/** Router target for a guidance rule's page: `ruleLink('MMR-g7')` → `/p/MMR/g7`. */
export function ruleLink(id: string) {
  const dash = id.indexOf('-');
  return {
    params: { key: id.slice(0, dash), seq: id.slice(dash + 2) },
    to: '/p/$key/g{$seq}' as const,
  };
}

/** A rule page's path as text, for copying and display: `/p/MMR/g7`. */
export function rulePath(id: string): string {
  const { params } = ruleLink(id);
  return `/p/${params.key}/g${params.seq}`;
}

/** The rule id a rule path names (`g7` arrives as `7`), or undefined off the grammar. */
export function ruleIdOf(key: string, seq: string): string | undefined {
  const upper = key.toUpperCase();
  return KEY.test(upper) && NODE_SUFFIX.test(seq) ? `${upper}-g${seq}` : undefined;
}

/** Router target for a guidance change's page: `changeLink('MMR-c1')` → `/p/MMR/c1`. */
export function changeLink(id: string) {
  const dash = id.indexOf('-');
  return {
    params: { key: id.slice(0, dash), seq: id.slice(dash + 2) },
    to: '/p/$key/c{$seq}' as const,
  };
}

/** A change page's path as text, for copying and display: `/p/MMR/c1`. */
export function changePath(id: string): string {
  const { params } = changeLink(id);
  return `/p/${params.key}/c${params.seq}`;
}

/** The change id a change path names (`c1` arrives as `1`), or undefined off the grammar. */
export function changeIdOf(key: string, seq: string): string | undefined {
  const upper = key.toUpperCase();
  return KEY.test(upper) && NODE_SUFFIX.test(seq) ? `${upper}-c${seq}` : undefined;
}
