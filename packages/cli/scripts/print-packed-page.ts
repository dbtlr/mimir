import { existsSync } from 'node:fs';

import { PROJECT_KEY_PATTERN } from '@mimir/contract';
import { buildSqliteStore, MimirError, packedPageOf, systemTimeZone } from '@mimir/core';

const defaultPath = '.dev/fixtures/docs/store.sqlite';

async function main() {
  const [key, path = defaultPath, ...extra] = process.argv.slice(2);
  const project = key?.toUpperCase();
  if (project === undefined || !PROJECT_KEY_PATTERN.test(project) || extra.length > 0) {
    throw new Error('Usage: bun run packed-page <KEY> [path/to/store.sqlite]');
  }
  if (!existsSync(path)) {
    throw new Error(
      `No SQLite store at ${path}. Run bun run fixtures:docs or pass the path to an existing store.`,
    );
  }
  const { store, close } = await buildSqliteStore(path, { existing: true });
  try {
    const { markdown } = await packedPageOf(store, project, { timeZone: systemTimeZone() });
    process.stdout.write(markdown);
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
