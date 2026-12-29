import type { T3Catalog } from '../server/t3-states';

/** A model T3 offers by its exact ID, and the providers that have it. */
export type OfferedModel = { id: string; providers: string[] };

/**
 * The models T3 offers for a project, each exact ID once however many providers
 * or systems have it; undefined while T3 is not connected. They are suggestions:
 * a saved ID says nothing of a machine or a provider.
 */
export function offeredModels(catalog: T3Catalog): OfferedModel[] | undefined {
  if (catalog.state !== 'connected') {
    return undefined;
  }
  const providers = new Map<string, Set<string>>();
  for (const system of catalog.systems) {
    for (const provider of system.status === 'reachable' ? system.providers : []) {
      for (const { id } of provider.models) {
        providers.set(id, (providers.get(id) ?? new Set()).add(provider.displayName));
      }
    }
  }
  return [...providers]
    .map(([id, names]) => ({ id, providers: [...names] }))
    .toSorted((a, b) => a.id.localeCompare(b.id, 'en'));
}
