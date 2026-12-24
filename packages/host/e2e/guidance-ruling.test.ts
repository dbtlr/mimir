import { VERSION } from '@mimir/cli/src/version.ts';
import { RemoteEngine } from '@mimir/wire/client';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { z } from 'zod';

import { atRest, recordPath, setTextSize, shot, sideways } from './helpers';
import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * The whole errand of a guidance change, over the real host: the operator
 * drafts, answers, and rules in the browser, and an agent checks through an MCP
 * client of its own, holding a write grant. Then what happens to a ruling
 * when the change moves while it is being read. The screens' own rules are
 * guidance-change's and src/test/guidance-walkthrough.test.tsx's.
 */

test.use({ actionTimeout: 15_000 });

/** Where screenshots go when a run asks for them; nothing is written otherwise. */
const SHOTS = process.env.GUIDANCE_SHOTS;

const SIZES = [
  { colorScheme: 'light', height: 844, name: 'phone', width: 390 },
  { colorScheme: 'dark', height: 860, name: 'desktop', width: 1280 },
] as const;

const V1 =
  'Each store has one owner, either a local installation or a host. It opens the store alone.';
const NAMES_ONE =
  'Each store has one owner, the host that runs it. Only the host opens PostgreSQL.';
const NAMES_BOTH = NAMES_ONE.replace('PostgreSQL', 'SQLite or PostgreSQL');
const LATE = NAMES_BOTH.replace('Only the host opens', 'Any client opens');

const answerSchema = z.object({
  content: z.tuple([z.object({ text: z.string(), type: z.literal('text') })]),
  isError: z.boolean().optional(),
});

/** One agent: an MCP client of its own on the host's endpoint, and the session it names. */
type Agent = {
  /** Calls the guidance tool, or a read, and answers its text; a refusal throws it. */
  call: (tool: string, input: Record<string, unknown>) => Promise<string>;
  close: () => Promise<void>;
  session: string;
};

async function agent(fixture: PwaFixture, token: string, session: string): Promise<Agent> {
  const client = new Client({ name: session, version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL('/mcp', fixture.origin), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    }),
  );
  return {
    call: async (tool, input) => {
      const answer = answerSchema.parse(await client.callTool({ arguments: input, name: tool }));
      if (answer.isError === true) {
        throw new Error(answer.content[0].text);
      }
      return answer.content[0].text;
    },
    close: () => client.close(),
    session,
  };
}

type Cast = { checker: Agent; key: string; token: string; writer: Agent };

/** A project with one rule in force, a write grant on it, and two agents that hold the grant. */
async function cast(fixture: PwaFixture, key: string): Promise<Cast & { rule: string }> {
  await fixture.create({ key, name: `Rulings ${key}`, type: 'project' });
  const printed = await fixture.grants(
    ...(['grant', `${key.toLowerCase()}-agents`, '--access', 'write'] as const),
    '--project',
    key,
    '--format',
    'json',
  );
  const { token } = z.object({ token: z.string() }).parse(JSON.parse(printed));
  const writer = await agent(fixture, token, 'writer');
  const checker = await agent(fixture, token, 'checker');
  const first = await writer.call('guidance', {
    action: 'open',
    drafts: [
      {
        action: 'add',
        applies_to: 'Every client and store',
        kind: 'architecture',
        title: 'One owner for each store',
        why: 'Two owners disagree.',
        wording: V1,
      },
    ],
    project: key,
    reason: 'The first rule.',
    session: writer.session,
    title: 'The first rule',
  });
  const id = changeIn(first);
  await check({ checker }, id);
  await fixture.approveChange(id);
  const rule = /^([A-Z]+-g\d+) · /mu.exec(first)?.[1] ?? '';
  return { checker, key, rule, token, writer };
}

const changeIn = (text: string): string => /^([A-Z]+-c\d+) · /mu.exec(text)?.[1] ?? '';

/** The agent's session drafts new wording for the rule in a change of its own. */
async function reword({ key, rule, writer }: Cast & { rule: string }, title: string) {
  return changeIn(
    await writer.call('guidance', {
      action: 'open',
      drafts: [{ action: 'reword', base_version: 1, rule, wording: NAMES_ONE }],
      project: key,
      reason: 'The CLI becomes a client, and the host is the one owner.',
      session: writer.session,
      title,
    }),
  );
}

const start = async ({ checker }: Pick<Cast, 'checker'>, id: string): Promise<number> => {
  const text = await checker.call('guidance', {
    action: 'start_check',
    id,
    session: checker.session,
  });
  return Number(/check (\d+)/u.exec(text)?.[1]);
};

const finish = (
  { checker }: Pick<Cast, 'checker'>,
  id: string,
  number: number,
  findings: string[] = [],
) =>
  checker.call('guidance', {
    action: 'finish_check',
    cases: [
      {
        as_intended: findings.length === 0,
        case: 'The CLI runs on a laptop with no host paired',
        reading: findings.length === 0 ? 'It refuses.' : 'It could still open SQLite.',
      },
    ],
    check: number,
    findings,
    id,
    session: checker.session,
  });

async function check(who: Pick<Cast, 'checker'>, id: string, findings: string[] = []) {
  await finish(who, id, await start(who, id), findings);
}

/** The writer saves new wording over the draft its change holds. */
async function save({ writer }: Cast, id: string, rule: string, wording: string) {
  const edit = Number(/ · edit (\d+)$/mu.exec(await writer.call('get', { id }))?.[1]);
  await writer.call('guidance', {
    action: 'draft',
    draft: { edit, rule, wording },
    id,
    session: writer.session,
  });
}

/** Runs the page's next poll now. The jump leaves a sheet's closing slide unfinished, so no sheet follows it. */
const poll = (page: Page) => page.clock.fastForward(10_001);

async function openChange(page: Page, fixture: PwaFixture, id: string) {
  await page.clock.install();
  await page.goto(`${fixture.origin}${recordPath(id)}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
}

/**
 * Types new wording into the edit sheet the control opens, with the reason when
 * it is asked for, and saves. A rule with a draft is retitled once the sheet has
 * read it, so nothing is typed over the copy the page kept from before.
 */
async function editWording(page: Page, opener: string, wording: string, reason?: string) {
  await page.getByRole('button', { exact: true, name: opener }).click();
  const title = reason === undefined ? 'Edit the draft' : 'Edit wording';
  const sheet = page.getByRole('dialog', { exact: true, name: title });
  await atRest(sheet);
  await sheet.getByRole('textbox', { name: 'Wording' }).fill(wording);
  if (reason !== undefined) {
    await sheet.getByRole('textbox', { name: 'Why it’s changing' }).fill(reason);
  }
  await sheet.getByRole('button', { name: 'Save draft' }).click();
  await expect(sheet).toHaveCount(0);
}

/** Reloads until the page has read the change again: it shows the copy it kept for its first five seconds. */
const reloadUntil = (page: Page, shown: Locator) =>
  expect(async () => {
    await page.reload();
    await expect(shown).toBeVisible({ timeout: 1500 });
  }).toPass();

/** Opens the walkthrough from the page and reads to its last step with the keyboard. */
async function readToTheCall(page: Page) {
  await page.getByRole('link', { name: 'Review the rule' }).focus();
  await page.keyboard.press('Enter');
  const walk = page.getByRole('dialog');
  const rule = walk.getByRole('region', { name: 'One owner for each store' });
  await expect(rule.getByRole('heading', { name: 'One owner for each store' })).toBeFocused();
  await walk.getByRole('button', { name: 'Go to the check' }).focus();
  await page.keyboard.press('Enter');
  await expect(walk.getByRole('heading', { name: 'What the check found' })).toBeFocused();
  await walk.getByRole('button', { name: 'Go to your call' }).focus();
  await page.keyboard.press('Enter');
  await expect(walk.getByRole('heading', { name: 'Approve the rule?' })).toBeFocused();
  return walk;
}

for (const { colorScheme, height, name, width } of SIZES) {
  const at = name === 'phone' ? 'P' : 'D';

  test(`on a ${name}, a draft saved in the console is checked by an agent, ruled on, and in force`, async ({
    page,
    pwaFixture: fixture,
  }) => {
    const who = await cast(fixture, `GRL${at}`);
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.setViewportSize({ height, width });
    await page.goto(`${fixture.origin}${recordPath(who.rule)}`);
    await editWording(page, 'Edit wording', NAMES_ONE, 'The host is the one owner.');
    await page.getByRole('button', { name: 'Open the change' }).click();
    await expect(page).toHaveURL(/\/c2$/u);
    const id = `${who.key}-c2`;
    const main = page.getByRole('main');
    await expect(main.getByRole('region', { name: 'Get this checked' })).toBeVisible();

    const number = await start(who, id);
    await reloadUntil(page, main.getByRole('region', { name: 'An agent is checking this' }));
    await finish(who, id, number, ['It names PostgreSQL alone.']);
    const answer = main.getByRole('button', { name: 'Answer the gap' });
    await reloadUntil(page, answer);
    await answer.click();
    await expect(main.getByRole('region', { name: 'One gap to answer' })).toContainText(
      'It names PostgreSQL alone.',
    );
    await shot(page, SHOTS, `${name}-one-gap`);

    await editWording(page, 'Edit the wording', NAMES_BOTH);
    const fixed = main.getByRole('button', { name: /^Mark it fixed/u });
    await expect(fixed).toBeVisible();
    await shot(page, SHOTS, `${name}-after-an-edit`);
    await fixed.click();
    await expect(main.getByText('One gap, now fixed')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send for a new check' })).toBeVisible();

    // From here the page is left open, and its own polling brings the news.
    await page.clock.install();
    await page.reload();
    const held = page.getByRole('tab', { name: 'Check' });
    await held.focus();
    await check(who, id);
    await poll(page);
    await expect(page.getByText('Now: Your call.')).toHaveAttribute('role', 'status');
    await expect(held).toBeFocused();

    // The grant that drafted and checked it cannot rule on it, by the tool or past it.
    await expect(
      who.checker.call('guidance', { action: 'approve', id, revision: 2, settled_checks: 2 }),
    ).rejects.toThrow(/approve/u);
    const past = new RemoteEngine({
      headers: { authorization: `Bearer ${who.token}` },
      url: `${fixture.origin}/trpc`,
      version: VERSION,
    });
    await expect(past.guidanceApprove({ id, revision: 2, settled_checks: 2 })).rejects.toThrow(
      /unauthori[sz]ed/iu,
    );
    expect(await who.checker.call('get', { id })).toContain("awaits the operator's ruling");

    const walk = await readToTheCall(page);
    await walk.getByRole('textbox').fill('Tell the CLI team.');
    await walk.getByRole('button', { exact: true, name: 'Approve' }).click();
    const done = walk.getByRole('heading', { name: 'The rule is in force' });
    await expect(done).toBeFocused();
    await shot(page, SHOTS, `${name}-approved`);
    const read = await who.writer.call('get', { id: who.rule });
    expect(read).toContain('v2');
    expect(read).toContain(NAMES_BOTH);
    expect(await who.writer.call('get', { id })).toContain('Tell the CLI team.');
    await walk.getByRole('link', { name: 'Back to guidance' }).click();
    await expect(page).toHaveURL(`${fixture.origin}/p/${who.key}/guidance`);
    await Promise.all([who.writer.close(), who.checker.close()]);
  });

  test(`on a ${name}, wording that moved while it was read is not approved, and neither is it twice`, async ({
    page,
    pwaFixture: fixture,
  }) => {
    const who = await cast(fixture, `GM${at}`);
    const id = await reword(who, 'Only a host owns a store');
    await check(who, id);
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.setViewportSize({ height, width });
    await setTextSize(page, name === 'phone' ? 16 : 32);
    await openChange(page, fixture, id);
    const walk = await readToTheCall(page);
    await walk.getByRole('textbox').fill('Tell the CLI team.');

    // The page has not read the edit yet: the host refuses, and the refusal shows what moved.
    await save(who, id, who.rule, LATE.replace('SQLite or PostgreSQL', 'PostgreSQL'));
    await walk.getByRole('button', { exact: true, name: 'Approve' }).click();
    await expect(walk.getByRole('alert')).toContainText(
      'Nothing was approved. Three words changed while you were reading, so it needs a new check.',
    );
    await expect(walk.getByRole('heading', { name: 'One owner for each store' })).toBeFocused();
    await expect(walk.locator('[data-mark="late"]')).toContainText('Any client');
    await expect(walk.getByRole('region', { name: /^You read/u })).toContainText('Only the host');
    await expect(walk.getByText('Tell the CLI team.')).toBeVisible();
    await shot(page, SHOTS, `${name}-refused`);
    await expect(walk.getByRole('navigation', { name: 'Steps' })).toHaveCount(0);
    expect(
      await walk.evaluate((layer) => layer.scrollWidth - layer.clientWidth),
      'the layer scrolls sideways',
    ).toBe(0);
    expect(await who.writer.call('get', { id: who.rule })).toContain(V1);

    await walk.getByRole('button', { name: 'Send for a new check' }).click();
    await expect(page.getByRole('textbox', { name: 'Message to the agent' })).toBeFocused();
    await expect(page).toHaveURL(`${fixture.origin}${recordPath(id)}`);
    await shot(page, SHOTS, `${name}-changed-after-its-check`);
    expect(await sideways(page)).toBe(0);

    // Checked again, opened again, and this time approved from elsewhere while it is read.
    await check(who, id);
    await poll(page);
    const again = await readToTheCall(page);
    await fixture.approveChange(id);
    await poll(page);
    await expect(again.getByRole('heading', { name: 'The rule is in force' })).toBeFocused();
    await expect(again.getByText('It was approved while you were reading.')).toBeVisible();
    await shot(page, SHOTS, `${name}-approved-elsewhere`);
    await expect(again.getByRole('button', { name: 'Approve' })).toHaveCount(0);
    await Promise.all([who.writer.close(), who.checker.close()]);
  });
}
