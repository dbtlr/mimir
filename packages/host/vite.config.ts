import { fileURLToPath } from 'node:url';

import { defineConfig, domSetup, testReact } from '@dbtlr/tooling';
import { VERSION } from '@mimir/cli/src/version';
import tailwindcss from '@tailwindcss/vite';
import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import react from '@vitejs/plugin-react';
import { nitro } from 'nitro/vite';
import { searchForWorkspaceRoot } from 'vite';
import type { Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

import { buildPushWorker } from './scripts/push-worker.ts';
import { APPLE_TOUCH_ICON, FAVICONS, MANIFEST_ICONS } from './src/lib/app-icons.ts';
import { WELL_900, WELL_950 } from './src/lib/theme-colors.ts';

const HOST_ROOT = fileURLToPath(new URL('.', import.meta.url));

/**
 * The push handlers' script (MMR-710), named for its content. buildApp sets
 * it before Workbox runs, and the plugin's integration hook hands it to the
 * resolved Workbox options, which the plugin builds before any file exists.
 */
let pushWorkerFile: string | undefined;

/**
 * The PWA layer is app-shell only — precache the shell so the installed app
 * always opens; data freshness is TanStack Query's job, never the service
 * worker's.
 */
// VitePWA is a plugin factory, despite its third-party name.
// oxlint-disable-next-line new-cap
const pwaPlugins = VitePWA({
  // The manifest covers installed apps. Cache the icons linked by the document too.
  includeAssets: [APPLE_TOUCH_ICON, ...FAVICONS].map(({ href }) => href.slice(1)),
  injectRegister: null,
  integration: {
    beforeBuildServiceWorker(options) {
      if (pushWorkerFile === undefined) {
        throw new Error('the push worker must build before the service worker');
      }
      // importScripts is not a navigation, so navigateFallback never touches
      // it, and the precache lists the file, so an update installs it.
      options.workbox.importScripts = [pushWorkerFile];
    },
  },
  manifest: {
    background_color: WELL_900.dark,
    description: 'Operator console — work state across every project',
    display: 'standalone',
    icons: MANIFEST_ICONS,
    name: 'Mimir',
    short_name: 'Mimir',
    theme_color: WELL_950.dark,
  },
  outDir: '.output/public',
  registerType: 'prompt',
  workbox: {
    // Keep these explicit: brace expansion is dependency-sensitive and a
    // failed expansion silently reduced the cache to includeAssets only.
    globPatterns: ['**/*.css', '**/*.html', '**/*.js', '**/*.woff2'],
    // Server routes (the /api tombstone included) are never the app shell.
    navigateFallback: '/_shell.html',
    navigateFallbackDenylist: [
      /^\/(api|auth|device\/mcp|mcp|trpc|_serverFn|health|\.well-known)([/?]|$)/,
    ],
  },
});
// Start writes the shell after individual environment bundles close. Defer
// Workbox to buildApp so it hashes the final shell, not an incomplete build.
for (const plugin of pwaPlugins) {
  if (plugin.name === 'vite-plugin-pwa:build') {
    plugin.closeBundle = undefined;
  }
}

const VITEST_DOM_TS_TESTS = [
  'src/test/agent-queries.test.ts',
  'src/test/current-project.test.ts',
  'src/test/decision-drafts.test.ts',
  'src/test/jump.test.ts',
  'src/test/push-browser.test.ts',
  'src/test/pwa-update.test.ts',
  'src/test/question-drafts.test.ts',
  'src/test/recent-records.test.ts',
  'src/test/theme.test.ts',
];

/** Minimal virtual module stub so Vitest never boots VitePWA / Workbox. */
const vitestPwaStub: Plugin = {
  load(id: string) {
    if (id === '\0virtual:pwa-register') {
      return 'export function registerSW() { return async () => {}; }';
    }
    return undefined;
  },
  name: 'vitest-pwa-stub',
  resolveId(id: string) {
    return id === 'virtual:pwa-register' ? '\0virtual:pwa-register' : undefined;
  },
};

const pwaAfterStartShell: Plugin = {
  buildApp: {
    async handler(builder) {
      pushWorkerFile = await buildPushWorker({ root: HOST_ROOT });
      await pwaPlugins[0]?.api?.generateSW();
      // Nitro indexes public files while bundling. Refresh that index after
      // Start's shell and Workbox's worker have been written.
      const server = builder.environments.nitro;
      if (server === undefined) {
        throw new Error('Nitro build environment is missing');
      }
      await builder.build(server);
    },
    order: 'post',
  },
  enforce: 'post',
  name: 'pwa-after-start-shell',
};

export default defineConfig({
  define: {
    // The bundle-side twin of the binary's release version (MMR-57): the host
    // image's build arg carries the tag's version into `build:ui`, and the
    // release workflow stamps the same tag into packages/cli/package.json
    // before the binary compile, so a tagged build reports one version on both
    // sides. A local, dev, or PR build falls back to the CLI's untagged
    // version, so an un-stamped bundle and CLI sit inside each other's window.
    MIMIR_BUILD_VERSION: JSON.stringify(process.env.MIMIR_BUILD_VERSION ?? VERSION),
  },
  plugins: [
    ...(process.env.VITEST === 'true'
      ? []
      : [
          tanstackStart({
            router: { entry: './start-router.tsx', routesDirectory: './start-routes' },
            spa: { enabled: true },
          }),
          nitro({
            plugins: ['./src/server/lifecycle.ts'],
            preset: 'bun',
            // Missing chunks must not inherit the console's HTML fallback or
            // Nitro's immutable asset cache policy. Nitro 3.0 rc already
            // registers the client build's /assets with fallthrough: false, so
            // a miss answers 404; this entry states that claim here instead of
            // leaving it to a Nitro default. The chunks themselves ship from
            // the client build in .output/public, and Nitro refuses a source
            // inside its output directory, so this entry's source is a
            // directory that never exists.
            publicAssets: [
              { baseURL: '/assets', dir: '.nitro-unclaimed-assets', fallthrough: false },
            ],
          }),
        ]),
    react(),
    ...(process.env.VITEST === 'true'
      ? [vitestPwaStub]
      : [tailwindcss(), domSetup(), ...pwaPlugins, pwaAfterStartShell]),
  ],
  server: {
    cors: false,
    // Start and Nitro load absolute server entries from workspace dependencies.
    fs: { allow: [searchForWorkspaceRoot(fileURLToPath(new URL('.', import.meta.url)))] },
  },
  // The driver also requires this parser from CommonJS in Start's server bundle.
  ssr: {
    noExternal: ['pg-connection-string'],
    optimizeDeps: { include: ['pg-connection-string'] },
  },
  // Lint/fmt are centralized in the root vite.config; this member carries only
  // build + test. Tests split across two Vitest projects: `unit` runs pure
  // Node `.test.ts` files in `threads` with `isolate: false` and `node-setup.ts`
  // (shared module registry, no jsdom); `dom` runs `.test.tsx` and the
  // DOM-dependent `.test.ts` files in `vmThreads` using `@dbtlr/tooling`'s
  // `testReact()`, reusing jsdom/external modules per worker while giving each
  // file its own VM context. `vm-globals.ts` fills the web-stream globals that
  // context lacks, and `global-setup.ts` pins the time zone in the main process
  // (CONTRIBUTING.md).
  test: {
    globalSetup: ['./src/test/global-setup.ts'],
    projects: [
      {
        extends: true,
        test: {
          environment: 'node',
          exclude: [
            '**/node_modules/**',
            '**/e2e/**',
            '**/scripts/**',
            '**/src/server/**',
            '**/src/admin/**',
            '**/.output/**',
            ...VITEST_DOM_TS_TESTS,
          ],
          globals: true,
          include: ['src/test/**/*.test.ts'],
          isolate: false,
          name: 'unit',
          pool: 'threads',
          setupFiles: ['./src/test/node-setup.ts'],
        },
      },
      {
        extends: true,
        test: {
          ...testReact({ setupFiles: ['./src/test/vm-globals.ts', './src/test/setup.ts'] }),
          exclude: [
            '**/node_modules/**',
            '**/e2e/**',
            '**/scripts/**',
            '**/src/server/**',
            '**/src/admin/**',
            '**/.output/**',
          ],
          include: ['src/test/**/*.test.tsx', ...VITEST_DOM_TS_TESTS],
          name: 'dom',
          pool: 'vmThreads',
        },
      },
    ],
  },
});
