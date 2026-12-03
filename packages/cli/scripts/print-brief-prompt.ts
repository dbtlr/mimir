import { existsSync } from 'node:fs';

import { PROJECT_KEY_PATTERN } from '@mimir/contract';
import {
  buildSqliteStore,
  MimirError,
  packedPageOf,
  renderBriefPrompt,
  systemTimeZone,
} from '@mimir/core';

const defaultPath = '.dev/fixtures/docs/store.sqlite';

/** The project's first description line, or its name when it has no description. */
function oneLineOn(project: { name: string; description: string | null }): string {
  const first = project.description?.split('\n').find((line) => line.trim() !== '');
  return first?.trim() ?? project.name;
}

async function main() {
  const [key, path = defaultPath, ...extra] = process.argv.slice(2);
  const project = key?.toUpperCase();
  if (project === undefined || !PROJECT_KEY_PATTERN.test(project) || extra.length > 0) {
    throw new Error('Usage: bun run brief-prompt <KEY> [path/to/store.sqlite]');
  }
  if (!existsSync(path)) {
    throw new Error(
      `No SQLite store at ${path}. Run bun run fixtures:docs or pass the path to an existing store.`,
    );
  }
  const { store, close } = await buildSqliteStore(path, { existing: true });
  try {
    const found = (await store.loadProjects()).find((p) => p.key === project);
    const timeZone = systemTimeZone();
    // One instant for the page and the prompt's date, so the two cannot name different days.
    const asOf = new Date();
    const { markdown } = await packedPageOf(store, project, { asOf, timeZone });
    const date = asOf.toLocaleDateString('en-CA', { timeZone });
    const prompt = renderBriefPrompt({
      date,
      oneLine: found === undefined ? project : oneLineOn(found),
      packedPage: markdown,
      project,
    });
    process.stdout.write(`${prompt}\n`);
  } catch (error) {
    if (error instanceof MimirError && error.code === 'not_found') {
      throw new Error(
        `No active project ${project} in ${path}. Use AUR for the docs fixture or pass a project key from this store.`,
        { cause: error },
      );
    }
    throw error;
  } finally {
    await close();
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
