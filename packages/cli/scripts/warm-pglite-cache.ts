// Dev script, not a test body.
// oxlint-disable vitest/require-hook
/**
 * Build the PGlite snapshots the Postgres test fixtures boot from, into their
 * on-disk cache under `$TMPDIR/mimir-pglite-cache`, before a parallel test run.
 * On a cold cache every file that opens a Postgres store otherwise builds them
 * in its own `beforeAll`, all at once, and a loaded runner can push one of
 * those hooks past Bun's 5 s limit. With the cache warm, each hook only reads
 * the snapshots from disk.
 *
 * Run: `bun run fixtures:pglite`. CI's Bun lane runs it before `bun run test`.
 */
import { bootPglite } from '@mimir/core/testing';

const started = performance.now();
await bootPglite();
console.log(`PGlite snapshot cache warm in ${String(Math.round(performance.now() - started))} ms`);
