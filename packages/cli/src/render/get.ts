/** The record `get` hands Loom, and the id its `ids` view prints. */
import type { GetShown } from '@mimir/render';

/** The record `get` read, with its wire object and how the styled views render it. */
export type GetValue = GetShown & { wire: Record<string, unknown> };

/** The id the `ids` view prints for a record. */
export function idOf(value: Readonly<GetValue>): string {
  if (value.kind === 'brief') {
    return value.brief.id;
  }
  if (value.kind === 'decision') {
    return value.decision.id;
  }
  if (value.kind === 'guidance_rule') {
    return value.rule.id;
  }
  if (value.kind === 'guidance_change') {
    return value.change.id;
  }
  if (value.kind === 'delivery') {
    return value.delivery.id;
  }
  if (value.kind === 'node') {
    return value.node.id;
  }
  return value.kind === 'artifact' ? value.artifact.id : value.seed.id;
}
