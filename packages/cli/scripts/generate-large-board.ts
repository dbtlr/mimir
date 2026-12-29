// Dev script, not a test body.
// oxlint-disable vitest/require-hook
/**
 * Large-board generator: write a transfer document many times the size of a
 * real board, for checking that the store's export and import stay inside a
 * memory limit (MMR-927). The procedure that uses it is in
 * `docs/guides/development-sandboxes.md` ("Check transfer memory on a large board").
 *
 * One template project is built through the SAME core mutations the product
 * uses, on a throwaway in-memory store, so every record is one the store
 * writes. Its export is then cloned under fresh project keys, one project at a
 * time, and streamed to the target file through the export's own writer, so
 * the generator never holds more than the template.
 *
 * Run: `bun run fixtures:large [target-file] [--projects N] [--artifact-kb N]`
 * (defaults `.dev/fixtures/large/board.json`, 40 projects, 200 KiB artifact
 * bodies). The defaults write about 360 MiB. The target must not exist.
 */
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';

import {
  annotate,
  attachArtifact,
  completeTask,
  createInitiative,
  createPhase,
  createProject,
  createTask,
  fileSeed,
  startTask,
  writeCanonicalDocument,
} from '@mimir/core';
import type { Store, StoreExport, StoreExportStream } from '@mimir/core';
import { createTestStore } from '@mimir/core/testing';
import { parseJson } from '@mimir/helpers';

import { documentExists, writeDocumentFile } from '../src/machine-files';

const TEMPLATE_KEY = 'TPL';
const TASKS_PER_PROJECT = 150;
const ARTIFACTS_PER_PROJECT = 40;
const SEEDS_PER_PROJECT = 10;

/** Prose of about `bytes` characters: words, not one repeated byte, so it reads like a body. */
function prose(bytes: number, salt: number): string {
  const words = ['export', 'stream', 'board', 'record', 'snapshot', 'chunk', 'memory', 'host'];
  const parts: string[] = [];
  let length = 0;
  for (let index = 0; length < bytes; index += 1) {
    const word = words[(index * 7 + salt) % words.length] ?? 'word';
    parts.push(index % 12 === 11 ? `${word}.\n` : word);
    length += word.length + 1;
  }
  return parts.join(' ');
}

/** One project of every record kind the export carries in bulk, built through the core verbs. */
async function buildTemplate(store: Store, artifactBytes: number): Promise<void> {
  await createProject(store, { description: prose(400, 1), key: TEMPLATE_KEY, name: 'Template' });
  const initiative = await createInitiative(store, {
    description: prose(1500, 2),
    projectId: TEMPLATE_KEY,
    title: 'Initiative',
  });
  const phase = await createPhase(store, {
    description: prose(1500, 3),
    parentId: initiative.id,
    title: 'Phase',
  });
  for (let index = 0; index < TASKS_PER_PROJECT; index += 1) {
    const task = await createTask(store, {
      description: prose(2000, index),
      parentId: phase.id,
      title: `Task ${String(index)}`,
    });
    await annotate(store, task.id, prose(1500, index + 1));
    await annotate(store, task.id, prose(1500, index + 2));
    if (index % 3 === 0) {
      await startTask(store, task.id);
      await completeTask(store, task.id);
    }
  }
  for (let index = 0; index < ARTIFACTS_PER_PROJECT; index += 1) {
    await attachArtifact(store, {
      content: prose(artifactBytes, index),
      linkNodeIds: [phase.id],
      projectId: TEMPLATE_KEY,
      summary: null,
      tags: ['report'],
      title: `Artifact ${String(index)}`,
    });
  }
  for (let index = 0; index < SEEDS_PER_PROJECT; index += 1) {
    await fileSeed(store, {
      description: prose(1500, index),
      kind: 'idea',
      project: TEMPLATE_KEY,
      title: `Seed ${String(index)}`,
    });
  }
}

/** The project key of clone `index`: AAA, AAB, ... in base 26. */
function cloneKey(index: number): string {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const at = (place: number): string => letters[Math.floor(index / 26 ** place) % 26] ?? 'A';
  return `${at(2)}${at(1)}${at(0)}`;
}

/** Every record of `rows`, once per clone, with the template key replaced by the clone's. */
async function* cloned<Row>(rows: readonly Row[], keys: readonly string[]): AsyncGenerator<Row> {
  const template = rows.map((row) => JSON.stringify(row));
  for (const key of keys) {
    for (const text of template) {
      yield parseJson<Row>(text.replaceAll(TEMPLATE_KEY, key));
    }
  }
}

function clonedStream(template: StoreExport, keys: readonly string[]): StoreExportStream {
  return {
    agreements: cloned(template.agreements, keys),
    annotations: cloned(template.annotations, keys),
    artifacts: cloned(template.artifacts, keys),
    bodySections: cloned(template.bodySections, keys),
    briefs: cloned(template.briefs, keys),
    checklist_items: cloned(template.checklist_items, keys),
    decisions: cloned(template.decisions, keys),
    deliveries: cloned(template.deliveries, keys),
    delivery_findings: cloned(template.delivery_findings, keys),
    delivery_follow_ups: cloned(template.delivery_follow_ups, keys),
    edges: cloned(template.edges, keys),
    exported_at: template.exported_at,
    guidance_changes: cloned(template.guidance_changes, keys),
    guidance_history: cloned(template.guidance_history, keys),
    guidance_relations: cloned(template.guidance_relations, keys),
    guidance_rules: cloned(template.guidance_rules, keys),
    nodes: cloned(template.nodes, keys),
    projects: cloned(template.projects, keys),
    schema_version: template.schema_version,
    scratchpads: cloned(template.scratchpads, keys),
    seeds: cloned(template.seeds, keys),
    tags: cloned(template.tags, keys),
    task_checks: cloned(template.task_checks, keys),
    transitions: cloned(template.transitions, keys),
    workflow_progress: cloned(template.workflow_progress, keys),
    workflow_revisions: cloned(template.workflow_revisions, keys),
  };
}

/** Refuse a target that already exists: the generator never overwrites a file. */
function refuseTaken(target: string): number {
  process.stderr.write(`fixtures:large: ${target} already exists\n`);
  return 1;
}

async function main(): Promise<number> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      'artifact-kb': { default: '200', type: 'string' },
      projects: { default: '40', type: 'string' },
    },
  });
  const target = positionals[0] ?? join('.dev', 'fixtures', 'large', 'board.json');
  const projects = Number.parseInt(values.projects, 10);
  const artifactBytes = Number.parseInt(values['artifact-kb'], 10) * 1024;
  if (!(projects > 0 && projects <= 26 ** 3 - 1 && artifactBytes > 0)) {
    process.stderr.write('fixtures:large: --projects and --artifact-kb take positive numbers\n');
    return 2;
  }
  // Refuses a taken path before the long build rather than after it.
  if (documentExists(target)) {
    return refuseTaken(target);
  }
  // Skip the clone key that would collide with the template's own.
  const keys = Array.from({ length: projects + 1 }, (_, index) => cloneKey(index))
    .filter((key) => key !== TEMPLATE_KEY)
    .slice(0, projects);

  const fixture = await createTestStore();
  let template: StoreExport;
  try {
    await buildTemplate(fixture.store, artifactBytes);
    template = await fixture.store.export();
  } finally {
    await fixture.close();
  }

  mkdirSync(dirname(target), { recursive: true });
  let bytes = 0;
  const summary = await writeDocumentFile(target, (write) =>
    writeCanonicalDocument(clonedStream(template, keys), (chunk) => {
      bytes += Buffer.byteLength(chunk);
      return write(chunk);
    }),
  );
  if (summary === 'exists') {
    return refuseTaken(target);
  }
  const { counts } = summary;
  process.stdout.write(
    `fixtures:large: wrote ${target}: ${String(Math.round(bytes / 2 ** 20))} MiB, ` +
      `${String(counts.projects)} projects, ${String(counts.nodes)} nodes, ` +
      `${String(counts.artifacts)} artifacts, ${String(counts.seeds)} seeds\n`,
  );
  return 0;
}

process.exitCode = await main();
