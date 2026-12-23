import { afterAll, beforeAll, expect, test } from 'bun:test';

import { parseJson } from '@mimir/helpers';

import { createApp } from '../app';
import { boundClone, parityBoard } from '../testing/fixture';
import type { ParityBoard } from '../testing/fixture';
import { runArgv } from '../testing/run';
import { engineWork } from '../testing/work';

let board: ParityBoard;
beforeAll(async () => {
  board = await parityBoard();
  await board.engine.tag({ ids: ['MMR-6'], tags: ['needs  review', 'needs review', 'two\nlines'] });
  // MMR-3 needs a transition log and ends as ready as it began.
  await board.engine.park({ id: 'MMR-3', reason: 'waiting on review' });
  await board.engine.unpark({ id: 'MMR-3' });
});
afterAll(async () => {
  await board.close();
});

test.each([
  ['MMR', '1 project'],
  ['MMR-1', '1 initiative'],
  ['MMR-2', '1 phase'],
  ['MMR-3', '1 task'],
])('get %s names the returned node type above its table', async (id, count) => {
  const run = await runArgv(board.app(), ['get', id, '-f', 'table']);
  expect(run.exitCode, run.stderr).toBe(0);
  expect(run.stdout).toStartWith(`${count}\n\n${id} `);
});

test('list counts all matching tasks above a limited table', async () => {
  const run = await runArgv(board.app(), [
    'list',
    '-s',
    'MMR',
    '--status',
    'all',
    '--eq',
    'type:task',
    '--limit',
    '2',
    '-f',
    'table',
  ]);
  expect(run.exitCode, run.stderr).toBe(0);
  expect(run.stdout).toStartWith('6 tasks\n\n');
  expect(run.stdout.match(/^MMR-\d+ /gmu)).toHaveLength(2);
});

const nextTable = (col: string, ...more: string[]) =>
  runArgv(board.app(), ['next', '-s', 'MMR', '-q', 'Wire the store', '--col', col, ...more]);

test.each([
  ['deps', 'blocking MMR-4', /\bblocking +MMR-4 · Render views\n/u],
  ['tags', 'tags alpha', /\btags +alpha\n/u],
  ['artifacts', 'artifacts MMR-a1', /\bartifacts +MMR-a1 · Store notes\n/u],
  ['verdicts', 'verdicts blocking', /\bverdicts +blocking\n/u],
  ['home', 'home MMR > MMR-2 Skeleton', /\bhome +MMR > MMR-2 Skeleton\n/u],
  ['lede', 'one store per run', /\blede +one store per run\n/u],
])('next shows %s in its default table and in records', async (col, line, row) => {
  const table = await nextTable(col);
  expect(table.exitCode, table.stderr).toBe(0);
  expect(table.stdout).toBe(
    `1 task\n\nMMR-3   * ready   p1   groomed   MMR-2   Wire the store\n      ${line}\n`,
  );
  const records = await nextTable(col, '-f', 'records');
  expect(records.exitCode, records.stderr).toBe(0);
  expect(records.stdout).toMatch(row);
});

test.each([
  ['description', 'Keep it open.'],
  ['history', 'waiting on review'],
  ['annotations', 'Settled; one; store.'],
])('next refuses %s in its default table and shows it in records', async (col, text) => {
  const table = await nextTable(col);
  expect(table).toMatchObject({ exitCode: 2, stdout: '' });
  expect(table.stderr).toContain(`'${col}' is unavailable in the table format`);
  expect(table.stderr).toContain('-f records');
  const records = await nextTable(col, '-f', 'records');
  expect(records.exitCode, records.stderr).toBe(0);
  expect(records.stdout).toContain(text);
});

const readCommands = [
  ['get', 'MMR-4'],
  ['list', '-s', 'MMR', '-q', 'Render views'],
];

test.each(readCommands)('%s table adds explicit dependency and tag columns', async (...command) => {
  const run = (columns: string[]) => runArgv(board.app(), [...command, '-f', 'table', ...columns]);
  const base = await run([]);
  expect(base.exitCode, base.stderr).toBe(0);
  expect(base.stdout).toBe(
    '1 task\n\nMMR-4   ~ awaiting        not_groomed   MMR-2   Render views\n',
  );
  const projected = await run(['--col', 'deps,tags']);
  expect(projected.exitCode, projected.stderr).toBe(0);
  expect(projected.stdout).toBe(
    `${base.stdout}      depends on MMR-3 · awaiting on MMR-3 · tags alpha\n`,
  );
});

test.each(readCommands)('%s table refuses long columns and mixed requests', async (...command) => {
  let opened = false;
  const app = createApp({
    git: boundClone('MMR'),
    work: engineWork(() => {
      opened = true;
      return Promise.resolve(board.engine);
    }),
  });
  const only = await runArgv(app, [...command, '--col', 'history', '-f', 'table']);
  expect(only).toMatchObject({ exitCode: 2, stdout: '' });
  expect(only.stderr).toContain("'history' is unavailable in the table format");
  expect(only.stderr).toContain('-f records');

  const verbOnly = command[0] === 'get' ? 'items' : 'abandonReason';
  const mixed = await runArgv(app, [
    ...command,
    '--col',
    'deps, description',
    '--col',
    `tags,history,${verbOnly}`,
    '--format',
    'table',
  ]);
  expect(mixed).toMatchObject({ exitCode: 2, stdout: '' });
  expect(mixed.stderr).toContain(
    `'description', 'history', '${verbOnly}' are unavailable in the table format`,
  );
  expect(mixed.stderr).toContain('-f records');
  expect(opened).toBe(false);
});

test('list applies the same check to its default table even when no row matches', async () => {
  const run = await runArgv(board.app(), [
    'list',
    '-s',
    'MMR',
    '-q',
    'no such title',
    '--col',
    'annotations',
  ]);
  expect(run).toMatchObject({ exitCode: 2, stdout: '' });
  expect(run.stderr).toContain("'annotations' is unavailable in the table format");
  expect(run.stderr).toContain('-f records');
});

test('get adds compact children, distribution, and artifact IDs alongside existing counts', async () => {
  const run = await runArgv(board.app(), [
    'get',
    'MMR',
    '-f',
    'table',
    '--col',
    'children,distribution,artifacts,leafCounts,artifactCount,seedCounts',
  ]);
  expect(run.exitCode, run.stderr).toBe(0);
  expect(run.stdout).toMatch(/\bchildren MMR-1 \(\w+\)/u);
  expect(run.stdout).toMatch(/\bdistribution \w+:\d/u);
  expect(run.stdout).toContain('artifacts MMR-a1');
  expect(run.stdout).toContain('leaf counts ');
  expect(run.stdout).toContain('artifact count 1');
  expect(run.stdout).toContain('seed counts 1 open of 1');
  expect(run.stdout).not.toContain('Store notes');
});

test('list keeps lede and home alongside compact artifact IDs and active verdicts', async () => {
  const run = await runArgv(board.app(), [
    'list',
    '-s',
    'MMR',
    '-q',
    'Wire the store',
    '--col',
    'lede,home,artifacts,verdicts',
  ]);
  expect(run.exitCode, run.stderr).toBe(0);
  expect(run.stdout).toContain('\n      one store per run\n');
  expect(run.stdout).toContain('home MMR > MMR-2 Skeleton');
  expect(run.stdout).toContain('artifacts MMR-a1');
  expect(run.stdout).toMatch(/\bverdicts [\w, ]*\bblocking\b/u);
});

test('explicit compact collections show when they are empty', async () => {
  const run = await runArgv(board.app(), [
    'get',
    'MMR-8',
    '-f',
    'table',
    '--col',
    'deps,tags,artifacts',
  ]);
  expect(run.exitCode, run.stderr).toBe(0);
  expect(run.stdout).toContain('deps (none) · tags (none) · artifacts (none)');
});

test('the table keeps distinct tag spellings on one line', async () => {
  const run = await runArgv(board.app(), ['get', 'MMR-6', '-f', 'table', '--col', 'tags']);
  expect(run.exitCode, run.stderr).toBe(0);
  const line = run.stdout.split('\n').find((row) => row.startsWith('      tags '));
  expect(line).toContain('"needs  review"');
  expect(line).toContain('"needs review"');
  expect(line).toContain(String.raw`"two\nlines"`);
});

test('a list invoked by name can select JSON without the CLI format option', async () => {
  const outcome = await board.app('MMR').invoke(
    ['list'],
    {
      options: { col: ['description'], query: 'Wire the store' },
    },
    { view: 'json' },
  );
  expect(outcome.status).toBe('completed');
});

test.each<string[]>([
  ['get', 'MMR-3'],
  ['list', '-s', 'MMR', '-q', 'Wire the store'],
])('%s keeps long columns available in records, ids, JSON, and JSONL', async (...command) => {
  const read = async (format: string) => {
    const res = await runArgv(board.app(), [
      ...command,
      '--col',
      'description,history,tags',
      '-f',
      format,
    ]);
    expect(res.exitCode, res.stderr).toBe(0);
    return res.stdout;
  };
  const isList = command[0] === 'list';
  const [records, ids, json, jsonl] = await Promise.all([
    read('records'),
    read('ids'),
    read('json'),
    read('jsonl'),
  ]);
  expect(records).toContain('Open the store once.');
  expect(records).toContain('Keep it open.');
  expect(records).toMatch(/\btags +alpha\b/u);
  expect(ids).toBe('MMR-3\n');

  const value = parseJson<{ tasks?: Record<string, unknown>[] }>(json);
  const row = isList ? value.tasks?.[0] : value;
  expect(jsonl).toBe(isList ? `${JSON.stringify(row)}\n` : json);
  expect(row).toMatchObject({
    description: 'Open the store once.\n\nKeep it open.',
    history: expect.any(Array),
    id: 'MMR-3',
    tags: [expect.objectContaining({ tag: 'alpha' })],
  });
});

test.each([
  ['MMR-a1', 'artifact', 'MMR-a1 reads only: content, tags'],
  ['MMR-s1', 'seed', 'MMR-s1 takes no --col'],
  ['MMR-d1', 'delivery', 'MMR-d1 takes no --col'],
  ['MMR-q1', 'decision', 'MMR-q1 takes no --col'],
  ['MMR-g1', 'guidance rule', 'MMR-g1 takes no --col'],
  ['MMR-c1', 'guidance change', 'MMR-c1 takes no --col'],
  ['MMR-b1', 'brief', 'MMR-b1 takes no --col'],
])('get %s refuses a column no %s shows before it asks the host', async (id, kind, hint) => {
  let opened = false;
  const app = createApp({
    git: boundClone('MMR'),
    work: engineWork(() => {
      opened = true;
      return Promise.resolve(board.engine);
    }),
  });
  for (const format of ['records', 'table', 'json']) {
    const run = await runArgv(app, ['get', id, '--col', 'tags,abandonReason', '-f', format]);
    expect(run).toMatchObject({ exitCode: 2, stdout: '' });
    expect(run.stderr).toMatch(new RegExp(`'\\w+' is not an? ${kind} column`, 'u'));
    expect(run.stderr).toContain(hint);
  }
  expect(opened).toBe(false);
});

test('get refuses a column on a delivery change feed', async () => {
  const run = await runArgv(board.app(), [
    'get',
    'MMR-d1',
    '--since',
    '2026-11-16T09:00:00Z',
    '--col',
    'history',
  ]);
  expect(run).toMatchObject({ exitCode: 2, stdout: '' });
  expect(run.stderr).toContain("'history' is not a delivery column");
});

test('get refuses artifact content in a table and shows the body in records', async () => {
  const node = await runArgv(board.app(), ['get', 'MMR-3', '--col', 'content', '-f', 'table']);
  expect(node).toMatchObject({ exitCode: 2, stdout: '' });
  expect(node.stderr).toContain("'content' is an artifact column");
  expect(node.stderr).toContain('get KEY-aN --col content -f records');

  for (const col of ['content', 'tags, content']) {
    const artifact = await runArgv(board.app(), ['get', 'MMR-a1', '--col', col, '-f', 'table']);
    expect(artifact).toMatchObject({ exitCode: 2, stdout: '' });
    expect(artifact.stderr).toContain("'content' is unavailable in the table format");
    expect(artifact.stderr).toContain('-f records');
  }
  const history = await runArgv(board.app(), ['get', 'MMR-a1', '--col', 'history', '-f', 'table']);
  expect(history).toMatchObject({ exitCode: 2, stdout: '' });
  expect(history.stderr).toContain("'history' is not an artifact column");
  const tags = await runArgv(board.app(), ['get', 'MMR-a1', '--col', 'tags', '-f', 'table']);
  expect(tags.exitCode, tags.stderr).toBe(0);
  expect(tags.stdout).toContain('design');
  const records = await runArgv(board.app(), [
    'get',
    'MMR-a1',
    '--col',
    'content',
    '-f',
    'records',
  ]);
  expect(records.exitCode, records.stderr).toBe(0);
  expect(records.stdout).toContain('The body.');
});
