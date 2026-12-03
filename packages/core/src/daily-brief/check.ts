import {
  parseIdentity,
  renderArtifactRef,
  renderDecisionRef,
  renderDeliveryRef,
  renderId,
} from '../ids';
import type { Identity } from '../ids';
import type { Store } from '../store';
import { checkBrief, idsToResolve, readBrief } from './validate';
import type { BriefValidation } from './validate';

type RecordIdentity = Exclude<Identity, { kind: 'project' | 'brief' }>;
type OfKind<K extends RecordIdentity['kind']> = Extract<RecordIdentity, { kind: K }>;

/**
 * Which of the wanted ids name a stored record, each kind by its own bounded
 * read: the nodes of the projects named, one batch read for seeds, and one
 * load per artifact, delivery, or decision.
 */
async function existingIds(
  store: Store,
  wanted: readonly RecordIdentity[],
  activeProjects: ReadonlySet<string>,
): Promise<Set<string>> {
  const ofKind = <K extends RecordIdentity['kind']>(kind: K) =>
    wanted.filter((identity): identity is OfKind<K> => identity.kind === kind);
  const found = new Set<string>();
  const nodeProjects = [...new Set(ofKind('node').map(({ key }) => key))];
  if (nodeProjects.length > 0) {
    for (const node of await store.loadNodesForProjects(nodeProjects, activeProjects)) {
      found.add(renderId({ key: node.project_id, seq: node.seq }));
    }
  }
  const seeds = ofKind('seed');
  if (seeds.length > 0) {
    for (const id of (await store.seeds.loadDescriptions(seeds)).keys()) {
      found.add(id);
    }
  }
  for (const ref of ofKind('artifact')) {
    if ((await store.artifacts.load(ref.key, ref.seq)) !== undefined) {
      found.add(renderArtifactRef(ref));
    }
  }
  for (const ref of ofKind('delivery')) {
    if ((await store.deliveries.load(ref.key, ref.seq)) !== undefined) {
      found.add(renderDeliveryRef(ref));
    }
  }
  for (const ref of ofKind('decision')) {
    const id = renderDecisionRef(ref);
    if ((await store.decisions.load(id)) !== undefined) {
      found.add(id);
    }
  }
  return found;
}

/**
 * Check a brief against the store: read it once, collect the record ids its
 * checkable pieces cite or name in an action prompt, find which resolve to a
 * record in an active project, and run the pure checks. A brief with no piece
 * to check reads nothing; otherwise the reads are the project list and what
 * the brief names, which the limits bound.
 */
export async function checkDailyBrief(
  store: Store,
  value: unknown,
  project: string,
): Promise<BriefValidation> {
  const reading = readBrief(value);
  if (reading.pieces.every(({ piece }) => piece === undefined)) {
    return checkBrief(reading, { project, projectKeys: new Set(), resolvable: new Set() });
  }
  const projects = await store.loadProjects();
  const projectKeys = new Set(projects.map(({ key }) => key));
  const activeProjects = new Set(projects.filter((p) => p.archived_at === null).map((p) => p.key));
  const wanted = [...idsToResolve(reading, projectKeys)]
    .map((id) => parseIdentity(id))
    .filter(
      (identity): identity is RecordIdentity =>
        identity !== null && identity.kind !== 'project' && identity.kind !== 'brief',
    )
    .filter(({ key }) => activeProjects.has(key));
  const resolvable = await existingIds(store, wanted, activeProjects);
  return checkBrief(reading, { project, projectKeys, resolvable });
}
