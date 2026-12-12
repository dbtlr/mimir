import type { EngineTree } from '@mimir/contract';
import { describe, expect, it } from 'vitest';

import { projectLocationOf, projectOutlineOf } from '../lib/project-navigation';
import { engineTree } from './engine-fixtures';

/*
 * Where a page sits in desktop project navigation (ADR 0050, MMR-970
 * refinement), for the pages whose holder the path cannot say: an artifact
 * and a delivery, which publish the record they sit under.
 */

const node = (id: string, type: EngineTree['type'], children: EngineTree[] = []): EngineTree =>
  engineTree({ id, status: 'in_progress', type }, children);

/** MMR: an initiative with a phase holding a task, and a task under the project. */
const TREE = node('MMR', 'project', [
  node('MMR-1', 'initiative', [node('MMR-2', 'phase', [node('MMR-3', 'task')])]),
  node('MMR-7', 'task'),
]);

describe('projectLocationOf', () => {
  it('selects Artifacts on an artifact and rings the phase holding its task', () => {
    expect(
      projectLocationOf({ holder: 'MMR-3', pathname: '/p/MMR/a12', tree: TREE }),
    ).toStrictEqual({
      branch: 'MMR-1',
      outline: { id: 'MMR-2', mark: 'holds' },
      view: { page: false, value: 'artifacts' },
    });
  });

  it('selects Artifacts alone on an artifact the project holds', () => {
    expect(
      projectLocationOf({ holder: 'MMR-7', pathname: '/p/MMR/a12', tree: TREE }),
    ).toStrictEqual({ view: { page: false, value: 'artifacts' } });
    expect(projectLocationOf({ pathname: '/p/MMR/a12', tree: TREE })).toStrictEqual({
      view: { page: false, value: 'artifacts' },
    });
  });

  it('rings a delivery’s phase once it is known, with no view selected', () => {
    expect(projectLocationOf({ pathname: '/p/MMR/d4', tree: TREE })).toStrictEqual({});
    expect(projectLocationOf({ holder: 'MMR-2', pathname: '/p/MMR/d4', tree: TREE })).toStrictEqual(
      { branch: 'MMR-1', outline: { id: 'MMR-2', mark: 'holds' } },
    );
  });

  it('places no node before the tree has loaded', () => {
    expect(projectLocationOf({ pathname: '/p/MMR/3' })).toStrictEqual({});
  });

  it('marks nothing off a project page', () => {
    expect(projectLocationOf({ pathname: '/needs-you', tree: TREE })).toStrictEqual({});
  });
});

describe('projectOutlineOf', () => {
  it('lists the initiatives and their phases, never a task', () => {
    expect(
      projectOutlineOf(TREE).map((row) => [row.id, row.children.map((child) => child.id)]),
    ).toStrictEqual([['MMR-1', ['MMR-2']]]);
  });
});
