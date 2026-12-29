import { expect, test } from 'bun:test';

import type { Lifecycle } from '@mimir/contract';

import { loopByDependency, loopByMove, loopByTask, wordLoop } from './wait-loops';
import type { WaitBoard, WaitLoop } from './wait-loops';

/**
 * A board from its tree and its waits. A name in capitals is a container and any
 * other a task; `lifecycles` sets the tasks that are not `todo`.
 */
function boardOf(
  tree: Record<string, readonly string[]>,
  waits: readonly (readonly [string, string])[],
  lifecycles: Record<string, Lifecycle> = {},
): WaitBoard {
  const parents = new Map(
    Object.entries(tree).flatMap(([parent, children]) => children.map((id) => [id, parent])),
  );
  const ids = new Set([...Object.keys(tree), ...parents.keys()]);
  return {
    edges: waits.map(([node_id, depends_on_node_id]) => ({ depends_on_node_id, node_id })),
    nodes: [...ids].map((id) => {
      const task = id !== id.toUpperCase();
      return {
        id,
        lifecycle: task ? (lifecycles[id] ?? 'todo') : null,
        parent_id: parents.get(id) ?? null,
        type: task ? 'task' : 'phase',
      };
    }),
  };
}

const worded = (loop: WaitLoop | undefined) => loop && wordLoop(loop, (id) => id);

const TWO = { P: ['p'], Q: ['q'] };

test.each([
  [
    'a task on a task whose container waits on its own',
    boardOf(TWO, [['Q', 'P']]),
    ['p', 'q'],
    'p waits on q, which waits on P through Q, which holds p',
  ],
  [
    'a container on a container, closing through the tasks in them',
    boardOf(TWO, [['p', 'q']]),
    ['Q', 'P'],
    'q waits on P through Q, which holds p, which waits on q',
  ],
  [
    'three containers',
    boardOf({ P: ['p'], Q: ['q'], R: ['r'] }, [
      ['Q', 'R'],
      ['R', 'P'],
    ]),
    ['p', 'q'],
    'p waits on q, which waits on R through Q, which holds r, which waits on P through R, which holds p',
  ],
  [
    'a wait inherited from two levels up',
    boardOf({ P: ['p'], Q: ['q'], TOP: ['Q'] }, [['TOP', 'P']]),
    ['p', 'q'],
    'p waits on q, which waits on P through TOP, which holds p',
  ],
  [
    'a started task',
    boardOf(TWO, [['Q', 'P']], { q: 'in_progress' }),
    ['p', 'q'],
    'p waits on q, which waits on P through Q, which holds p',
  ],
  ['a done task', boardOf(TWO, [['Q', 'P']], { q: 'done' }), ['p', 'q'], undefined],
  ['an abandoned task', boardOf(TWO, [['Q', 'P']], { q: 'abandoned' }), ['p', 'q'], undefined],
  ['two tasks in containers that wait one way', boardOf(TWO, [['Q', 'P']]), ['q', 'p'], undefined],
  ['a container on another', boardOf(TWO, []), ['Q', 'P'], undefined],
  [
    'a wait on a task in a loop the board already holds',
    boardOf({ ...TWO, R: ['r'] }, [
      ['Q', 'P'],
      ['p', 'q'],
    ]),
    ['r', 'q'],
    undefined,
  ],
] as const)('a dependency: %s', (_, board, [id, onId], loop) => {
  expect(worded(loopByDependency(board, id, onId))).toBe(loop);
});

test.each([
  [
    'into a container that what it waits on waits on',
    boardOf(TWO, [
      ['Q', 'P'],
      ['p', 'q'],
    ]),
    'p',
    'p waits on q, which waits on P through Q, which holds p',
  ],
  [
    'into a container that waits on what waits on it',
    boardOf({ P: ['q'], R: ['r'] }, [
      ['P', 'R'],
      ['r', 'q'],
    ]),
    'q',
    'q waits on R through P, which holds r, which waits on q',
  ],
  [
    'with the tasks under it, into a container whose own container waits',
    boardOf({ P: ['p'], R: ['r'], TOP: ['P'] }, [
      ['TOP', 'R'],
      ['r', 'p'],
    ]),
    'P',
    'p waits on R through TOP, which holds r, which waits on p',
  ],
  ['into a container that only holds others up', boardOf(TWO, [['Q', 'P']]), 'p', undefined],
] as const)('a move: %s', (_, board, id, loop) => {
  expect(worded(loopByMove(board, id, 'ELSEWHERE'))).toBe(loop);
});

test('a move inside the container whose loop a task is already in closes no new one', () => {
  const tree = { NEXT: ['p'], OLD: ['o'], Q: ['q'], TOP: ['OLD', 'NEXT'] };
  const inLoop = [
    ['p', 'q'],
    ['Q', 'TOP'],
  ] as const;
  expect(loopByMove(boardOf(tree, inLoop), 'p', 'OLD')).toBeUndefined();
  expect(worded(loopByMove(boardOf(tree, [...inLoop, ['q', 'NEXT']]), 'p', 'OLD'))).toBe(
    'p waits on q, which waits on NEXT, which holds p',
  );
});

test('a move closes a loop through another task of a container it was already in', () => {
  const board = boardOf({ NEXT: ['m'], RP: ['r'], TOP: ['OLD', 'NEXT', 'RP'], X: ['x'] }, [
    ['X', 'TOP'],
    ['m', 'x'],
    ['r', 'NEXT'],
  ]);
  expect(worded(loopByMove(board, 'm', 'OLD'))).toBe(
    'm waits on x, which waits on TOP through X, which holds r, which waits on NEXT, which holds m',
  );
});

test('a new task closes the loop its container was free of while it was empty', () => {
  const waits = [
    ['Q', 'P'],
    ['P', 'q'],
  ] as const;
  expect(worded(loopByTask(boardOf({ P: ['x'], Q: ['q'] }, waits), 'x'))).toBe(
    'x waits on q through P, which waits on P through Q, which holds x',
  );
  expect(loopByDependency(boardOf({ P: [], Q: ['q'] }, [['Q', 'P']]), 'P', 'q')).toBeUndefined();
});

/** `count` tasks in a row, each waiting on the next, the last not yet on the first. */
const row = (count: number) => {
  const ids = Array.from({ length: count }, (_, at) => `t${String(at + 1)}`);
  const waits = ids.slice(1).map((id, at) => [ids[at] ?? '', id] as const);
  return worded(loopByDependency(boardOf({ P: ids }, waits), ids.at(-1) ?? '', 't1'));
};

test('a loop of more than six records names five and counts the rest', () => {
  expect(row(6)).toBe(
    't6 waits on t1, which waits on t2, which waits on t3, which waits on t4, which waits on t5, which waits on t6',
  );
  expect(row(7)).toBe(
    't7 waits on t1, which waits on t2, which waits on t3, which waits on t4, and so on through 2 more back to t7',
  );
});

test('a chain of waits far deeper than the call stack is followed to its end', () => {
  const ids = Array.from({ length: 50_000 }, (_, at) => `t${String(at)}`);
  const waits = ids.slice(1).map((id, at) => [id, ids[at] ?? ''] as const);
  const board = boardOf({ P: ids }, waits);
  expect(loopByDependency(board, 't0', 't49999')).toHaveLength(50_000);
});
