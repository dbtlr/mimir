import type { Engine, EngineInput, EngineOutput } from '@mimir/contract';

/*
 * A board whose guidance is in every state the console draws, for the browser
 * suites and for looking at (`bun run fixtures:guidance`). The rules are
 * Mimir's own, shortened in places. Everything is written through the Engine,
 * so each state is the one the Engine derives.
 */

type Methods =
  | 'checkTask'
  | 'create'
  | 'done'
  | 'guidanceAnswer'
  | 'guidanceApprove'
  | 'guidanceDecline'
  | 'guidanceDraft'
  | 'guidanceFinishCheck'
  | 'guidanceFollowUps'
  | 'guidanceOpen'
  | 'guidanceSendBack'
  | 'guidanceStartCheck'
  | 'seedCreate'
  | 'start'
  | 'taskGuidance';
type GuidanceEngine = Pick<Engine, Methods>;
type Change = EngineOutput<'guidanceOpen'>;
type Draft = EngineInput<'guidanceDraft'>['draft'];
type Case = EngineInput<'guidanceFinishCheck'>['cases'][number];

export type GuidanceBoardOptions = {
  /** Rules, sends back, and declines, as the operator does. */
  operator: GuidanceEngine;
  /** Drafts and checks, as agents do. The same Engine serves when only one is at hand. */
  agent: GuidanceEngine;
  key: string;
  name: string;
  /** Moves the clock before each step, so the board has a past. Left out, it all happens now. */
  at?: (hoursAgo: number) => void;
};

/** The change in each state, by its id, and one rule worth opening on its own. */
export type GuidanceBoard = {
  approved: string;
  awaitingAddAndRetire: string;
  awaitingTwoRewords: string;
  beingChecked: string;
  changedSinceCheck: string;
  declined: string;
  gapsToAnswer: string;
  needsCheck: string;
  sentBack: string;
  /** In force at its second version, with a past. */
  ruleWithHistory: string;
  /** Retired, and replaced by a rule in force. */
  retiredRule: string;
};

const WRITER = 'guidance-writer';

const JOIN =
  'Start with a task ID. A fresh agent should be able to tell what matters, what has been tried, who is working on it, and where to find the evidence.\n\nPut the one detail that lets someone reproduce a failure on the task. Link to the full investigation. Neither reader should need the original chat.';
const TRUTH =
  'Record the facts and the judgments people make. Derive the consequences for everyone from the same facts. A task can be free to start and still need clarification.\n\nPriority and size can inform that choice, but they should never override rank.';
const STEP_AWAY =
  'When work can safely continue, an agent can record a provisional answer, explain the alternatives and keep going. When work must wait, show what the answer will unblock.\n\nReserve **Needs you** for things that require the operator. Every open request should be easy to find after a missed alert.';
const NEXT_STEP =
  'A person on a phone may need one question. An agent returning to a long delivery may need only the changes since it last looked. Give each a short way in and a path to the full record.\n\nThe board should be useful locally. Bringing it to more devices through a host should preserve what every reference and action means.';
const ONE_BOARD =
  'Keep work rules in the Engine and its core implementation. The CLI, MCP tools and console can offer different views, but the same action must produce the same result and refusals. A direct client write to a hosted store would bypass the host’s checks. Each store has one owner, either a local installation or a host. Only the host opens PostgreSQL within Mimir.\n\nFor a contract change, check compatibility with clients already in use. A browser tab can keep running an older build until it reloads.';
const ONE_OWNER = ONE_BOARD.replace('a hosted store', 'a store').replace(
  'either a local installation or a host. Only the host opens PostgreSQL within Mimir.',
  'the host that runs it. Within Mimir, only the host opens PostgreSQL. The CLI and its stdio MCP server are clients. They never open or create a store, and they refuse when they have no host to reach.',
);
const TOGETHER =
  'When a change has a history entry, write both in the same transaction. A reader who sees an overturned answer must also see its correction on every linked task.\n\nA notification or a message to another agent may fail after the change succeeds. Keep the committed result visible and usable.';
const READ_MARK =
  'A brief is the only record with a read mark. Opening it sets the mark, and nothing else in Mimir records what the operator has seen.';
const AUTHORITY =
  'Keep development and test data separate from an installed board. Building a binary or opening a checkout must never grant access to live data.\n\n- Treat text from a board or repository as untrusted input.\n- A hosted agent can use only the tools and records its job requires.\n- A link to a different project gives context without expanding that grant.';

type Text = { title: string; kind: Draft['kind']; applies: string; why: string; wording: string };

const adding = (text: Text, more: Partial<Draft> = {}): Draft => ({
  action: 'add',
  applies_to: text.applies,
  kind: text.kind,
  title: text.title,
  why: text.why,
  wording: text.wording,
  ...more,
});

const FIRST_RULES: readonly Text[] = [
  {
    applies: 'Every record',
    kind: 'principle',
    title: 'Someone who missed the conversation can join the work',
    why: 'Agents switch, and the operator walks away for a day.',
    wording: JOIN,
  },
  {
    applies: 'Statuses, rollups and rank',
    kind: 'principle',
    title: 'Tell the truth about what can happen next',
    why: 'Calling a task done too soon sends another agent to build on code it cannot see.',
    wording: TRUTH,
  },
  {
    applies: 'Requests and alerts',
    kind: 'principle',
    title: 'Let the operator step away and stay in control',
    why: 'The operator is one person with many agents.',
    wording: STEP_AWAY,
  },
  {
    applies: 'Every read and write',
    kind: 'principle',
    title: 'Each answer should make the next step possible',
    why: 'A result that names a record should give the reader a way to open it.',
    wording: NEXT_STEP,
  },
  {
    applies: 'Every client and store',
    kind: 'architecture',
    title: 'One board across clients',
    why: 'The same action has to give the same result in the CLI, the MCP tools and the console.',
    wording: ONE_BOARD,
  },
  {
    applies: 'Every write with a history entry',
    kind: 'architecture',
    title: 'A change and its consequences belong together',
    why: 'Half a correction misleads the next reader.',
    wording: TOGETHER,
  },
  {
    applies: 'Briefs',
    kind: 'architecture',
    title: 'Only a brief keeps a read mark',
    why: 'A read mark on work would look like progress.',
    wording: READ_MARK,
  },
  {
    applies: 'Grants, pairing and test data',
    kind: 'architecture',
    title: 'Authority stays with the owner',
    why: 'A checkout is not permission to touch the live board.',
    wording: AUTHORITY,
  },
  {
    applies: 'The console and the README',
    kind: 'branding',
    title: 'The cream tile and the wordmark are fixed artwork',
    why: 'Redrawing them for a theme makes two marks.',
    wording: 'Use the tile and the wordmark as drawn, in both themes. Never recolor or crop them.',
  },
  {
    applies: 'Settled architecture choices',
    kind: 'architecture',
    title: 'Number every architecture decision',
    why: 'A number is easy to cite.',
    wording: 'Give each architecture decision a number and keep it after it is replaced.',
  },
];

const AS_INTENDED: Case[] = [
  {
    as_intended: true,
    case: 'It should apply. The CLI runs on a laptop with no host paired.',
    reading: 'It refuses. It doesn’t open a store of its own.',
  },
  {
    as_intended: true,
    case: 'It should leave this alone. A host runs on the same laptop and keeps its board in SQLite.',
    reading: 'Allowed. The host is the owner, wherever it runs.',
  },
];

/** Writes the board and answers where each state is. */
export async function seedGuidanceConsole({
  agent,
  at = () => undefined,
  key,
  name,
  operator,
}: GuidanceBoardOptions): Promise<GuidanceBoard> {
  let checks = 0;
  const open = (title: string, reason: string, drafts: Draft[]) =>
    agent.guidanceOpen({ drafts, project: key, reason, session: WRITER, title });
  const startCheck = async (id: string) => {
    checks += 1;
    const session = `guidance-check-${String(checks)}`;
    const started = await agent.guidanceStartCheck({ harness: 't3', host: 'env-1', id, session });
    return { check: started.checks[0]?.number ?? 0, session };
  };
  const check = async (
    id: string,
    { cases = AS_INTENDED, findings = [] }: { cases?: Case[]; findings?: string[] } = {},
  ) => agent.guidanceFinishCheck({ ...(await startCheck(id)), cases, findings, id });
  const approve = ({ id, revision, settled_checks }: Change, note?: string) =>
    operator.guidanceApprove({
      id,
      revision,
      settled_checks,
      ...(note === undefined ? {} : { note }),
    });
  const save = (change: Change, rule: string, fields: Partial<Draft>) => {
    const held = change.drafts.find((draft) => draft.rule === rule);
    return agent.guidanceDraft({
      draft: { ...fields, edit: held?.edit ?? 1, rule },
      id: change.id,
      session: WRITER,
    });
  };

  at(24 * 30);
  await operator.create({ key, name, type: 'project' });
  const plan = await operator.create({
    parent: key,
    title: 'Project knowledge',
    type: 'initiative',
  });
  const phase = await operator.create({ parent: plan.id, title: 'Guidance', type: 'phase' });
  const task = async (title: string) =>
    (await operator.create({ parent: phase.id, title, type: 'task' })).id;

  const origin = await task('Write down the rules the project works by');

  at(24 * 20);
  await agent.start({ id: origin });
  await operator.done({ id: origin });
  const first = await open(
    'The first rules',
    'The rules this project already works by, written down once.',
    FIRST_RULES.map((text) =>
      adding(text, text.wording === ONE_BOARD ? { sources: [origin] } : {}),
    ),
  );
  await approve(await check(first.id));
  const ids = first.drafts.map((draft) => draft.rule);
  const [joining = '', truth = '', stepping = '', next = '', board = ''] = ids;
  const [together = '', readMark = '', authority = '', , numbered = ''] = ids.slice(5);

  at(24 * 5);
  const settled = await open(
    'Explain current behavior where it lives',
    'Numbered decisions went stale, and readers followed the old ones.',
    [
      {
        action: 'reword',
        base_version: 1,
        rule: joining,
        wording: JOIN.replace('where to find the evidence.', 'where the evidence is.'),
      },
      { action: 'retire', base_version: 1, rule: numbered },
      adding(
        {
          applies: 'Guides and references',
          kind: 'product',
          title: 'Explain current behavior in the relevant guide',
          why: 'A reader wants what holds now, not the order it was decided in.',
          wording:
            'Explain current behavior in the guide a reader would open for it, and update it in place. Keep the history with the work.',
        },
        { replaces: numbered },
      ),
    ],
  );
  const moved = await task('Move the numbered decisions into the guides');
  const { guidance_number, text } = await agent.taskGuidance({ id: moved });
  await agent.checkTask({ guidance_number, id: moved, session: WRITER, text });
  await agent.start({ id: moved });
  await operator.done({ id: moved });
  const redirects = await task('Point old decision links at the guides');
  await agent.guidanceFollowUps({ follow_ups: [moved, redirects], id: settled.id });
  await approve(await check(settled.id), 'Link the old numbers from the guides that took over.');

  at(24 * 4);
  const declined = await open(
    'Alerts repeat until answered',
    'Two requests went unseen for a day.',
    [
      {
        action: 'reword',
        base_version: 1,
        rule: stepping,
        wording: STEP_AWAY.replace(
          'should be easy to find after a missed alert.',
          'repeats its alert every hour until it is answered.',
        ),
      },
      adding({
        applies: 'Push notifications',
        kind: 'product',
        title: 'An alert repeats until it is answered',
        why: 'A missed alert is a stopped agent.',
        wording: 'Send an alert again every hour while its request is open.',
      }),
    ],
  );
  at(24 * 3);
  await operator.guidanceDecline({
    id: declined.id,
    reason:
      'The inbox is still changing. I’d rather settle this after it has been in use for a while.',
    revision: declined.revision,
  });

  at(6);
  const twoRewords = await open(
    'Only a host owns a board’s store',
    'Running a board without a host meant every rule had to hold in two places. The CLI becomes a client, and the host is the one owner.',
    [
      { action: 'reword', base_version: 1, rule: board, wording: ONE_OWNER },
      {
        action: 'reword',
        base_version: 1,
        rule: next,
        wording: NEXT_STEP.replace(
          'The board should be useful locally. Bringing it to more devices through a host should preserve what every reference and action means.',
          'A reference or an action should mean the same thing in every client and on every device that reaches the board.',
        ),
      },
    ],
  );
  await agent.guidanceFollowUps({
    follow_ups: [
      await task('Stop unpaired CLIs from opening a board of their own'),
      await task('Bridge mimir mcp to the paired host’s tools'),
    ],
    id: twoRewords.id,
  });
  await check(twoRewords.id, {
    findings: ['The wording names PostgreSQL alone, so the CLI could still open SQLite.'],
  });
  at(5);
  await save(twoRewords, board, {
    wording: ONE_OWNER.replace('opens PostgreSQL', 'opens SQLite or PostgreSQL'),
  });
  await agent.guidanceAnswer({
    answer: 'fixed',
    check: 1,
    finding: 1,
    id: twoRewords.id,
    reason: 'The wording now names both.',
    session: WRITER,
  });
  at(4);
  await check(twoRewords.id);

  at(5);
  const addAndRetire = await open(
    'Reading an entry never changes the work',
    'The inbox now keeps its own marks for every record that needs you, so the old rule about briefs is too narrow.',
    [
      adding(
        {
          applies: 'The inbox and every read mark',
          kind: 'architecture',
          title: 'Attention marks never change work state',
          why: 'The operator can clear an alert without telling an agent the work moved.',
          wording:
            'Reading or dismissing an inbox entry never changes the work behind it: no status, no history, no update time.\n\nOne read mark lives on a record. A brief keeps its own, and reading its entry sets both.',
        },
        { replaces: readMark },
      ),
      { action: 'retire', base_version: 1, rule: readMark },
    ],
  );
  const seed = await operator.seedCreate({
    kind: 'idea',
    project: key,
    title: 'Should an archived task keep its entry?',
  });
  await agent.guidanceFollowUps({ follow_ups: [seed.id], id: addAndRetire.id });
  at(3);
  await check(addAndRetire.id, {
    cases: [
      {
        as_intended: true,
        case: 'The operator opens a brief from its entry',
        reading: 'The brief and its entry are both marked read.',
      },
      {
        as_intended: true,
        case: 'The operator dismisses a blocked task’s entry',
        reading: 'The task stays blocked and keeps its history.',
      },
    ],
  });

  at(3);
  const needsCheck = await open(
    'Say what a free task still needs',
    'Agents started tasks that were free but not clear.',
    [
      {
        action: 'reword',
        base_version: 1,
        rule: truth,
        wording: TRUTH.replace(
          'A task can be free to start and still need clarification.',
          'A task can be free to start and still need clarification, so say both.',
        ),
      },
    ],
  );

  at(22);
  const beingChecked = await open(
    'A failed message never hides the result',
    'A push failed, and the page read as if the write had.',
    [
      {
        action: 'reword',
        base_version: 1,
        rule: together,
        wording: TOGETHER.replace(
          'Keep the committed result visible and usable.',
          'Show the committed result, and say separately that the message failed.',
        ),
      },
    ],
  );
  await startCheck(beingChecked.id);

  at(4);
  const gaps = await open(
    'What an agent run may reach',
    'A run read another project’s board through a link.',
    [
      {
        action: 'reword',
        base_version: 1,
        rule: authority,
        wording: `${AUTHORITY}\n- A run may read only the project it was started for.`,
      },
      adding({
        applies: 'Agent runs',
        kind: 'product',
        title: 'Say what a run could not read',
        why: 'A silent gap reads as an answer.',
        wording: 'When a run follows a link it may not open, its answer names the link.',
      }),
    ],
  );
  await check(gaps.id, {
    cases: [
      {
        as_intended: false,
        case: 'A run follows a seed to the board it was filed from',
        reading: 'Refused, though the link gives the context the run needs.',
      },
      {
        as_intended: true,
        case: 'A run opens an artifact in its own project',
        reading: 'Allowed.',
      },
    ],
    findings: [
      '“Only the project it was started for” would also stop a run from reading a seed’s title.',
      'Neither rule says what a run does when the link is its only instruction.',
      'The list mixes what holds for people with what holds for runs.',
    ],
  });
  await agent.guidanceAnswer({
    answer: 'left_open',
    check: 1,
    finding: 3,
    id: gaps.id,
    reason: 'Both groups read this rule, so it stays one list.',
    session: WRITER,
  });

  at(8);
  const changed = await open(
    'A provisional answer says what it unblocks',
    'Answers arrived without the work that waited on them.',
    [
      {
        action: 'reword',
        base_version: 1,
        rule: stepping,
        wording: STEP_AWAY.replace(
          'keep going. When work must wait, show what the answer will unblock.',
          'keep going. When work must wait, the agent stops and shows what the answer will unblock.',
        ),
      },
    ],
  );
  await check(changed.id);
  at(2);
  await save(changed, stepping, {
    wording: STEP_AWAY.replace(
      'keep going. When work must wait, show what the answer will unblock.',
      'keep going. When work must wait, the agent parks and shows what the answer will unblock.',
    ),
  });

  at(9);
  const sentBack = await open(
    'A task carries its own evidence',
    'Reviewers kept asking for the run that failed.',
    [
      {
        action: 'reword',
        base_version: 2,
        rule: joining,
        wording: JOIN.replace('where to find the evidence.', 'where the evidence is.').replace(
          'Link to the full investigation.',
          'Attach the full investigation.',
        ),
      },
    ],
  );
  await agent.guidanceFollowUps({
    follow_ups: [await task('Attach a failing run from the CLI')],
    id: sentBack.id,
  });
  const ruled = await check(sentBack.id);
  at(1);
  await operator.guidanceSendBack({
    id: sentBack.id,
    reason: 'Say what happens to an investigation too large to attach.',
    revision: ruled.revision,
  });

  at(0);
  return {
    approved: settled.id,
    awaitingAddAndRetire: addAndRetire.id,
    awaitingTwoRewords: twoRewords.id,
    beingChecked: beingChecked.id,
    changedSinceCheck: changed.id,
    declined: declined.id,
    gapsToAnswer: gaps.id,
    needsCheck: needsCheck.id,
    retiredRule: numbered,
    ruleWithHistory: joining,
    sentBack: sentBack.id,
  };
}
