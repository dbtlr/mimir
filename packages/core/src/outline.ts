import {
  HANDLE_FIELD_ARGS,
  HANDLE_FIELD_KEYS,
  isOutlineName,
  refuseNonCanonicalId,
  storedTags,
  tagRefusal,
} from '@mimir/contract';
import type { EngineInput, OutlineEntry, OutlineView } from '@mimir/contract';

import { insertPhase, insertTask, refuseParentType } from './create';
import type { CreatePhaseInput, CreateTaskInput } from './create';
import { requireSeedUpstream, requireText } from './engine-input';
import { MimirError, RecordsRefusalError, validation } from './errors';
import { parsePriorityValue, parseSizeValue } from './field-spec';
import type { Node } from './model';
import { requireNode, stamp } from './mutations/common';
import { normalizeSummary, refuseExcessMarkdown } from './mutations/data';
import { addDependency, loadDependencyGraph, refuseContainerLoop } from './mutations/dependency';
import { applyHandlePatch } from './mutations/handles';
import type { MainHandleFields } from './mutations/handles';
import { refuseWrongKind } from './record-refusal';
import type { Store, StoreWriter } from './store';

/**
 * File an outline (MMR-1144): phases, tasks, and their dependencies, all or
 * nothing. The outline goes through the same steps as separate creates and
 * depends, inside one transaction, so each rule has one home. A refusal does not
 * stop the pass: it is noted, the entry goes on without the refused part, and
 * the transaction is rolled back with every problem listed. A preview is the
 * same pass, rolled back.
 */

type Outline = EngineInput<'createOutline'>;

/** What an entry waits on: another entry by its index, or a record that exists. */
type Prereq = { entry: number } | { record: Node };

/** Carries a preview's answer out of the transaction it rolls back. */
class PreviewRollbackError extends Error {
  override name = 'PreviewRollbackError';
  readonly view: OutlineView;

  constructor(view: OutlineView) {
    super('an outline preview was rolled back');
    this.view = view;
  }
}

export async function fileOutline(store: Store, outline: Outline): Promise<OutlineView> {
  if (outline.preview !== true) {
    return store.transact((w) => writeOutline(w, outline));
  }
  try {
    return await store.transact(async (w) => {
      throw new PreviewRollbackError(await writeOutline(w, outline));
    });
  } catch (error) {
    if (error instanceof PreviewRollbackError) {
      return error.view;
    }
    throw error;
  }
}

/** The first entry with each name, which is the one a reference means. */
function entriesByName({ entries }: Pick<Outline, 'entries'>): Map<string, number> {
  const byName = new Map<string, number>();
  for (const [index, { name }] of entries.entries()) {
    if (!byName.has(name)) {
      byName.set(name, index);
    }
  }
  return byName;
}

/**
 * Every id of an existing record the outline names. A reference that is neither
 * an entry's name nor shaped like one is read as a record id, whatever it holds,
 * so a caller that limits which records may be named checks exactly what the
 * filing looks up.
 */
export function outlineRecordIds(outline: Outline): string[] {
  const names = entriesByName(outline);
  const references = outline.entries.flatMap((entry) => [
    ...(entry.parent === undefined ? [] : [entry.parent]),
    ...(entry.dependsOn ?? []),
  ]);
  return [
    outline.parent,
    ...references.filter((token) => !names.has(token) && !isOutlineName(token)),
    ...outline.entries.flatMap((entry) =>
      entry.type === 'task' && entry.upstream !== undefined ? [entry.upstream] : [],
    ),
  ];
}

/** The outline's own parent, in the order of its problems. */
const OUTLINE_PARENT = -1;

/** The problems found so far, each with the index of the entry it concerns. */
function problemList({ entries }: Outline, names: ReadonlyMap<string, number>) {
  const found: { at: number; error: MimirError }[] = [];

  const label = (at: number): string => {
    const name = entries[at]?.name;
    if (name === undefined) {
      return "the outline's parent";
    }
    // A name that is malformed or taken does not say which entry this is.
    return isOutlineName(name) && names.get(name) === at
      ? name
      : `entry ${String(at + 1)} (${JSON.stringify(name)})`;
  };

  return {
    /** Run one step; its refusal joins the list, and the step yields nothing. */
    attempt: async <T>(at: number, step: () => T | Promise<T>): Promise<T | undefined> => {
      try {
        return await step();
      } catch (error) {
        // Only a refusal of the input is the outline's problem; a fault ends the write.
        if (!(error instanceof MimirError) || error.code === 'invariant') {
          throw error;
        }
        found.push({ at, error });
        return undefined;
      }
    },
    /** Refuse the outline when anything was found, in entry order. */
    refuseAny: (): void => {
      const [first] = found;
      if (first === undefined) {
        return;
      }
      const { code } = first.error;
      throw new RecordsRefusalError(
        found.every(({ error }) => error.code === code) ? code : 'validation',
        (see) => {
          const lines = found
            .toSorted((a, b) => a.at - b.at)
            .map(({ at, error }) => {
              const { hint, message } =
                error instanceof RecordsRefusalError ? error.seenBy(see) : error;
              return [`${label(at)}: ${message}`, ...(hint === undefined ? [] : [hint])].join('; ');
            });
          return {
            hint: 'fix every problem and send the outline again; nothing was written',
            message: `the outline has ${String(found.length)} problem${found.length === 1 ? '' : 's'}:\n${lines.join('\n')}`,
          };
        },
      );
    },
  };
}

type Attempt = ReturnType<typeof problemList>['attempt'];

async function writeOutline(w: StoreWriter, outline: Outline): Promise<OutlineView> {
  const { entries } = outline;
  const names = entriesByName(outline);
  const problems = problemList(outline, names);
  const { attempt } = problems;

  // Records are looked up before anything is inserted, so an id that this write
  // is about to hand out is still missing.
  const parent = await attempt(OUTLINE_PARENT, () => requireOutlineParent(w, outline.parent));
  const parents: (number | undefined)[] = [];
  const prereqs: Prereq[][] = [];
  for (const [at, entry] of entries.entries()) {
    await attempt(at, () => {
      refuseName(entry.name, at, names);
    });
    parents.push(await attempt(at, () => parentEntry(entry, entries, names)));
    const waits: Prereq[] = [];
    for (const token of new Set(entry.dependsOn)) {
      const prereq = await attempt(at, () => findPrereq(w, token, names));
      if (prereq !== undefined) {
        waits.push(prereq);
      }
    }
    prereqs.push(waits);
  }

  const nodes = await insertEntries(w, entries, parents, parent, attempt);

  const nameById = new Map([...nodes].map(([at, node]) => [node.id, entries[at]?.name]));
  const graph = await loadDependencyGraph(w);
  if (parent !== undefined) {
    // Every entry is under this parent, so its rollup reaches any loop they close.
    const added = new Set([...nodes.values()].map(({ id }) => id));
    await attempt(OUTLINE_PARENT, () => {
      refuseContainerLoop(graph.set.ws, parent.id, added);
    });
  }
  for (const [at, waits] of prereqs.entries()) {
    const { id } = requireFiled(nodes, at);
    for (const prereq of waits) {
      const on = 'record' in prereq ? prereq.record : requireFiled(nodes, prereq.entry);
      await attempt(at, () =>
        addDependency(w, graph, id, on.id, (record) => nameById.get(record) ?? record),
      );
    }
    if (waits.length > 0) {
      await stamp(w, id);
    }
  }

  problems.refuseAny();
  if (parent === undefined) {
    throw new Error('an outline without a parent passed its checks');
  }

  const preview = outline.preview === true;
  /** A filed entry's id; the ids of a preview are rolled back with its records. */
  const idOf = (at: number) => (preview ? null : requireFiled(nodes, at).id);
  return {
    entries: entries.map(({ name, type }, at) => {
      const parentAt = parents[at];
      return {
        dependsOn: (prereqs[at] ?? []).map((prereq) =>
          'record' in prereq
            ? { id: prereq.record.id, name: null, title: prereq.record.title }
            : {
                id: idOf(prereq.entry),
                name: entries[prereq.entry]?.name ?? null,
                title: requireFiled(nodes, prereq.entry).title,
              },
        ),
        id: idOf(at),
        name,
        parent: parentAt === undefined ? null : (entries[parentAt]?.name ?? null),
        title: requireFiled(nodes, at).title,
        type,
      };
    }),
    ids: preview ? [] : entries.map(({ name }, at) => ({ id: requireFiled(nodes, at).id, name })),
    parent: { id: parent.id, title: parent.title, type: parent.type },
    preview,
  };
}

function requireFiled(nodes: ReadonlyMap<number, Node>, at: number): Node {
  const node = nodes.get(at);
  if (node === undefined) {
    throw new Error(`outline entry ${String(at + 1)} was not filed`);
  }
  return node;
}

/** The existing record the outline goes under: an initiative or a phase. */
async function requireOutlineParent(w: StoreWriter, id: string): Promise<Node> {
  const expected = 'phase or initiative';
  refuseWrongKind(id, 'node', expected);
  const node = await requireNode(w, id);
  if (node.type === 'task') {
    throw validation(`${id} is a task, not a ${expected}`);
  }
  return node;
}

function refuseName(name: string, at: number, names: ReadonlyMap<string, number>): void {
  if (!isOutlineName(name)) {
    throw validation(
      'a name starts with a lowercase letter and holds up to 64 letters, digits, hyphens, and underscores',
    );
  }
  const first = names.get(name);
  if (first !== undefined && first !== at) {
    throw validation(`entry ${String(first + 1)} already has this name`);
  }
}

const unknownName = (name: string) => validation(`no entry is named ${name}`);

/** The phase entry that holds `entry`, or undefined under the outline's own parent. */
function parentEntry(
  entry: OutlineEntry,
  entries: readonly OutlineEntry[],
  names: ReadonlyMap<string, number>,
): number | undefined {
  if (entry.parent === undefined) {
    return undefined;
  }
  const at = names.get(entry.parent);
  const parent = at === undefined ? undefined : entries[at];
  if (parent === undefined) {
    throw isOutlineName(entry.parent)
      ? unknownName(entry.parent)
      : validation(
          `parent names a phase in this outline, not a record: ${entry.parent}`,
          "leave it out to file under the outline's own parent",
        );
  }
  refuseParentType(entry.type, parent.type);
  return at;
}

async function findPrereq(
  w: StoreWriter,
  token: string,
  names: ReadonlyMap<string, number>,
): Promise<Prereq> {
  const entry = names.get(token);
  if (entry !== undefined) {
    return { entry };
  }
  if (isOutlineName(token)) {
    throw unknownName(token);
  }
  refuseNonCanonicalId(token);
  return { record: await requireNode(w, token) };
}

/**
 * Insert every entry in the order given, except that a phase goes in before the
 * first task under it. An entry whose own parent is refused is tried under
 * the outline's parent, and one that cannot go there either is filed under a
 * stand-in, so what waits on it is still checked.
 */
async function insertEntries(
  w: StoreWriter,
  entries: readonly OutlineEntry[],
  parents: readonly (number | undefined)[],
  parent: Node | undefined,
  attempt: Attempt,
): Promise<Map<number, Node>> {
  const nodes = new Map<number, Node>();
  let standIn: string | undefined;

  const insert = async (at: number): Promise<Node> => {
    const entry = entries[at];
    if (entry === undefined) {
      throw new Error(`the outline has no entry ${String(at + 1)}`);
    }
    const parentAt = parents[at];
    // Only a task has a parent entry, and that entry is a phase, so this never loops.
    const under =
      parentAt === undefined ? parent : (nodes.get(parentAt) ?? (await insert(parentAt)));
    const create = await creator(w, entry, (step) => attempt(at, step));
    let node = under && (await attempt(at, () => create(under.id)));
    if (node === undefined) {
      standIn ??= await insertStandIn(w);
      node = await create(standIn);
    }
    nodes.set(at, node);
    return node;
  };

  for (const at of entries.keys()) {
    if (!nodes.has(at)) {
      await insert(at);
    }
  }
  return nodes;
}

/** The `n`th four-letter project key, from `AAAA`. */
function keyAt(n: number): string {
  return [17_576, 676, 26, 1]
    .map((place) => String.fromCharCode(65 + (Math.floor(n / place) % 26)))
    .join('');
}

/**
 * An initiative in a project of its own, for the entries of an outline that is
 * already refused. It is rolled back with them.
 */
async function insertStandIn(w: StoreWriter): Promise<string> {
  const taken = new Set((await w.loadWorkingSet()).projects.map(({ key }) => key));
  let n = 0;
  while (taken.has(keyAt(n))) {
    n += 1;
  }
  const key = keyAt(n);
  await w.insertProject({ description: null, key, name: 'Stand-in' });
  const node = await w.insertNode({
    description: null,
    parent_id: null,
    project_id: key,
    title: 'Stand-in',
    type: 'initiative',
  });
  return node.id;
}

/**
 * Check an entry's fields one at a time with the rules `create` has, so each
 * bad one is listed, and return the create for the rest of them.
 */
async function creator(
  w: StoreWriter,
  entry: OutlineEntry,
  attempt: <T>(step: () => T) => Promise<T | undefined>,
): Promise<(parentId: string) => Promise<Node>> {
  await attempt(() => {
    requireText(entry.title, 'title');
  });
  const common = {
    description: await attempt(() => {
      refuseExcessMarkdown(entry.description);
      return entry.description;
    }),
    summary: await attempt(() => normalizeSummary(entry.summary ?? null)),
    tags: await checkedTags(entry.tags ?? [], attempt),
    title: entry.title,
  };
  if (entry.type === 'phase') {
    const input: Omit<CreatePhaseInput, 'parentId'> = {
      ...common,
      openEnded: entry.openEnded,
      target: entry.target,
    };
    return (parentId) => insertPhase(w, { ...input, parentId });
  }
  const input: Omit<CreateTaskInput, 'parentId'> = {
    ...common,
    externalRef: entry.externalRef,
    groomed: entry.groomed,
    handles: await checkedHandles(entry.handles ?? {}, attempt),
    priority: await attempt(() => parsePriorityValue(entry.priority)),
    size: await attempt(() => parseSizeValue(entry.size)),
    upstream: await attempt(() => {
      if (entry.upstream !== undefined) {
        refuseNonCanonicalId(entry.upstream);
      }
      requireSeedUpstream(entry.upstream);
      return entry.upstream;
    }),
  };
  return (parentId) => insertTask(w, { ...input, parentId });
}

async function checkedTags(
  tags: readonly string[],
  attempt: <T>(step: () => T) => Promise<T | undefined>,
): Promise<string[]> {
  for (const tag of tags) {
    await attempt(() => {
      const refusal = tagRefusal(tag);
      if (refusal !== undefined) {
        throw validation(refusal);
      }
    });
  }
  return storedTags(tags);
}

async function checkedHandles(
  handles: MainHandleFields,
  attempt: <T>(step: () => T) => Promise<T | undefined>,
): Promise<MainHandleFields> {
  const checked: MainHandleFields = {};
  for (const arg of HANDLE_FIELD_KEYS.map((key) => HANDLE_FIELD_ARGS[key])) {
    if (arg === 'workerHarness' || arg === 'workerSession') {
      continue;
    }
    checked[arg] = await attempt(() => {
      applyHandlePatch({}, { [arg]: handles[arg] });
      return handles[arg];
    });
  }
  return checked;
}
