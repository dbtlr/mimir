import { afterAll, beforeAll, expect, test } from 'bun:test';

import { DELIVERY_OP_FACTS, isDeliveryVerb, OP_FACTS, UNIFORM_VERBS } from '@mimir/contract';
import type { OpFact } from '@mimir/contract';

import { createApp } from '../app';
import { boundClone, parityBoard } from '../testing/fixture';
import type { ParityBoard } from '../testing/fixture';
import { runArgv } from '../testing/run';
import { engineWork } from '../testing/work';

let board: ParityBoard;
beforeAll(async () => {
  board = await parityBoard();
});
afterAll(async () => {
  await board.close();
});

const commandOf = (verb: string) => {
  const found = board
    .app()
    .inspect()
    .root.children.find((child) => child.name === verb);
  if (found === undefined) {
    throw new Error(`no command ${verb}`);
  }
  return found;
};

test('every uniform verb declares its fact inputs and descriptions', () => {
  for (const verb of UNIFORM_VERBS) {
    const fact: OpFact = OP_FACTS[verb];
    const command = commandOf(verb);
    const subject = fact.subject === 'project' ? 'key' : 'id';
    expect(command.arguments.map((argument) => argument.name)).toEqual(
      fact.reason === 'none' ? [subject] : [subject, 'reason'],
    );
    const declared = command.options.map((option) => option.name);
    for (const field of fact.fields ?? []) {
      expect(declared).toContain(field.replaceAll('_', '-'));
    }
    expect(declared.includes(fact.choice?.name ?? '')).toBe(fact.choice !== undefined);
    expect((command.description ?? '').toLowerCase()).toStartWith(fact.summary.toLowerCase());
    const [id] = command.arguments;
    const delivery = isDeliveryVerb(verb) ? DELIVERY_OP_FACTS[verb] : undefined;
    expect(id?.description?.includes('(KEY-dN)')).toBe(delivery !== undefined);
  }
});

test('a blank subject is a usage error that never opens the store', async () => {
  let opened = false;
  const app = createApp({
    git: boundClone(undefined),
    work: engineWork(() => {
      opened = true;
      return Promise.resolve(board.engine);
    }),
  });
  const run = await runArgv(app, ['start', ' ']);
  expect(run.exitCode).toBe(2);
  expect(run.stderr).toContain('start requires an id (KEY-seq)');
  expect(opened).toBe(false);
});

/** Run argv on a fresh board, since a queue or start writes. */
async function onFreshBoard(argv: string[], env: Record<string, string>) {
  const fresh = await parityBoard(board.image());
  try {
    return await runArgv(fresh.app(), argv, { env: { TERM: 'xterm-256color', ...env } });
  } finally {
    await fresh.close();
  }
}

test('queue fills its harness and session from a shell naming one harness', async () => {
  const run = await onFreshBoard(['queue', 'MMR-3', '-f', 'json'], {
    CLAUDECODE: '1',
    CLAUDE_CODE_SESSION_ID: 'claude-session',
  });
  expect(run.exitCode).toBe(0);
  expect(JSON.parse(run.stdout)).toMatchObject({ harness: 'claude', session: 'claude-session' });
});

test('a queued handoff preserves main identity and leaves an omitted worker harness unknown', async () => {
  const fresh = await parityBoard(board.image());
  try {
    await fresh.engine.queue({ harness: 'codex', id: 'MMR-3', session: 'main-session' });
    const run = await runArgv(
      fresh.app(),
      ['start', 'MMR-3', '--worker-session', 'worker-session', '-f', 'json'],
      { env: { CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'incidental-session' } },
    );
    expect(run.exitCode, run.stderr).toBe(0);
    expect(JSON.parse(run.stdout)).toMatchObject({
      harness: 'codex',
      session: 'main-session',
      worker_harness: null,
      worker_session: 'worker-session',
    });
    expect(run.stderr).toBe('');
  } finally {
    await fresh.close();
  }
});

const nestedShell = { CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'outer', CODEX_THREAD_ID: 'inner' };

const claudeShell = { CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'claude-session' };

const t3Shell = {
  ...claudeShell,
  T3CODE_ENVIRONMENT_ID: 't3-env',
  T3CODE_THREAD_ID: 't3-thread',
};

// The flags reach the shell fill: an explicit harness or session is never replaced by the shell's.
test('start with a different harness records the harness without the shell session', async () => {
  const run = await onFreshBoard(
    ['start', 'MMR-3', '--harness', 'codex', '-f', 'json'],
    claudeShell,
  );
  expect(JSON.parse(run.stdout)).toMatchObject({ harness: 'codex', session: null });
});

test('start with a blank session records no harness from the shell', async () => {
  const run = await onFreshBoard(['start', 'MMR-3', '--session', '', '-f', 'json'], claudeShell);
  expect(JSON.parse(run.stdout)).toMatchObject({ harness: null, session: null });
});

test('queue with a different session records it without the shell harness', async () => {
  const run = await onFreshBoard(
    ['queue', 'MMR-3', '--session', 'run-1', '-f', 'json'],
    claudeShell,
  );
  expect(run.exitCode, run.stderr).toBe(0);
  expect(JSON.parse(run.stdout)).toMatchObject({ harness: null, session: 'run-1' });
});

test.each([
  ['queue', ['queue', 'MMR-3']],
  ['start', ['start', 'MMR-3']],
])('%s with no handle flags inside T3 records the T3 environment as the host', async (_, argv) => {
  const run = await onFreshBoard([...argv, '-f', 'json'], t3Shell);
  expect(run.exitCode, run.stderr).toBe(0);
  expect(JSON.parse(run.stdout)).toMatchObject({
    harness: 't3',
    host: 't3-env',
    session: 't3-thread',
  });
});

test('start inside T3 keeps a passed host', async () => {
  const run = await onFreshBoard(['start', 'MMR-3', '--host', 'laptop', '-f', 'json'], t3Shell);
  expect(run.exitCode, run.stderr).toBe(0);
  expect(JSON.parse(run.stdout)).toMatchObject({ harness: 't3', host: 'laptop' });
});

test('starting a task queued elsewhere inside T3 records no T3 host', async () => {
  const fresh = await parityBoard(board.image());
  try {
    await fresh.engine.queue({ harness: 'codex', id: 'MMR-3', session: 'main-session' });
    const run = await runArgv(fresh.app(), ['start', 'MMR-3', '-f', 'json'], { env: t3Shell });
    expect(run.exitCode, run.stderr).toBe(0);
    expect(JSON.parse(run.stdout)).toMatchObject({
      harness: 'codex',
      host: null,
      session: 'main-session',
    });
  } finally {
    await fresh.close();
  }
});

test('start in nested harnesses leaves the handles empty and explains the flags on stderr', async () => {
  const run = await onFreshBoard(['start', 'MMR-3', '-f', 'json'], nestedShell);
  expect(run.exitCode, run.stderr).toBe(0);
  expect(JSON.parse(run.stdout)).toMatchObject({ harness: null, session: null });
  expect(run.stderr).toContain('detected multiple harnesses (claude, codex)');
  expect(run.stderr).toContain('--harness and --session explicitly');
});

test('an explicit harness and session resolve nested harnesses without a note', async () => {
  const run = await onFreshBoard(
    ['start', 'MMR-3', '--harness', 'codex', '--session', 'chosen', '-f', 'json'],
    nestedShell,
  );
  expect(run.exitCode, run.stderr).toBe(0);
  expect(JSON.parse(run.stdout)).toMatchObject({ harness: 'codex', session: 'chosen' });
  expect(run.stderr).not.toContain('multiple harnesses');
});

test('an ordinary update does not infer handles from the shell', async () => {
  const fresh = await parityBoard(board.image());
  try {
    const run = await runArgv(fresh.app('MMR'), ['update', 'MMR-3', '--title', 'renamed'], {
      env: { CODEX_THREAD_ID: 'thread', TERM: 'xterm-256color' },
    });
    expect(run.exitCode, run.stderr).toBe(0);
    const read = await runArgv(fresh.app('MMR'), ['get', 'MMR-3', '-f', 'json']);
    expect(JSON.parse(read.stdout)).toMatchObject({ harness: null, session: null });
  } finally {
    await fresh.close();
  }
});

test('queue names the harnesses it will not choose between and refuses without a session', async () => {
  const run = await onFreshBoard(['queue', 'MMR-3'], {
    CLAUDECODE: '1',
    CODEX_THREAD_ID: 'codex-thread',
  });
  expect(run.exitCode).toBe(1);
  expect(run.stderr).toContain('detected multiple harnesses (claude, codex)');
  expect(run.stderr).toContain('queue requires a nonblank session');
});

test('unqueue refuses a blank reason before it reaches the Engine', async () => {
  const run = await onFreshBoard(['unqueue', 'MMR-3', ' '], {});
  expect(run.exitCode).toBe(2);
  expect(run.stderr).toContain('unqueue requires a reason');
});

// The project verbs' stray-word refusal is not in a parity pin; queue, start and done are.
test('unarchive refuses words after -- rather than dropping them', async () => {
  const run = await runArgv(board.app(), ['unarchive', 'XX', '--', 'x']);
  expect(run.exitCode).toBe(2);
  expect(run.stderr).toContain('accepts 1 argument');
});

test('block refuses an --on value outside its choice as a usage error that opens no store', async () => {
  let opened = false;
  const app = createApp({
    git: boundClone(undefined),
    work: engineWork(() => {
      opened = true;
      return Promise.resolve(board.engine);
    }),
  });
  const run = await runArgv(app, ['block', 'MMR-3', '--on', 'me', 'x']);
  expect(run.exitCode).toBe(2);
  expect(run.stderr).toContain('invalid on: me');
  expect(run.stderr).toContain('block on takes one of: you, others');
  expect(opened).toBe(false);
});

test('delivery block accepts an external owner and refuses unknown owners without stopping', async () => {
  const { id } = await board.engine.deliveryCreate({ phase: 'MMR-2', tasks: [], title: 'Release' });
  const invalid = await runArgv(board.app(), ['block', id, '--on', 'me', 'wait']);
  expect(invalid.exitCode).toBe(2);
  expect(invalid.stderr).toContain('invalid on: me');
  const run = await runArgv(board.app(), [
    'block',
    id,
    '--on',
    'others',
    'CI outage',
    '-f',
    'json',
  ]);
  expect(run.exitCode, run.stderr).toBe(0);
  expect(JSON.parse(run.stdout)).toMatchObject({ block_owner: 'others', hold: 'stopped', id });
});

test('unblock takes the reply as words and history shows it beside the request', async () => {
  await board.engine.block({ id: 'MMR-3', on: 'you', reason: 'Can we discard the old cache?' });
  const run = await runArgv(board.app(), ['unblock', 'MMR-3', 'Yes,', 'discard', 'it']);
  expect(run.exitCode, run.stderr).toBe(0);
  const { history } = await board.engine.getNode({ facets: ['history'], id: 'MMR-3' });
  expect(history?.slice(-2).map((entry) => entry.reason)).toEqual([
    'Can we discard the old cache?',
    'Yes, discard it',
  ]);
});

test('unblock refuses words after a delivery, whose stop takes no reply, and leaves it stopped', async () => {
  const { id } = await board.engine.deliveryCreate({ phase: 'MMR-2', tasks: [], title: 'Release' });
  await board.engine.deliveryBlock({ id, reason: 'Which option?' });
  const run = await runArgv(board.app(), ['unblock', id, 'the', 'second']);
  expect(run.exitCode).toBe(2);
  expect(run.stderr).toContain('the second');
  expect((await board.engine.getDelivery({ id })).hold).toBe('stopped');
});
