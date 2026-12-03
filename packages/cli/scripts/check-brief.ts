import { existsSync, readFileSync } from 'node:fs';

import { PROJECT_KEY_PATTERN } from '@mimir/contract';
import { buildSqliteStore, checkDailyBrief } from '@mimir/core';

const defaultPath = '.dev/fixtures/docs/store.sqlite';

/** A usage problem (missing file, unknown project): exit 2, apart from a brief that fails its checks. */
class UsageError extends Error {
  override name = 'UsageError';
}

/** One failure per output line: a control character in a cited value prints as its JSON escape. */
const escapeControls = (text: string) =>
  text.replaceAll(/\p{Cc}/gu, (char) => JSON.stringify(char).slice(1, -1));

function readBriefFile(file: string): unknown {
  if (!existsSync(file)) {
    throw new UsageError(`No brief file at ${file}.`);
  }
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as unknown;
  } catch (error) {
    throw new UsageError(
      `${file} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      {
        cause: error,
      },
    );
  }
}

async function main(): Promise<number> {
  const [file, key, path = defaultPath, ...extra] = process.argv.slice(2);
  const project = key?.toUpperCase();
  if (
    file === undefined ||
    project === undefined ||
    !PROJECT_KEY_PATTERN.test(project) ||
    extra.length > 0
  ) {
    throw new UsageError('Usage: bun run brief-check <brief.json> <KEY> [path/to/store.sqlite]');
  }
  const value = readBriefFile(file);
  if (!existsSync(path)) {
    throw new UsageError(
      `No SQLite store at ${path}. Run bun run fixtures:docs or pass the path to an existing store.`,
    );
  }
  const { store, close } = await buildSqliteStore(path, { existing: true });
  try {
    const active = (await store.loadProjects()).some(
      (p) => p.key === project && p.archived_at === null,
    );
    if (!active) {
      throw new UsageError(
        `No active project ${project} in ${path}. Use AUR for the docs fixture.`,
      );
    }
    const result = await checkDailyBrief(store, value, project);
    if (result.ok) {
      console.log(`${file} passes every check (${String(result.brief.pieces.length)} pieces).`);
      return 0;
    }
    for (const failure of result.failures) {
      const where = [
        failure.piece === undefined ? null : `piece ${String(failure.piece)}`,
        failure.field ?? null,
      ].filter((part) => part !== null);
      const line = `${failure.code}${where.length > 0 ? ` (${where.join(', ')})` : ''}: ${failure.message}`;
      console.log(escapeControls(line));
    }
    return 1;
  } finally {
    await close();
  }
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = error instanceof UsageError ? 2 : 1;
}
