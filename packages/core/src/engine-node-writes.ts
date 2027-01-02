import {
  engineSchemas,
  engineViews,
  HANDLE_FIELD_KEYS,
  HANDLE_FIELD_ARGS,
  UNIFORM_VERBS,
  intentViews,
  storedTags,
  WRITE_ECHO_FACETS,
} from '@mimir/contract';
import type {
  DataFieldKey,
  Engine,
  EngineInput,
  EngineOutput,
  UniformArgs,
  UniformVerb,
} from '@mimir/contract';

import { createNode } from './create';
import { deriveSet } from './derive';
import { parseStoredInput, requireSeedUpstream, requireText } from './engine-input';
import { notFound, validation } from './errors';
import { parseIdentity } from './ids';
import { buildNodeView, getArtifact, nodeViewById, projectViewOf } from './intent';
import type { Project } from './model';
import {
  annotate,
  attachArtifact,
  depend,
  groomTasks,
  moveNode,
  releasedByArchive,
  reorder,
  resolveAttachTargets,
  tagEntities,
  undepend,
  untagEntities,
  updateArtifact,
  updateNode,
  updateProject,
} from './mutations';
import type { HandleFields } from './mutations';
import { OPS, parseOpChoice, seedOpFor } from './ops';
import { fileOutline } from './outline';
import { refuseDecisionOrBriefInput, refuseGuidanceInput } from './record-refusal';
import { resolveEntityTokenInSet } from './resolve-set';
import type { Store } from './store';

/**
 * The node-write Engine methods (MMR-517) as functions over a Store. Each
 * parses its contract input, runs the existing core mutation, and echoes the
 * written record with the write-echo facets and `Date` instants, like `done`.
 */

const ECHO = new Set(WRITE_ECHO_FACETS);

async function nodeEcho(store: Store, id: string) {
  const view = await nodeViewById(store, id, ECHO);
  if (view === undefined) {
    throw notFound(`${id} doesn't exist`);
  }
  return intentViews.node.parse(view);
}

async function projectEcho(store: Store, project: Project) {
  return intentViews.node.parse(await projectViewOf(store, project, ECHO));
}

/** A project key is not a node id: `hint` says what the caller can name or call instead. */
function refuseProjectKey(id: string, hint: string) {
  if (parseIdentity(id)?.kind === 'project') {
    throw validation(`${id} is a project, not a node`, hint);
  }
}

export async function createEngine(store: Store, input: EngineInput<'create'>) {
  refuseDecisionOrBriefInput(input);
  const raw = parseStoredInput(engineSchemas.create.input, input);
  const parsed = raw.tags === undefined ? raw : { ...raw, tags: storedTags(raw.tags) };
  if (parsed.type === 'task') {
    requireSeedUpstream(parsed.upstream);
  }
  if (parsed.type === 'project') {
    requireText(parsed.name, 'project name');
    return projectEcho(store, await createNode(store, parsed));
  }
  requireText(parsed.title, 'title');
  const node = await createNode(store, parsed);
  return nodeEcho(store, node.id);
}

export async function createOutlineEngine(
  store: Store,
  input: EngineInput<'createOutline'>,
): Promise<EngineOutput<'createOutline'>> {
  return fileOutline(store, parseStoredInput(engineSchemas.createOutline.input, input));
}

export async function updateEngine(store: Store, input: EngineInput<'update'>) {
  refuseDecisionOrBriefInput(input);
  const { expectedVersion, id, ...fields } = parseStoredInput(engineSchemas.update.input, input);
  refuseProjectKey(id, 'use updateProject for a project');
  requireSeedUpstream(fields.upstream);
  if (fields.title !== undefined) {
    requireText(fields.title, 'title');
  }
  await updateNode(store, id, fields, expectedVersion);
  return nodeEcho(store, id);
}

export async function updateProjectEngine(store: Store, input: EngineInput<'updateProject'>) {
  refuseDecisionOrBriefInput(input);
  const { id, ...fields } = parseStoredInput(engineSchemas.updateProject.input, input);
  return projectEcho(store, await updateProject(store, id, fields));
}

export async function annotateEngine(store: Store, input: EngineInput<'annotate'>) {
  refuseDecisionOrBriefInput(input);
  const { id, content } = parseStoredInput(engineSchemas.annotate.input, input);
  requireText(content, 'annotate content');
  await annotate(store, id, content);
  return nodeEcho(store, id);
}

export async function attachEngine(
  store: Store,
  input: EngineInput<'attach'>,
): Promise<EngineOutput<'attach'>> {
  refuseGuidanceInput(input);
  const {
    content,
    links = [],
    project,
    summary,
    tags,
    title,
  } = parseStoredInput(engineSchemas.attach.input, input);
  if (links.length === 0 && project === undefined) {
    throw validation('attach needs a link or a project');
  }
  requireText(content, 'attach content');
  const targets = await resolveAttachTargets(store, links, project);
  const { renderedId } = await attachArtifact(store, {
    content,
    linkNodeIds: targets.linkNodeIds,
    projectId: targets.projectId,
    summary,
    tags: tags === undefined ? undefined : storedTags(tags),
    title,
  });
  return intentViews.artifactDetail.parse(await getArtifact(store, renderedId, { content: true }));
}

/** Retitle or re-summarize an artifact, then echo its detail without the body, as `get` does. */
export async function updateArtifactEngine(
  store: Store,
  input: EngineInput<'updateArtifact'>,
): Promise<EngineOutput<'updateArtifact'>> {
  refuseGuidanceInput(input);
  const { id, ...fields } = parseStoredInput(engineSchemas.updateArtifact.input, input);
  const identity = parseIdentity(id);
  if (identity?.kind !== 'artifact') {
    throw notFound(`${id} doesn't exist`);
  }
  if (fields.title !== undefined || fields.summary !== undefined) {
    await updateArtifact(store, { key: identity.key, seq: identity.seq }, fields);
  }
  return intentViews.artifactDetail.parse(await getArtifact(store, id));
}

export async function dependEngine(store: Store, input: EngineInput<'depend'>) {
  refuseDecisionOrBriefInput(input);
  const { id, on } = parseStoredInput(engineSchemas.depend.input, input);
  await depend(store, id, on);
  return nodeEcho(store, id);
}

export async function undependEngine(store: Store, input: EngineInput<'undepend'>) {
  refuseDecisionOrBriefInput(input);
  const { id, on } = parseStoredInput(engineSchemas.undepend.input, input);
  await undepend(store, id, on);
  return nodeEcho(store, id);
}

export async function moveEngine(store: Store, input: EngineInput<'move'>) {
  refuseDecisionOrBriefInput(input);
  const { id, to } = parseStoredInput(engineSchemas.move.input, input);
  await moveNode(store, id, to);
  return nodeEcho(store, id);
}

export async function reorderEngine(store: Store, input: EngineInput<'reorder'>) {
  refuseDecisionOrBriefInput(input);
  const parsed = parseStoredInput(engineSchemas.reorder.input, input);
  const ref = 'ref' in parsed ? parsed.ref : null;
  await reorder(store, parsed.id, parsed.position, ref);
  return nodeEcho(store, parsed.id);
}

export async function groomEngine(store: Store, input: EngineInput<'groom'>) {
  refuseDecisionOrBriefInput(input);
  const { ids, state, note } = parseStoredInput(engineSchemas.groom.input, input);
  const nodes = await groomTasks(store, ids, state, note);
  // One snapshot and one derivation serve every echoed node.
  const set = deriveSet(await store.loadWorkingSet());
  const views = await Promise.all(
    nodes.flatMap((node) => {
      const current = set.nodeById.get(node.id);
      return current === undefined
        ? []
        : [buildNodeView(store.bodySections, store.artifacts, set, current, ECHO)];
    }),
  );
  return intentViews.nodes.parse(views);
}

/** Resolve tag targets (node, project, or artifact ids) against one snapshot. */
async function tagTargets(store: Store, ids: string[]) {
  const set = deriveSet(await store.loadWorkingSet());
  return ids.map((token) => resolveEntityTokenInSet(set, token));
}

export async function tagEngine(store: Store, input: EngineInput<'tag'>) {
  refuseDecisionOrBriefInput(input);
  const { ids, tags: given } = parseStoredInput(engineSchemas.tag.input, input);
  const tags = storedTags(given);
  await tagEntities(store, await tagTargets(store, ids), tags);
  return { ids, tags };
}

export async function untagEngine(store: Store, input: EngineInput<'untag'>) {
  refuseDecisionOrBriefInput(input);
  const { ids, tags } = parseStoredInput(engineSchemas.untag.input, input, ['tags']);
  const removed = await untagEntities(store, await tagTargets(store, ids), tags);
  return { ids, removed, tags };
}

/** The resume handles a uniform verb's fact declares, read off its parsed arguments. */
function handleArgs(args: UniformArgs, declared: readonly DataFieldKey[]): HandleFields {
  const fields: HandleFields = {};
  for (const key of HANDLE_FIELD_KEYS) {
    const arg = HANDLE_FIELD_ARGS[key];
    const value = args[arg];
    if (declared.includes(key) && value !== undefined) {
      fields[arg] = value;
    }
  }
  return fields;
}

/**
 * One uniform verb, driven by its registry entry: the fact names the
 * arguments it takes and the binding runs the core mutation. A seed id on a
 * verb that accepts seeds moves the seed and echoes it.
 */
async function uniformEngine(store: Store, verb: UniformVerb, input: unknown) {
  const spec = OPS[verb];
  refuseDecisionOrBriefInput(input);
  const args: UniformArgs = parseStoredInput(engineSchemas[verb].input, input);
  if (parseIdentity(args.id)?.kind === 'delivery') {
    throw validation(
      `${args.id} is a delivery, not a task`,
      'a delivery has its own start, submit, return, land, abandon, block, and park',
    );
  }
  if (spec.subject === 'task') {
    refuseProjectKey(args.id, 'name a task in it (KEY-seq)');
  }
  const seedRun = seedOpFor(verb, args.id);
  if (seedRun !== undefined) {
    return intentViews.seed.parse(await seedRun(store, args.id, args.reason));
  }
  const choiceName = spec.choice?.name;
  const choice =
    choiceName === undefined
      ? undefined
      : parseOpChoice(verb, spec, stringOrUndefined(Reflect.get(args, choiceName)));
  const result = await spec.run(
    store,
    args.id,
    args.reason,
    handleArgs(args, spec.fields ?? []),
    choice,
    args.startExpectation === undefined ? undefined : { startExpectation: args.startExpectation },
  );
  if (!('key' in result)) {
    const { agreement_changes, rule_changes } = result;
    const node = await nodeEcho(store, result.id);
    return rule_changes === undefined && agreement_changes === undefined
      ? node
      : engineViews.done.parse({
          ...node,
          ...(rule_changes && { rule_changes }),
          ...(agreement_changes && { agreement_changes }),
        });
  }
  const echo = await projectEcho(store, result);
  // The archive just landed, so what it freed is computed against the settled state.
  return verb === 'archive'
    ? engineViews.archive.parse({ ...echo, released: await releasedByArchive(store, result.key) })
    : echo;
}

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** The Store a uniform-verb method runs against, read from the Engine that extends the base. */
class UniformVerbMethods {
  declare protected readonly store: Store;
}
for (const verb of UNIFORM_VERBS) {
  Object.defineProperty(UniformVerbMethods.prototype, verb, {
    // Writable and configurable, like a class method.
    configurable: true,
    value(this: UniformVerbMethods, input: unknown) {
      return uniformEngine(this.store, verb, input);
    },
    writable: true,
  });
}

/**
 * The fifteen uniform verbs as Engine methods, derived from the operation
 * registry rather than written out. `LocalEngine` extends it.
 */
// The loop above installs exactly the UNIFORM_VERBS methods this type names.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion
export const UniformEngineBase = UniformVerbMethods as unknown as abstract new () => Pick<
  Engine,
  UniformVerb
>;
