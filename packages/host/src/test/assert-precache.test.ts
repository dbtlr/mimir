// This build-tool regression intentionally exercises a temporary filesystem.
// oxlint-disable-next-line import/no-nodejs-modules
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
// oxlint-disable-next-line import/no-nodejs-modules
import { tmpdir } from 'node:os';
// oxlint-disable-next-line import/no-nodejs-modules
import { resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { assertPrecache } from '../../scripts/assert-precache';

const temporaryRoots: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true })));
});

describe('precache assertion (MMR-369)', () => {
  it('rejects a unique manifest that omits required app-shell assets', async () => {
    const root = await mkdtemp(resolve(tmpdir(), 'mimir-precache-test-'));
    temporaryRoots.push(root);
    await mkdir(resolve(root, 'assets'));
    await writeFile(resolve(root, 'workbox-test.js'), 'define([]);');
    await writeFile(
      resolve(root, 'sw.js'),
      String.raw`define(["./workbox-test"],()=>{});precacheAndRoute([{url:"_shell.html",revision:"1"}],{});denylist:[/^\/api\//]`,
    );

    await expect(assertPrecache(root)).rejects.toThrow(
      'precache manifest is missing application JavaScript',
    );
  });
});

/** The push handlers' script, as the generated worker imports it. */
const IMPORTED = 'sw-push-abc123.js';

// The loader's own `importScripts(l)` takes a variable, which names no file.
const LOADER = 'self.define=(i)=>{importScripts(l)};';

async function completeShell(): Promise<string> {
  const root = await mkdtemp(resolve(tmpdir(), 'mimir-precache-test-'));
  temporaryRoots.push(root);
  await mkdir(resolve(root, 'assets'));
  await mkdir(resolve(root, 'icons'));
  const urls = [
    '_shell.html',
    'assets/app.js',
    'assets/app.css',
    'assets/font.woff2',
    'manifest.webmanifest',
    'icons/mimir.svg',
    'icons/favicon-16.svg',
    'icons/favicon-32.svg',
    'icons/mimir-maskable.svg',
    'icons/mimir-apple-touch.png',
    'icons/mimir-192.png',
    'icons/mimir-512.png',
    'icons/mimir-maskable-512.png',
    IMPORTED,
  ];
  await Promise.all(urls.map((url) => writeFile(resolve(root, url), 'asset')));
  await writeFile(resolve(root, 'workbox-test.js'), 'define([]);');
  await writeFile(
    resolve(root, 'sw.js'),
    `${LOADER}define(["./workbox-test"],()=>{importScripts("${IMPORTED}");precacheAndRoute([${urls.map((url) => `{url:"${url}",revision:"1"}`).join(',')}],{});${String.raw`createHandlerBoundToURL("/_shell.html");denylist:[/^\/(api|auth|device\/mcp|mcp|trpc|_serverFn|health|\.well-known)([/?]|$)/]`}});`,
  );
  return root;
}

/** Rewrite the complete shell's worker. */
async function editWorker(root: string, edit: (worker: string) => string): Promise<void> {
  const path = resolve(root, 'sw.js');
  await writeFile(path, edit(await readFile(path, 'utf8')));
}

describe('scripts the service worker imports (MMR-710)', () => {
  it('rejects a worker that imports no push handlers script', async () => {
    const root = await completeShell();
    await editWorker(root, (worker) => worker.replace(`importScripts("${IMPORTED}");`, ''));
    await expect(assertPrecache(root)).rejects.toThrow(
      'service worker imports no push handlers script',
    );
  });

  it.each([`importScripts('bad.js')`, `importScripts( "bad.js" )`, `importScripts(\`bad.js\`)`])(
    'reads every literal import, whatever its quotes or spacing: %s',
    async (call) => {
      const root = await completeShell();
      await editWorker(root, (worker) =>
        worker.replace('precacheAndRoute(', `${call};precacheAndRoute(`),
      );
      await expect(assertPrecache(root)).rejects.toThrow(
        'imported script is missing from the output: bad.js',
      );
    },
  );

  it('rejects an imported script absent from the output', async () => {
    const root = await completeShell();
    await editWorker(root, (worker) =>
      worker.replace(`importScripts("${IMPORTED}")`, 'importScripts("sw-push-gone.js")'),
    );
    await expect(assertPrecache(root)).rejects.toThrow(
      'imported script is missing from the output: sw-push-gone.js',
    );
  });

  it('rejects an imported script the precache does not list', async () => {
    const root = await completeShell();
    await editWorker(root, (worker) => worker.replace(`,{url:"${IMPORTED}",revision:"1"}`, ''));
    await expect(assertPrecache(root)).rejects.toThrow(
      `imported script is not precached: ${IMPORTED}`,
    );
  });

  it('rejects an imported file that is not JavaScript', async () => {
    const root = await completeShell();
    await writeFile(resolve(root, 'sw-push.txt'), 'text');
    await editWorker(root, (worker) =>
      worker
        .replace(`importScripts("${IMPORTED}")`, `importScripts("${IMPORTED}","sw-push.txt")`)
        .replace('precacheAndRoute([', 'precacheAndRoute([{url:"sw-push.txt",revision:"1"},'),
    );
    await expect(assertPrecache(root)).rejects.toThrow(
      'imported script is not JavaScript: sw-push.txt',
    );
  });
});

test('rejects a manifest that omits an emitted application chunk', async () => {
  const root = await completeShell();
  await writeFile(resolve(root, 'assets/lazy-page.js'), 'export {};');
  await expect(assertPrecache(root)).rejects.toThrow(
    'precache manifest is missing assets/lazy-page.js',
  );
});

test('accepts the complete final public shell and its emitted files', async () => {
  const root = await completeShell();
  const urls = await assertPrecache(root);
  expect(urls).toContain('_shell.html');
  expect(urls).toContain(IMPORTED);
  expect(urls).toHaveLength(14);
});

test.each([
  ['16px favicon', 'icons/favicon-16.svg'],
  ['32px favicon', 'icons/favicon-32.svg'],
  ['iPhone Home Screen icon', 'icons/mimir-apple-touch.png'],
  ['192 PNG icon', 'icons/mimir-192.png'],
  ['512 PNG icon', 'icons/mimir-512.png'],
  ['maskable 512 PNG icon', 'icons/mimir-maskable-512.png'],
])('rejects a manifest that omits the %s (MMR-917)', async (label, url) => {
  const root = await completeShell();
  await editWorker(root, (worker) => worker.replace(`{url:"${url}",revision:"1"},`, ''));
  await expect(assertPrecache(root)).rejects.toThrow(`precache manifest is missing ${label}`);
});

test('rejects a precached file absent from the final public output', async () => {
  const root = await completeShell();
  await rm(resolve(root, 'assets/app.js'));
  await expect(assertPrecache(root)).rejects.toThrow('precached file is missing: assets/app.js');
});

test('rejects navigation fallback to any HTML other than the prerendered shell', async () => {
  const root = await completeShell();
  const worker = await readFile(resolve(root, 'sw.js'), 'utf8');
  await writeFile(
    resolve(root, 'sw.js'),
    worker.replace(
      'createHandlerBoundToURL("/_shell.html")',
      'createHandlerBoundToURL("/index.html")',
    ),
  );
  await expect(assertPrecache(root)).rejects.toThrow('navigation fallback must use /_shell.html');
});

const SERVER_PREFIXES = [
  'api',
  'auth',
  'device/mcp',
  'mcp',
  'trpc',
  '_serverFn',
  'health',
  '.well-known',
];

test.each(SERVER_PREFIXES)(
  'rejects navigation fallback that leaves the exact /%s server route unprotected',
  async (prefix) => {
    const root = await completeShell();
    const worker = await readFile(resolve(root, 'sw.js'), 'utf8');
    const exclusions = SERVER_PREFIXES.map((name) => {
      const pattern = name.replace(/[./]/, String.raw`\$&`);
      return name === prefix ? `${pattern}\\/` : `${pattern}([/?]|$)`;
    }).join('|');
    await writeFile(
      resolve(root, 'sw.js'),
      worker.replace(
        String.raw`/^\/(api|auth|device\/mcp|mcp|trpc|_serverFn|health|\.well-known)([/?]|$)/`,
        `/^\\/(${exclusions})/`,
      ),
    );
    await expect(assertPrecache(root)).rejects.toThrow(`no longer excludes /${prefix}`);
  },
);

test('rejects directories in place of precached files', async () => {
  const root = await completeShell();
  await rm(resolve(root, 'assets/app.js'));
  await mkdir(resolve(root, 'assets/app.js'));
  await expect(assertPrecache(root)).rejects.toThrow('precached file is missing: assets/app.js');
});

test('rejects navigation fallback that admits an exact server path with query parameters', async () => {
  const root = await completeShell();
  const worker = await readFile(resolve(root, 'sw.js'), 'utf8');
  await writeFile(resolve(root, 'sw.js'), worker.replace('([/?]|$)', String.raw`(\/|$)`));
  await expect(assertPrecache(root)).rejects.toThrow('no longer excludes /api?probe=1');
});
