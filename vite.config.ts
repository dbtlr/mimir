import { defineConfig, toolingPlugin } from '@dbtlr/tooling';
import type { LintOverride } from '@dbtlr/tooling';

type Override = LintOverride;

/**
 * Centralized monorepo lint config (@dbtlr/tooling).
 *
 * The Bun `workspaces` array in package.json marks this tree a monorepo, so
 * vite-plus centralizes lint/fmt here — per-package `lint` blocks are ignored
 * (only Vite/Vitest/build config is honored per package). `toolingConfig`'s
 * `node`/`react` take glob lists to scope each target to its package:
 *   - `packages/cli/**` is the Bun binary (CLI and MCP on Loom) and
 *     `packages/core/**` is the domain core it builds on — `node` is the
 *     closest shipped target (allows `node:` builtins). NOTE: there is no
 *     `bun` target yet, so `bun:*` imports and the `Bun` global are not covered.
 *   - `packages/contract/**` and `packages/wire/**` use the browser baseline.
 *
 * The React SPA (`packages/host`) does NOT use toolingConfig's `react` target.
 * That target enables react/react-perf/jsx-a11y as a bundle and activates their
 * rules via the `perf`/`correctness` categories; because vite-plus orders the
 * target's override last, a consumer cannot turn individual rules back off from
 * `lint.overrides`. So we replicate the target by hand in `uiLintOverride` —
 * same plugins, but we own the rule severities (quarantine the noisy ones,
 * keep correctness like rules-of-hooks). Re-enable one at a time there.
 *
 * Layer-boundary enforcement (the one thing toolingConfig can't express) rides
 * through `lint.overrides`. The flow is `contract ← @mimir/core ← @mimir/cli`,
 * and `@mimir/cli` (the Loom CLI) imports core only in its composition root,
 * `src/app.ts`, and in its tests and developer scripts:
 *   - The console's server functions (`packages/host/src/api/fns/**`) call the
 *     host's Engine only — no core and no host runtime
 *     except in `fns/engine.ts`, which opens it.
 *   - `@mimir/core` (`packages/core`) never imports `@mimir/cli`, tests included.
 *   - The host's server (`packages/host/src/server/**`) never imports `@mimir/cli`.
 *   - `@mimir/render` (`packages/render`) imports no Loom, cli, core, or wire.
 *   - `@mimir/cli` reaches core only through its entries, `@mimir/core` and
 *     `@mimir/core/testing` — never a deep path.
 *
 * Patterns match the relative import specifiers we actually write (`../x/y`);
 * `**` spans the leading `..` segments. Brace/extglob `@(...)`
 * forms are avoided — oxlint silently ignores them in `overrides[].files`.
 */
/** The only paths into core a CLI or host file may import: its two entries. */
const coreEntryOnly = {
  group: ['@mimir/core/*', '!@mimir/core/testing', '**/core/src', '**/core/src/**'],
  message: 'Layer boundary: reach core only through @mimir/core or @mimir/core/testing.',
};

/** Core never reaches up into the CLI, by package name or by relative path. */
const noCliImports = {
  group: ['@mimir/cli', '@mimir/cli/**', '**/cli/src', '**/cli/src/**'],
  message: 'Layer boundary: @mimir/core may not import from @mimir/cli (contract <- core <- cli).',
};

const noWireImports = {
  group: ['@mimir/wire', '@mimir/wire/**', '**/wire/src', '**/wire/src/**'],
  message: 'Layer boundary: contract and core may not import the wire transport.',
};

/** The host's server renders text through @mimir/render, never through the CLI package. */
const hostServerNoCli = {
  group: ['@mimir/cli', '@mimir/cli/**', '**/cli/src', '**/cli/src/**'],
  message:
    'Layer boundary: the host server may not import @mimir/cli; shared text lives in @mimir/render.',
};

/** The shared renderers import contract and helpers only: no Loom, client, store, or transport. */
const renderImports = {
  group: [
    '@loomcli/*',
    '@loomcli/**',
    '@mimir/cli',
    '@mimir/cli/**',
    '**/cli/src',
    '**/cli/src/**',
    '@mimir/core',
    '@mimir/core/**',
    '**/core/src',
    '**/core/src/**',
    '@mimir/wire',
    '@mimir/wire/**',
    '**/wire/src',
    '**/wire/src/**',
  ],
  message:
    'Layer boundary: packages/render depends on @mimir/contract and @mimir/helpers only: no Loom, cli, core, or wire.',
};

/** The Loom CLI's commands reach work state through the Engine alone: no core import. */
const cliNoCore = {
  group: ['@mimir/core', '@mimir/core/*', '**/core/src', '**/core/src/**'],
  message:
    'Layer boundary: only packages/cli/src/app.ts imports @mimir/core; commands reach work state through the Engine.',
};

/** The Loom CLI's commands reach a host through the Engine too: the composition root picks the wire. */
const cliNoWire = {
  group: ['@mimir/wire', '@mimir/wire/**', '**/wire/src', '**/wire/src/**'],
  message:
    'Layer boundary: only packages/cli/src/app.ts imports @mimir/wire; commands reach work state through the Engine.',
};

/**
 * The CLI's test-support modules build stores, so the shipped modules may not
 * import them: they would reach core around the Engine.
 */
const cliNoTesting = {
  group: ['**/testing', '**/testing/**'],
  message: 'Layer boundary: only tests import packages/cli/src/testing; it reaches core.',
};

/**
 * The console's headless library stays behind its primitives: only
 * `packages/host/src/components/ui` imports `@ui-sdk/*`, so a beta upgrade
 * breaks one directory and features build from patterns, not raw parts.
 */
const noUiSdk = {
  // `**/@ui-sdk/**` also catches a relative path into node_modules.
  group: ['@ui-sdk/*', '@ui-sdk/**', '**/@ui-sdk/**'],
  message:
    'Layer boundary: only packages/host/src/components/ui imports @ui-sdk/*; build from its primitives or a pattern (packages/host/AGENTS.md).',
};

const noCoreImports = {
  group: ['@mimir/core', '@mimir/core/**', '**/core', '**/core/**'],
  message: 'Layer boundary: contract and wire depend on the Engine contract, not core.',
};

/**
 * What a server-function module may not import: core, and (unless it is the
 * one Engine opener) the host runtime and store owner.
 */
const serverFnBoundary = (closeRuntime: boolean) => ({
  group: [
    '@mimir/core',
    '@mimir/core/**',
    '**/core/src/**',
    ...(closeRuntime ? ['**/server/runtime', '**/server/host'] : []),
  ],
  message:
    'Layer boundary: server functions call Engine methods through fns/engine.ts, never core or the host runtime (docs/contributing/architecture.md).',
});

/**
 * PGlite boots real Postgres in the test process, which costs seconds per file,
 * so a test opens it only when its rule depends on SQL (docs/contributing/
 * testing.md, Rule 3). A test file's import rule refuses each static import
 * route to it: the helpers that boot or open a PGlite store (by name, from any
 * `testing` module, including core's barrel), the conformance table's Postgres
 * arm, the PGlite dialect module, and the package itself. `./pglite` is the
 * dialect module as imported from inside `store-postgres`. A dynamic
 * `import()` or `require()` of a helper module is not checked, and contract
 * tests keep their own rule, which already refuses every core import.
 */
const pgliteMessage =
  'Test cost: a test opens PGlite only when its rule depends on SQL. Use sqliteOnly or a SQLite test store, or add the file to pgliteAllowlist in vite.config.ts (docs/contributing/testing.md, Rule 3).';

const pgliteNames = [
  'backends',
  'bootEmptyPglite',
  'bootPglite',
  'createEmptyPglite',
  'createEmptyPostgresDb',
  'createMigratedPglite',
  'createPgliteDialect',
  'createPgliteTestStore',
  'postgresInstance',
];

const noPglitePatterns = [
  {
    group: [
      '**/store-postgres/testing',
      '**/testing',
      '**/testing/conformance',
      '**/testing/index',
    ],
    importNames: pgliteNames,
    message: pgliteMessage,
  },
  {
    group: [
      '**/store-postgres/pglite',
      './pglite',
      '@electric-sql/pglite',
      '@electric-sql/pglite/**',
    ],
    message: pgliteMessage,
  },
];

/**
 * `@mimir/core/testing` is restricted by path, not by pattern: `coreEntryOnly`
 * re-includes it with a negated pattern, and a negation in one pattern
 * un-restricts the specifier for every pattern of the same rule.
 */
const noPglitePath = {
  importNames: pgliteNames,
  message: pgliteMessage,
  name: '@mimir/core/testing',
};

/**
 * The test files whose rules depend on SQL dialect, so they run on PGlite as
 * well as SQLite (docs/contributing/testing.md, Rule 3). Add a file here only
 * for a case that a constraint, codec, collation, isolation level, or SQLSTATE
 * mapping decides.
 */
const pgliteAllowlist = [
  // The Store-seam conformance suite over both backends.
  'packages/core/src/store-conformance.test.ts',
  // Search matching, ranking, and limits, which each database decides.
  'packages/core/src/search/search.conformance.test.ts',
  // Delivery instants, imported windows, change counts, and snapshot isolation.
  'packages/core/src/store-sql/delivery-sql.conformance.test.ts',
  // Export paging and import resume on each backend's comparison rules.
  'packages/core/src/store-sql/transfer.test.ts',
  // The SQL doctor's checks, staged per dialect with foreign keys suspended.
  'packages/core/src/doctor/sql/backend.test.ts',
  // The one-open-entry rule of the inbox, a partial unique index on each backend.
  'packages/core/src/store-sql/inbox-entry.conformance.test.ts',
  // An access grant's project list and unique name, a codec and a key on each backend.
  'packages/core/src/access-grants.conformance.test.ts',
  // An exhausted id counter, which Postgres refuses with SQLSTATE 22003 where SQLite stores it.
  'packages/core/src/store-sql/id-counter-exhausted.conformance.test.ts',
  // An outline filed whole or not at all, by each backend's transaction and rollback.
  'packages/core/src/outline.conformance.test.ts',
  // The rewrite of stored push mutes, a text replacement in each dialect.
  'packages/core/src/store-sql/push-muted-kinds.conformance.test.ts',
  // The one held draft of a guidance rule, a partial unique index, and the guidance lists' order.
  'packages/core/src/store-sql/guidance-sql.conformance.test.ts',
  // Agreement membership order, authorization codec and foreign keys on each backend.
  'packages/core/src/store-sql/agreements.conformance.test.ts',
  // Task and delivery progress: its keys, references and columns on each backend.
  'packages/core/src/store-sql/progress.conformance.test.ts',
  // Guidance through export and import: foreign keys, append-only ids, and row order on each backend.
  'packages/core/src/guidance-transfer.conformance.test.ts',
  // Workflow settings: each backend's JSON column, and the key that lets one of two saves win.
  'packages/core/src/workflow-sql.conformance.test.ts',
  // The Postgres migrator.
  'packages/core/src/store-postgres/migrator.test.ts',
  // Which scratchpads are live, a WHERE clause in the shared SQL, proved on both backends.
  'packages/core/src/scratchpad-discard.conformance.test.ts',
  // The caller column of each history table, added by each backend's DDL.
  'packages/wire/src/caller-history.test.ts',
];

/** Restrict `files` to the given import `patterns`. */
const restrict = (files: string[], patterns: object[]): Override => ({
  files,
  rules: { 'no-restricted-imports': ['error', { patterns }] },
});

/** Restrict test `files` to the given import `patterns`, and keep them off PGlite. */
const restrictTests = (files: string[], patterns: object[]): Override => ({
  files,
  rules: {
    'no-restricted-imports': [
      'error',
      { paths: [noPglitePath], patterns: [...patterns, ...noPglitePatterns] },
    ],
  },
});

/**
 * Conformance backlog — @dbtlr/tooling's rules are best practices we adopt.
 * Everything auto-fixable has already been conformed (`vp lint --fix`); these
 * are the non-auto-fixable residual, disabled to keep `vp check` green while we
 * WALK THEM DOWN ONE AT A TIME: remove a line, fix the code (inline-disable only
 * the true exceptions), commit, repeat. Counts are at the time of capture.
 */
const quarantinedRules: Record<string, 'off'> = {
  'no-await-in-loop': 'off', // 57 — many are intentional sequential I/O
  'unicorn/max-nested-calls': 'off', // nested renderer/composition expressions remain readable
  // contradicts vitest/prefer-called-once (which we keep) — opposite preferences,
  // both on by default; can't satisfy both, so this twin stays off.
  'vitest/prefer-called-times': 'off',
};

/**
 * Deliberate style opt-outs, not backlog. oxlint 1.85 moved `one-var` into the
 * `style` category; its default demands one combined declaration per scope,
 * which no code here follows (6,237 hits). It belongs beside @dbtlr/tooling's
 * relaxed defaults (TLG-s1); drop it here once the shared config turns it off.
 */
const styleOptOuts: Record<string, 'off'> = {
  'one-var': 'off',
};

/**
 * The same kind of opt-out for tests. oxlint 1.97 added vitest's
 * `padding-around-*` rules to `style`; they demand a blank line around every
 * expect group and hook, which no test here follows (18,983 hits). The shared
 * config enables the vitest plugin in its own test-file override, and oxlint
 * applies an override's vitest rules only when that override declares the
 * plugin, so this one names it too.
 */
const testStyleOptOuts: Override = {
  files: ['**/*.test.ts', '**/*.test.tsx', '**/*.spec.ts', '**/*.spec.tsx'],
  plugins: ['vitest'],
  rules: {
    'vitest/padding-around-after-all-blocks': 'off',
    'vitest/padding-around-after-each-blocks': 'off',
    'vitest/padding-around-all': 'off',
    'vitest/padding-around-before-all-blocks': 'off',
    'vitest/padding-around-before-each-blocks': 'off',
    'vitest/padding-around-describe-blocks': 'off',
    'vitest/padding-around-expect-groups': 'off',
    'vitest/padding-around-test-blocks': 'off',
  },
};

/**
 * Hand-rolled replacement for toolingConfig's `react` target (see header). Same
 * plugin bundle, but we own the severities: replicate the target's own opt-outs,
 * keep react correctness (rules-of-hooks etc.) live, and quarantine the noisy
 * react-perf / jsx-a11y / react-style rules. Re-enable one at a time here.
 */
const uiLintOverride: Override = {
  files: ['packages/host/**'],
  plugins: ['react', 'react-perf', 'jsx-a11y'],
  // react plugins are enabled here (the ui override), so these must be disabled at
  // the same scope to win. No-count entries are the react-target defaults we keep;
  // counted entries are conformance backlog (walk down one at a time).
  rules: {
    // UI SDK's Switch, Checkbox, and Radio render the control inside their
    // own element, so a wrapping <label> pairs with them.
    'jsx-a11y/label-has-associated-control': [
      'error',
      { controlComponents: ['Checkbox', 'Radio', 'Switch'], depth: 3 },
    ],
    'jsx-a11y/no-autofocus': 'off', // 1
    'jsx-a11y/prefer-tag-over-role': 'off', // 3
    'react-perf/jsx-no-jsx-as-prop': 'off', // 1
    'react-perf/jsx-no-new-array-as-prop': 'off', // 13
    'react-perf/jsx-no-new-function-as-prop': 'off', // 95
    'react-perf/jsx-no-new-object-as-prop': 'off', // 21
    'react/function-component-definition': 'off',
    'react/hook-use-state': 'off', // 1
    'react/jsx-max-depth': 'off',
    'react/jsx-props-no-spreading': 'off',
    'react/react-in-jsx-scope': 'off', // React 19 jsx-runtime — no import needed
    'unicorn/filename-case': 'off',
  },
};

const layerOverrides: Override[] = [
  restrict(['packages/contract/**', 'packages/wire/**'], [noCliImports, noCoreImports]),
  restrict(
    ['packages/wire/src/client.ts'],
    [
      noCliImports,
      noCoreImports,
      {
        allowTypeImports: true,
        group: ['./server', '@mimir/wire/server', '@trpc/server', '@trpc/server/**'],
        message: 'Layer boundary: the remote client imports server types only.',
      },
    ],
  ),
  // An override's pattern list replaces an earlier one for the same file, so
  // each host restriction below repeats the ones it keeps.
  restrict(['packages/host/**'], [coreEntryOnly, noUiSdk]),
  restrict(['packages/host/src/components/ui/**'], [coreEntryOnly]),
  restrict(['packages/host/src/server/**'], [coreEntryOnly, noUiSdk, hostServerNoCli]),
  // The console's server functions reach the domain only through the host's
  // Engine: never core or the host
  // runtime that holds them. Only fns/engine.ts opens the runtime, and it
  // hands the rest the `Engine` interface.
  restrict(['packages/host/src/api/fns/**'], [serverFnBoundary(true), noUiSdk]),
  restrict(['packages/host/src/api/fns/engine.ts'], [serverFnBoundary(false), noUiSdk]),
  restrict(['packages/cli/**'], [cliNoCore, cliNoWire, cliNoTesting]),
  restrict(['packages/cli/src/app.ts'], [cliNoTesting, coreEntryOnly]),
  // Tests legitimately wire layers together (the store fixture from
  // `testing/store`, cross-layer assertions); the boundary constrains shipped
  // code, not tests. Every test still opens PGlite only from the allowlist.
  restrictTests(['**/*.test.ts'], []),
  // The console's tests still reach UI SDK only through its primitives.
  restrictTests(['packages/host/**/*.test.ts'], [noUiSdk]),
  restrictTests(['packages/host/src/server/**/*.test.ts'], [noUiSdk, hostServerNoCli]),
  restrictTests(['packages/host/**/*.test.tsx'], [coreEntryOnly, noUiSdk]),
  restrictTests(['packages/host/src/components/ui/**/*.test.ts'], []),
  restrictTests(['packages/host/src/components/ui/**/*.test.tsx'], [coreEntryOnly]),
  // The core/cli direction holds for tests too: core tests may not import the
  // CLI, and CLI tests still reach core only through its entries.
  restrict(['packages/core/**'], [noCliImports, noWireImports]),
  restrictTests(['packages/core/**/*.test.ts'], [noCliImports, noWireImports]),
  restrict(['packages/contract/**'], [noCliImports, noCoreImports, noWireImports]),
  restrictTests(['packages/wire/**/*.test.ts'], [coreEntryOnly, noCliImports]),
  restrict(['packages/render/**'], [renderImports]),
  restrictTests(['packages/render/**/*.test.ts'], [renderImports]),
  // The CLI's tests, test-support modules, and developer scripts build stores
  // (the parity cases, the sandbox board, the docs fixture); they still reach
  // core only through its entries. Shipped CLI modules may not import them
  // (cliNoTesting above).
  restrict(['packages/cli/src/testing/**', 'packages/cli/scripts/**'], [coreEntryOnly]),
  restrictTests(['packages/cli/**/*.test.ts'], [coreEntryOnly]),
  // The SQL-dialect suites keep core's test boundary without the PGlite rule.
  restrict(pgliteAllowlist, [noCliImports, noWireImports]),
  // Tests legitimately force bad/loose types — to drive error paths, assert over
  // untyped HTTP responses, narrow DOM queries — so unsafe assertions are allowed
  // in test files (they own both ends; the safety bar is for shipped code).
  {
    files: ['**/*.test.ts', '**/*.test.tsx', '**/*.spec.ts', '**/*.spec.tsx'],
    rules: { 'typescript/no-unsafe-type-assertion': 'off' },
  },
  // The UI's vite config is a Node/Bun build script, not shipped browser code —
  // it reads packages/cli/package.json to stamp the bundle's build version
  // (MMR-260) alongside the binary's own release-facts version.
  { files: ['packages/host/vite.config.ts'], rules: { 'import/no-nodejs-modules': 'off' } },
  // Playwright/build fixtures execute under Bun and own isolated temporary
  // directories; they are not part of the browser bundle.
  {
    files: [
      'packages/host/e2e/**',
      'packages/host/playwright.config.ts',
      'packages/host/scripts/**',
    ],
    rules: {
      'import/no-nodejs-modules': 'off',
      'promise/avoid-new': 'off',
      'vitest/consistent-test-filename': 'off',
    },
  },
  uiLintOverride,
  testStyleOptOuts,
];

export default defineConfig({
  lint: {
    jsPlugins: ['@loomcli/eslint-plugin'],
    overrides: [
      {
        files: ['packages/cli/**', 'packages/host/src/admin/**', 'packages/sandbox/**'],
        rules: {
          '@loomcli/discarded-declaration': 'error',
          '@loomcli/name-shape': 'error',
          '@loomcli/undescribed': 'error',
        },
      },
      {
        // The sandbox is the repo's own process supervisor (it spawns and signals the
        // programs it tests), test support builds the real folders a mock gets handed,
        // and a script under scripts/ is a developer tool, not a Loom application.
        excludeFiles: [
          'packages/cli/scripts/**',
          'packages/cli/src/testing/**',
          'packages/host/src/admin/testing.ts',
        ],
        files: ['packages/cli/**', 'packages/host/src/admin/**'],
        rules: { '@loomcli/host-bypass': 'error' },
      },
    ],
  },
  plugins: [
    toolingPlugin({
      fmt: {
        // Machine-written route trees and build output, and the UI SDK skill,
        // a byte-for-byte copy of the package's.
        ignores: ['**/routeTree.gen.ts', '**/.output/**', '.agents/skills/ui-sdk/**'],
      },
      lint: {
        ignores: ['dist/**', '**/routeTree.gen.ts', '**/.output/**'],
        overrides: layerOverrides,
        rules: { ...quarantinedRules, ...styleOptOuts },
        // MIMIR_LINT_TYPE_AWARE=0 lints without type information (and so
        // without type checking). The CLI layering test sets it: its import
        // rule needs no types, and building the type program on a cold CI
        // runner can take seconds (MMR-572).
        typeAware: process.env.MIMIR_LINT_TYPE_AWARE !== '0',
      },
      node: {
        files: [
          'packages/cli/**',
          'packages/core/**',
          'packages/sandbox/**',
          'packages/host/src/server/**',
          'packages/host/src/admin/**',
        ],
        // Synchronous filesystem access is deliberate in this local-first CLI.
        rules: { 'node/no-sync': 'off' },
      },
    }),
  ],
});
