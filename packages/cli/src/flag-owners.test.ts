import { expect, test } from 'bun:test';

import { application } from './application';
import { FLAG_OWNERS, flagRedirect } from './flag-owners';

type CommandNode = ReturnType<typeof application.inspect>['root'];

const declaredFlags = (node: CommandNode): string[] => [
  ...node.options.map((option) => option.name),
  ...node.children.flatMap(declaredFlags),
];

const OWNED = FLAG_OWNERS.filter((entry) => entry.only === undefined && entry.owner.length > 0);

test('every owner listed in FLAG_OWNERS declares the flag and receives no redirect', () => {
  const commands = application.inspect().root.children;
  for (const entry of OWNED) {
    for (const owner of entry.owner) {
      const command = commands.find((child) => child.name === owner);
      expect(command, `missing owner command ${owner} for --${entry.flag}`).toBeDefined();
      expect(declaredFlags(command!), `${owner} must declare --${entry.flag}`).toContain(
        entry.flag,
      );
      expect(flagRedirect(`--${entry.flag}`, owner)).toBeUndefined();
      for (const short of entry.short ?? []) {
        expect(flagRedirect(`-${short}`, owner)).toBeUndefined();
      }
    }
  }
});

test('misplaced and retired flags return their redirect hint, including short and = spellings', () => {
  expect(flagRedirect('--tz', 'get')).toContain('--tz');
  expect(flagRedirect('--tz=UTC', 'get')).toBe(flagRedirect('--tz', 'get'));
  expect(flagRedirect('-q', 'get')).toBe(flagRedirect('--query', 'get'));
  expect(flagRedirect('--not-before', 'list')).toContain('--at-or-after');
  expect(flagRedirect('--bogus', 'list')).toBeUndefined();
});

test('with no command known, a general entry redirects and a one-command entry does not', () => {
  expect(flagRedirect('--offset', undefined)).toContain('--limit');
  expect(flagRedirect('--limit', undefined)).toBeUndefined();
});

test('get owns --since while other commands redirect to --at-or-after', () => {
  expect(flagRedirect('--since', 'get')).toBeUndefined();
  for (const command of ['list', 'next', 'artifacts', 'seeds', 'tree', undefined]) {
    expect(flagRedirect('--since', command)).toContain('--at-or-after');
  }
});
