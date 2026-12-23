import { describe, expect, it } from 'vitest';

import { projectSwitchTarget } from '../lib/project-switcher';

/*
 * Where picking a project lands (MMR-497). The path table is proved here, at
 * the function; the browser suites prove that the switcher follows it.
 */
describe('projectSwitchTarget', () => {
  it.each([
    ['/p/A', '/p/$key'],
    ['/p/A/tasks', '/p/$key/tasks'],
    ['/p/A/seeds', '/p/$key/seeds'],
    ['/p/A/guidance', '/p/$key/guidance'],
    ['/p/A/artifacts', '/p/$key/artifacts'],
  ])('%s keeps its section: %s', (pathname, to) => {
    expect(projectSwitchTarget(pathname, 'B')).toStrictEqual({ params: { key: 'B' }, to });
  });

  it.each(['/p/A/417', '/p/A/s4', '/p/A/a9', '/', '/settings'])(
    '%s has no counterpart, and lands on the new project’s work page',
    (pathname) => {
      expect(projectSwitchTarget(pathname, 'B')).toStrictEqual({
        params: { key: 'B' },
        to: '/p/$key',
      });
    },
  );
});
