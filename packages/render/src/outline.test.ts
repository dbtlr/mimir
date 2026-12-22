import { expect, test } from 'bun:test';

import type { OutlineView } from '@mimir/contract';

import { renderOutline } from './index';

const presentation = { isTTY: false, plain: true, zone: 'UTC' };

/** A phase listed after its first task, a task beside it, and waits inside and outside the outline. */
const outline = (preview: boolean): OutlineView => {
  const id = (filed: string) => (preview ? null : filed);
  return {
    entries: [
      {
        dependsOn: [],
        id: id('ENG-21'),
        name: 'schema',
        parent: 'import',
        title: 'Write the schema',
        type: 'task',
      },
      {
        dependsOn: [],
        id: id('ENG-20'),
        name: 'import',
        parent: null,
        title: 'Import',
        type: 'phase',
      },
      {
        dependsOn: [
          { id: id('ENG-21'), name: 'schema', title: 'Write the schema' },
          { id: 'ENG-8', name: null, title: 'Choose the\nformat' },
        ],
        id: id('ENG-22'),
        name: 'loader',
        parent: 'import',
        title: 'Load the rows',
        type: 'task',
      },
    ],
    ids: preview
      ? []
      : [
          { id: 'ENG-21', name: 'schema' },
          { id: 'ENG-20', name: 'import' },
          { id: 'ENG-22', name: 'loader' },
        ],
    parent: { id: 'ENG-1', title: 'Launch', type: 'initiative' },
    preview,
  };
};

test('a filed outline reads as its tree, each name beside its id and what it waits on', () => {
  expect<string>(renderOutline(outline(false), presentation)).toBe(
    [
      '[ok] filed 3 records under initiative ENG-1 · Launch',
      '  import = ENG-20 · phase · Import',
      '    schema = ENG-21 · task · Write the schema',
      '    loader = ENG-22 · task · Load the rows',
      '      depends on schema = ENG-21 · Write the schema',
      '      depends on ENG-8 · Choose the format',
    ].join('\n'),
  );
});

test('a preview says that nothing was written, and shows names where there are no ids', () => {
  expect<string>(renderOutline(outline(true), presentation)).toBe(
    [
      'preview: 3 records would be filed under initiative ENG-1 · Launch; nothing was written',
      '  import · phase · Import',
      '    schema · task · Write the schema',
      '    loader · task · Load the rows',
      '      depends on schema · Write the schema',
      '      depends on ENG-8 · Choose the format',
    ].join('\n'),
  );
});
