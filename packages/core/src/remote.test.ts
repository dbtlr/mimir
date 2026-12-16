import { expect, test } from 'bun:test';

import {
  normalizeRemote,
  normalizeRemoteInput,
  normalizeStoredRemote,
  tryNormalizeRemote,
} from './remote';

test.each([
  ['git@github.com:dbtlr/mimir.git', 'github.com/dbtlr/mimir'],
  ['https://github.com/dbtlr/mimir.git', 'github.com/dbtlr/mimir'],
  ['https://github.com/dbtlr/mimir', 'github.com/dbtlr/mimir'],
  ['https://github.com/dbtlr/mimir/', 'github.com/dbtlr/mimir'],
  ['ssh://git@github.com/dbtlr/mimir.git', 'github.com/dbtlr/mimir'],
  ['ssh://git@github.com:2222/dbtlr/mimir.git', 'github.com/dbtlr/mimir'],
  ['https://user:token@GitHub.COM/dbtlr/mimir.git', 'github.com/dbtlr/mimir'],
  ['git://github.com/dbtlr/mimir.git', 'github.com/dbtlr/mimir'],
  ['  git@GitLab.example.org:group/sub/repo.git\n', 'gitlab.example.org/group/sub/repo'],
])('%j normalizes to %s', (raw, expected) => {
  expect(normalizeRemote(raw)).toBe(expected);
});

test('the path keeps its case, since hosting paths can be case-sensitive', () => {
  expect(normalizeRemote('git@github.com:Org/Repo.git')).toBe('github.com/Org/Repo');
});

test('ssh and https forms of one repository compare equal', () => {
  expect(normalizeRemote('git@github.com:dbtlr/mimir.git')).toBe(
    normalizeRemote('HTTPS://GITHUB.COM/dbtlr/mimir'),
  );
});

test.each([
  ['git@github.com:o/r/.git', 'github.com/o/r'],
  ['https://github.com/o/r.GIT', 'github.com/o/r'],
  ['https://github.com/o/r.git/', 'github.com/o/r'],
])('%j normalizes to %s (suffixes strip until stable)', (raw, expected) => {
  expect(normalizeRemote(raw)).toBe(expected);
});

test.each([
  'foo:bar',
  String.raw`C:\Users\me\repo`,
  '/srv/git/r.git',
  '../r',
  'file:///srv/git/r.git',
  'file://localhost/srv/r.git',
  'https://github.com/o/r?x=1',
  'https://github.com/o/r#frag',
])('%j is refused as not a network remote', (raw) => {
  expect(() => normalizeRemote(raw)).toThrow(/git remote/i);
  expect(tryNormalizeRemote(raw)).toBeUndefined();
});

test('tryNormalizeRemote returns the normalized form for a remote', () => {
  expect(tryNormalizeRemote('git@github.com:o/r.git')).toBe('github.com/o/r');
});

test.each(['', '   ', 'not a url', 'https://github.com', 'github.com', 'git@github.com:'])(
  '%j is refused as not a Git remote',
  (raw) => {
    expect(() => normalizeRemote(raw)).toThrow(/git remote/i);
  },
);

// An export carries remotes as they were stored, so reading one back must keep
// what `normalizeRemote` wrote — or a store refuses its own export (MMR-609).
test.each([
  'git@github.com:dbtlr/mimir.git',
  '  git@GitLab.example.org:group/sub/repo.git\n',
  'https://github.com/org/my repo',
  'git@github.com:org/a\tb.git',
])('the stored form of %j reads back unchanged', (raw) => {
  const stored = normalizeRemote(raw);
  expect(normalizeStoredRemote(stored)).toBe(stored);
});

test('a remote read back in written form is normalized as a written one', () => {
  expect(normalizeStoredRemote('  git@github.com:dbtlr/mimir.git ')).toBe('github.com/dbtlr/mimir');
  expect(() => normalizeStoredRemote('not a remote')).toThrow(/git remote/i);
});

test.each(['github.com/org/a\nb', 'github.com/org/a\rb', 'github.com/org/a\u2028b'])(
  'a stored remote %j with a line break is refused, as no write produces one',
  (raw) => {
    expect(() => normalizeStoredRemote(raw)).toThrow(/git remote/i);
  },
);

// The user part ends at the last `@`, as OpenSSH reads it, so the host never holds one.
test.each([
  ['ssh://john.doe@example.com@gerrit.example.com:29418/project', 'gerrit.example.com/project'],
  ['john.doe@example.com@gerrit.example.com:project', 'gerrit.example.com/project'],
  ['https://a@b@c.com/x', 'c.com/x'],
  ['a@b@c.com:x', 'c.com/x'],
  ['ssh://git@host:2222/path', 'host/path'],
  ['git@github.com:org/repo.git', 'github.com/org/repo'],
  ['https://user:pw@github.com/org/repo', 'github.com/org/repo'],
  ['org@dev.azure.com:v3/org/proj/repo', 'dev.azure.com/v3/org/proj/repo'],
])('%j normalizes to %s (the user part ends at the last @)', (raw, expected) => {
  expect(normalizeRemote(raw)).toBe(expected);
});

// A host holding `? # \` is not one `normalizeStoredRemote` reads back, so it
// is refused on the way in (MMR-612).
// A `?`, `#`, or backslash also ends a URL's authority, so none belongs in its userinfo.
test.each([
  'https://a?b.com/x',
  'git@a#b.com:x',
  'https://a?b@c.com/x',
  'https://a#b@c.com/x',
  String.raw`https://a\b@c.com/x`,
])('%j is refused for a host that cannot be stored', (raw) => {
  expect(() => normalizeRemote(raw)).toThrow(/git remote/i);
});

// Git reads the scp form's host as everything before the first `:`, so
// `u:p@host.com:o/r` names host `u`, not `host.com`; it is refused rather than
// given an identity Git would not use (MMR-612).
test.each(['u:p@host.com:o/r', 'user:pw@host:o/r'])(
  '%j is refused for a scp user part holding a colon',
  (raw) => {
    expect(() => normalizeRemote(raw)).toThrow(/git remote/i);
  },
);

// Git reads `[::1]` as one IPv6 host, but the scp form's host stops at the
// first `:` and the stored form holds no `:` in its host, so a bracketed host
// is refused in every form rather than given a garbled identity (MMR-613).
test.each(['git@[::1]:o/r', 'https://[abc]/o/r'])('%j is refused for a bracketed host', (raw) => {
  expect(() => normalizeRemote(raw)).toThrow(/git remote/i);
});

test.each([
  ['https://github.com/x/y / .git /', 'github.com/x/y'],
  ['https://github.com/org/repo\u00a0.git', 'github.com/org/repo'],
])('%j normalizes to %s with no trailing space', (raw, expected) => {
  expect(normalizeRemote(raw)).toBe(expected);
});

test('a path that is only whitespace and suffixes is refused', () => {
  expect(() => normalizeRemote('https://github.com/ /')).toThrow(/git remote/i);
  expect(() => normalizeRemote('https://h.example/.git')).toThrow(/git remote/i);
});

// Whatever `normalizeRemote` accepts, its stored-form reader must keep (MMR-612).
const REMOTE_FORMS: ((host: string, path: string) => string)[] = [
  (host, path) => `https://${host}/${path}`,
  (host, path) => `ssh://git@${host}/${path}`,
  (host, path) => `ssh://git@${host}:2222/${path}`,
  (host, path) => `http://user:pw@${host}/${path}`,
  (host, path) => `http://user:pw@${host}:8080/${path}`,
  (host, path) => `git@${host}:${path}`,
  (host, path) => `${host}:${path}`,
];

test('every accepted remote reads back unchanged from its stored form', () => {
  const hosts = [
    'github.com',
    'GitHub.COM',
    'a@b.com',
    'a?b.com',
    'a#b.com',
    String.raw`a\b.com`,
    '[::1]',
    '[host.com]',
    '',
    '@',
    '.github.com',
    'localhost',
  ];
  const paths = ['org/repo', 'a/b/c', 'org/my repo', 'org/a\tb', 'org/repo '];
  const suffixes = [
    '',
    '/',
    '.git',
    '.GIT',
    ' /',
    ' .git',
    '/.git/',
    '.git /',
    '\t/',
    '\u00a0.git',
    '\u3000/',
  ];
  let checked = 0;
  for (const form of REMOTE_FORMS) {
    for (const host of hosts) {
      for (const path of paths) {
        for (const suffix of suffixes) {
          const stored = tryNormalizeRemote(form(host, path + suffix));
          if (stored !== undefined) {
            checked += 1;
            expect(normalizeStoredRemote(stored)).toBe(stored);
            expect(normalizeRemoteInput(stored)).toBe(stored);
          }
        }
      }
    }
  }
  expect(checked).toBeGreaterThan(100);
});

// A client that reads a remote back and writes it again sends the stored
// `host/path` form, so a write accepts it unchanged (MMR-827).
test('a written remote normalizes the same way twice, from every accepted shape', () => {
  const hosts = ['github.com', 'GitHub.COM', 'localhost', 'a@b.com', 'my_host.example'];
  const paths = ['org/repo', 'a/b/c', 'org/my repo', 'org/a\tb', 'org/repo '];
  const suffixes = ['', '/', '.git', ' .git', '/.git/', '\u00a0.git'];
  const shapes = [...REMOTE_FORMS, (host: string, path: string) => `${host}/${path}`];
  let checked = 0;
  for (const shape of shapes) {
    for (const host of hosts) {
      for (const path of paths) {
        for (const suffix of suffixes) {
          const raw = shape(host, path + suffix);
          const once = (() => {
            try {
              return normalizeRemoteInput(raw);
            } catch {
              return undefined;
            }
          })();
          if (once !== undefined) {
            checked += 1;
            expect(normalizeRemoteInput(once)).toBe(once);
            const strict = tryNormalizeRemote(raw);
            if (strict !== undefined) {
              expect(once).toBe(strict);
            }
          }
        }
      }
    }
  }
  expect(checked).toBeGreaterThan(200);
});

test.each([
  ['github.com/dbtlr/mimir', 'github.com/dbtlr/mimir'],
  ['  GitHub.com/Org/Repo.git/ ', 'github.com/Org/Repo'],
  ['localhost/repo', 'localhost/repo'],
  ['git@github.com:dbtlr/mimir.git', 'github.com/dbtlr/mimir'],
])('a written remote %j normalizes to %s', (raw, expected) => {
  expect(normalizeRemoteInput(raw)).toBe(expected);
});

// Only a written remote takes the scheme-less form; a git origin that is a
// local path stays unrecognized, so binding never records one (MMR-827).
test.each([
  '../r',
  './r',
  '../upstream/repo',
  '/srv/git/r.git',
  'foo:bar',
  'github.com',
  'github.com/',
  '~/src/repo',
  '~user/repo',
  '$HOME/repo',
  'a@b.com/o/r',
  'localhost:22/o/r',
])('%j is refused as a written remote', (raw) => {
  expect(() => normalizeRemoteInput(raw)).toThrow(/git remote/i);
});

test.each(['github.com/o/r', 'localhost/repo', '../upstream/repo'])(
  'the strict reader still refuses the scheme-less %j',
  (raw) => {
    expect(tryNormalizeRemote(raw)).toBeUndefined();
  },
);

// A host that starts with `.`, `~`, or `$` would store a value that reads as a
// local path, and Git refuses a host that starts with `-` (MMR-827).
test.each([
  'https://.github.com/o/r',
  'git@.github.com:o/r',
  'https://~u/o/r',
  'https://$home/o/r',
  'ssh://-x.com/o/r',
])('%j is refused for a host that starts like a local path or an option', (raw) => {
  expect(() => normalizeRemote(raw)).toThrow(/git remote/i);
});

// The host rule keeps every real host: IP addresses, names that start with a
// digit or `_` (an OpenSSH alias), and names that merely start with `file`.
test.each([
  ['git@10.0.0.1:o/r', '10.0.0.1/o/r'],
  ['https://1password.com/o/r', '1password.com/o/r'],
  ['git@_gh:o/r', '_gh/o/r'],
  ['git@+work:team/repo.git', '+work/team/repo'],
  ['fileserver.example.com:o/r', 'fileserver.example.com/o/r'],
  ['filesystem://h.example/o/r', 'h.example/o/r'],
])('%j is kept as the remote %s', (raw, expected) => {
  expect(normalizeRemote(raw)).toBe(expected);
  expect(normalizeRemoteInput(expected)).toBe(expected);
});

// No remote holds a NUL, and a text column in PostgreSQL cannot store one, so
// the shared stored-text rule refuses it rather than failing at the store (MMR-827, MMR-831).
test.each(['https://\u0000github.com/o/r', 'git@github.com:o/\u0000r', '\u0000github.com/o/r'])(
  '%j is refused for holding a NUL',
  (raw) => {
    expect(() => normalizeRemoteInput(raw)).toThrow(/remote contains a NUL/);
    expect(tryNormalizeRemote(raw)).toBeUndefined();
  },
);

test('a file URL is refused in any case', () => {
  expect(() => normalizeRemote('FILE://localhost/srv/r.git')).toThrow(/git remote/i);
});

test('a refused written remote is named as written, not as its https reading', () => {
  let message = '';
  try {
    normalizeRemoteInput('  github.com/?x ');
  } catch (error) {
    message = (error as Error).message;
  }
  expect(message).toContain('"  github.com/?x "');
  expect(message).not.toContain('https://');
});

// Suffix stripping is one backward scan, so a long run of suffixes cannot stall
// a write (MMR-827).
test('a long run of .git suffixes normalizes in linear time', () => {
  const started = performance.now();
  expect(normalizeRemoteInput(`h.example/x${'.git'.repeat(200_000)}`)).toBe('h.example/x');
  expect(normalizeRemote(`https://h.example/x${' /'.repeat(200_000)}`)).toBe('h.example/x');
  expect(performance.now() - started).toBeLessThan(1000);
});
