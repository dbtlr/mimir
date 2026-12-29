import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';

import { VERSION } from '@mimir/cli/src/version.ts';
import { MIN_CLIENT } from '@mimir/contract';
import type { ConsoleInput, ConsoleOutput, EngineInput, EngineOutput } from '@mimir/contract';
import { RemoteEngine } from '@mimir/wire/client';

import { assertPrecache } from '../scripts/assert-precache';
import { runHostCli } from '../scripts/host-cli';
import { pairFixtureDevice } from '../scripts/pairing-client';
import { seedGuidanceConsole } from './guidance-board';
import type { GuidanceBoard } from './guidance-board';
import { seedTaskCheckBoard } from './task-check-board';
import type { TaskCheckBoard } from './task-check-board';

export const HOST_ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The two builds' versions, prereleases of the source build's own version so
 * they stay inside the host's version window as the cycle moves.
 */
export const BUILD_A_VERSION = `${VERSION}.1`;
export const BUILD_B_VERSION = `${VERSION}.2`;

/** The project the fixture's host holds, so a cached read has something to show. */
export const FIXTURE_PROJECT = { key: 'PWA', name: 'Offline-ready operator project' };

const CONTENT_TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
};

/** The routes the host answers itself rather than the app shell. */
const SERVER_ROUTE = /^\/(api|trpc|mcp|_serverFn|auth\/pairing)(\/|$)/;

/** Request headers the proxy does not forward: the host checks them against its own origin. */
const UNFORWARDED = new Set(['connection', 'host', 'origin', 'referer']);

function extension(path: string): string {
  const dot = path.lastIndexOf('.');
  return dot === -1 ? '' : path.slice(dot);
}

/** Build the console, then copy its public files (and, for `host`, the whole server) out. */
async function build(root: string, version: string, host?: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn('bun', [resolvePath(HOST_ROOT, 'node_modules/vite/bin/vite.js'), 'build'], {
      cwd: HOST_ROOT,
      env: { ...process.env, MIMIR_BUILD_VERSION: version },
      stdio: 'inherit',
    });
    child.once('error', reject);
    child.once('exit', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`PWA fixture ${version} build exited ${String(code)}`));
      }
    });
  });
  await cp(resolvePath(HOST_ROOT, '.output/public'), root, { recursive: true });
  if (host !== undefined) {
    await cp(resolvePath(HOST_ROOT, '.output'), host, { recursive: true });
  }
  await assertPrecache(root);
}

/** A loopback port nothing is listening on. */
export async function freePort(): Promise<number> {
  const probe = createNetServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const address = probe.address();
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  if (address === null || typeof address === 'string') {
    throw new Error('no free loopback port');
  }
  return address.port;
}

/** A request's body as text: every server route the console calls carries JSON. */
async function bodyOf(request: IncomingMessage): Promise<string | undefined> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  return chunks.length === 0 ? undefined : Buffer.concat(chunks).toString('utf8');
}

/**
 * Two console builds served from one origin, the way an upgraded host serves
 * its new build to a tab still running the old one. The app shell and assets
 * come from whichever build is current. The server routes (`/api`, `/trpc`,
 * `/mcp`, and the server functions) reach a real host built from build A, over a
 * scratch store holding {@link FIXTURE_PROJECT}. `/health` is answered here,
 * so a case can report a host version that differs from the bundle's.
 */
export class PwaFixture {
  readonly buildA: string;
  readonly buildB: string;
  origin = '';
  private hostOnline = true;
  private losesAnswer = false;
  private healthVersion: string;
  private host: ChildProcess | undefined;
  private readonly hostLines: string[] = [];
  private hostOrigin = '';
  private hostEnv: NodeJS.ProcessEnv = {};
  private token = '';
  private storeFile = '';
  private root: string;
  private readonly server: Server;
  private readonly temporaryRoot: string;

  private constructor(temporaryRoot: string, buildA: string, buildB: string) {
    this.temporaryRoot = temporaryRoot;
    this.buildA = buildA;
    this.buildB = buildB;
    this.root = buildA;
    this.healthVersion = BUILD_A_VERSION;
    this.server = createServer(async (request, response) => {
      try {
        await this.respond(request, response);
      } catch (error) {
        response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
        response.end(error instanceof Error ? error.message : String(error));
      }
    });
  }

  static async create(): Promise<PwaFixture> {
    const temporaryRoot = await mkdtemp(resolvePath(tmpdir(), 'mimir-pwa-'));
    const buildA = resolvePath(temporaryRoot, 'build-a');
    const buildB = resolvePath(temporaryRoot, 'build-b');
    const hostA = resolvePath(temporaryRoot, 'host-a');
    let fixture: PwaFixture | undefined;
    try {
      await build(buildA, BUILD_A_VERSION, hostA);
      await build(buildB, BUILD_B_VERSION);
      fixture = new PwaFixture(temporaryRoot, buildA, buildB);
      await fixture.startHost(hostA);
      await fixture.start();
      return fixture;
    } catch (error) {
      fixture?.stopHost();
      await rm(temporaryRoot, { force: true, recursive: true });
      throw error;
    }
  }

  async close(): Promise<void> {
    this.server.closeAllConnections();
    this.server.close();
    this.server.unref();
    this.stopHost();
    await rm(this.temporaryRoot, { force: true, recursive: true });
  }

  setHostOnline(online: boolean): void {
    this.hostOnline = online;
  }

  /** The host takes the next write, and the connection breaks before its answer has arrived. */
  loseNextAnswer(): void {
    this.losesAnswer = true;
  }

  setHealthVersion(version: string): void {
    this.healthVersion = version;
  }

  useBuildB(): void {
    this.root = this.buildB;
    this.healthVersion = BUILD_B_VERSION;
  }

  /** Start build A's host over a scratch store and file the fixture project. */
  private async startHost(hostRoot: string): Promise<void> {
    const port = await freePort();
    const dataDirectory = resolvePath(this.temporaryRoot, 'data');
    await mkdir(dataDirectory, { recursive: true });
    this.storeFile = resolvePath(dataDirectory, 'store.sqlite');
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      MIMIR_DATA_DIR: dataDirectory,
      MIMIR_PORT: String(port),
      NITRO_HOST: '127.0.0.1',
      NITRO_PORT: String(port),
    };
    delete env.TSS_PRERENDERING;
    delete env.MIMIR_DATABASE_URL;
    delete env.MIMIR_DATABASE_URL_FILE;
    this.hostEnv = env;
    this.host = spawn('bun', [resolvePath(hostRoot, 'server/index.mjs')], {
      env,
      stdio: ['ignore', 'inherit', 'pipe'],
    });
    // The host logs to stderr; keep its lines for a case to read, and echo them.
    this.host.stderr?.setEncoding('utf8');
    this.host.stderr?.on('data', (chunk: string) => {
      process.stderr.write(chunk);
      this.hostLines.push(...chunk.split('\n').filter((line) => line !== ''));
    });
    this.hostOrigin = `http://127.0.0.1:${String(port)}`;
    await this.waitForHost();
    // The fixture approves as the operator would, with mimir-host over the host's store.
    this.token = await pairFixtureDevice(this.hostOrigin, 'PWA fixture', (code) =>
      runHostCli(['approve', code], env),
    );
    await this.create({ ...FIXTURE_PROJECT, type: 'project' });
  }

  /** What the host has logged to stderr so far, a line per entry. */
  hostLog(): readonly string[] {
    return [...this.hostLines];
  }

  /** Run `mimir-host kinds` over the host's store while it serves, as an operator does. */
  async kinds(...args: string[]): Promise<void> {
    await runHostCli(['kinds', ...args], this.hostEnv);
  }

  /** Run `mimir-host grant` or `revoke` over the host's store while it serves, as an operator does, and answer what it prints. */
  async grants(...args: ['grant' | 'revoke', ...string[]]): Promise<string> {
    return runHostCli(args, this.hostEnv);
  }

  /** The host's Engine, as the fixture's own client. */
  private engine(): RemoteEngine {
    return new RemoteEngine({
      headers: { authorization: `Bearer ${this.token}` },
      url: `${this.hostOrigin}/trpc`,
      // The fixture's own client, not a console build: it must sit inside the host's window.
      version: VERSION,
    });
  }

  /**
   * File a project whose guidance is in every state, and say which change is in
   * which. Two of them wait on the operator, so a suite calls `settleGuidance`
   * once it is done: other suites read the Needs you list.
   */
  async guidance(key: string, name: string): Promise<GuidanceBoard> {
    const engine = this.engine();
    return seedGuidanceConsole({ agent: engine, key, name, operator: engine });
  }

  /** File a project with one task in each way a task can stand against the rules, by its id. */
  async taskChecks(key: string, name: string): Promise<TaskCheckBoard> {
    const engine = this.engine();
    return seedTaskCheckBoard({ agent: engine, key, name, operator: engine });
  }

  /** How a task stands against the rules, as the host's Engine reads it now. */
  async standing(id: string): Promise<{ reason: string | null; state: string }> {
    const { check, state } = await this.engine().taskGuidance({ id });
    return { reason: check?.reason ?? null, state };
  }

  /** Check a task as it reads now, as another session does: with an exception from `except`, or relying on `relies_on`. */
  async check(
    id: string,
    { except, relies_on }: { except?: { reason: string; rule: string }; relies_on?: string[] },
  ): Promise<void> {
    const engine = this.engine();
    const { guidance_number, text } = await engine.taskGuidance({ id });
    const read = { guidance_number, id, relies_on, session: 'elsewhere', text };
    await (except === undefined
      ? engine.checkTask(read)
      : engine.exceptTask({ ...read, departs_from: [except.rule], reason: except.reason }));
  }

  /** Edit a task's title or description, as another session does. */
  async edit(id: string, fields: { description?: string; title?: string }): Promise<void> {
    await this.engine().update({ id, ...fields });
  }

  /** Put a new rule in force through a checked change, and answer its id. */
  async settleRule(project: string, title: string): Promise<string> {
    const engine = this.engine();
    const draft = {
      action: 'add' as const,
      applies_to: 'Every client',
      kind: 'product' as const,
      title,
      why: 'A suite needs it.',
      wording: 'Say which host a board is on.',
    };
    const { drafts, id } = await engine.guidanceOpen({
      drafts: [draft],
      project,
      reason: 'A suite needs it.',
      session: 'suite-writer',
      title: `Add: ${title}`.slice(0, 60),
    });
    const session = 'suite-check';
    await engine.guidanceStartCheck({ id, session });
    const { revision, settled_checks } = await engine.guidanceFinishCheck({
      cases: [{ as_intended: true, case: 'A client opens a board', reading: 'It names the host.' }],
      check: 1,
      findings: [],
      id,
      session,
    });
    await engine.guidanceApprove({ id, revision, settled_checks });
    return drafts[0]?.rule ?? '';
  }

  /** Save over the draft an open change holds of a rule, as an agent on another machine does. */
  async redraft(rule: string, wording: string): Promise<void> {
    const engine = this.engine();
    const { draft, held_by } = await engine.getGuidanceRule({ draft: true, id: rule });
    if (draft == null || held_by === null) {
      throw new Error(`no open change holds ${rule}`);
    }
    await engine.guidanceDraft({
      draft: { edit: draft.edit, rule, wording },
      id: held_by,
      session: 'another-agent',
    });
  }

  /** The wording an open change holds for a rule, as the host's Engine reads it now. */
  async drafted(rule: string): Promise<string | null> {
    return (await this.engine().getGuidanceRule({ draft: true, id: rule })).draft?.wording ?? null;
  }

  /** Approve a guidance change as it stands, as the operator does from their own CLI. */
  async approveChange(id: string): Promise<void> {
    const engine = this.engine();
    const { revision, settled_checks } = await engine.getGuidanceChange({ id });
    await engine.guidanceApprove({ id, revision, settled_checks });
  }

  /** Take what still waits on the operator in a guidance board off the Needs you list, by declining it. */
  async settleGuidance(key: string): Promise<void> {
    const engine = this.engine();
    for (const { id, revision, state } of await engine.guidanceChanges({ project: key })) {
      if (state === 'awaiting_operator') {
        await engine.guidanceDecline({ id, reason: 'The suite is done with it.', revision });
      }
    }
  }

  /** A project's workflow settings, as the host's Engine reads them now for a paired device. */
  async workflow(project: string): Promise<EngineOutput<'workflow'>> {
    return this.engine().workflow({ project });
  }

  /** Try to save workflow settings as a paired device, which the host must refuse. */
  async saveWorkflowAsDevice(input: ConsoleInput<'saveWorkflow'>): Promise<void> {
    await this.engine().console.saveWorkflow(input);
  }

  /** File a record on the host through its Engine, and answer its id. */
  async create(input: EngineInput<'create'>): Promise<{ id: string }> {
    const created = await this.engine().create(input);
    return { id: created.id };
  }

  /** File a seed on the host through its Engine, and answer its id. */
  async seed(input: EngineInput<'seedCreate'>): Promise<{ id: string }> {
    const created = await this.engine().seedCreate(input);
    return { id: created.id };
  }

  /** Park a seed, so a Seeds list holds more than one lane. */
  async seedPark(id: string): Promise<void> {
    await this.engine().seedPark({ id });
  }

  /** Promote a seed under `parent`, and answer the task it became. */
  async seedPromote(id: string, parent: string): Promise<string> {
    const promoted = await this.engine().seedPromote({ id, parent });
    return promoted.spawnedId;
  }

  /** Edit a seed through the host's Engine, as another session does. */
  async seedUpdate(input: EngineInput<'seedUpdate'>): Promise<void> {
    await this.engine().seedUpdate(input);
  }

  /** A seed's title and description, as the host's Engine reads them now. */
  async seedText(id: string): Promise<{ description: string | null; title: string }> {
    const { description, title } = await this.engine().getSeed({ content: true, id });
    return { description: description ?? null, title };
  }

  /** Freeze a document on the host as an artifact, and answer its id. */
  async attach(input: EngineInput<'attach'>): Promise<{ id: string }> {
    const attached = await this.engine().attach(input);
    return { id: attached.id };
  }

  /** Agree a delivery on a phase with its member tasks, and answer its id. */
  async delivery(input: EngineInput<'deliveryCreate'>): Promise<{ id: string }> {
    const created = await this.engine().deliveryCreate(input);
    return { id: created.id };
  }

  /** Stop a delivery on you or on others; one on you shows on the Needs you list. */
  async stopDelivery(input: EngineInput<'deliveryBlock'>): Promise<void> {
    await this.engine().deliveryBlock(input);
  }

  /** Lift a delivery's stop, so a suite that needed it leaves the shared host as it found it. */
  async resumeDelivery(id: string): Promise<void> {
    await this.engine().deliveryUnblock({ id });
  }

  /** Take a delivery to its milestone, where its decisions stay in the inbox until settled. */
  async milestone(id: string): Promise<void> {
    await this.engine().deliveryStart({ id });
    await this.engine().deliverySubmit({ id });
  }

  /** Record a provisional decision, so a decisions walkthrough has a step to show, and answer its id. */
  async decide(input: EngineInput<'decide'>): Promise<{ id: string }> {
    const decided = await this.engine().decide(input);
    return { id: decided.id };
  }

  /** Confirm a decision, so a suite that filed it leaves nothing waiting on the shared host. */
  async confirm(id: string): Promise<void> {
    await this.engine().confirm({ id });
  }

  /** Move a task through one verb on the host's Engine, so a list holds more than one status. */
  async move(
    verb: 'start' | 'submit' | 'stage' | 'park' | 'done' | 'abandon',
    id: string,
  ): Promise<void> {
    await this.engine()[verb]({ id });
  }

  /** Send a task under review back to work, with what to change. */
  async sendBack(id: string, reason: string): Promise<void> {
    await this.engine().return({ id, reason });
  }

  /** Start tasks and carry them to review, or on to `staged`. */
  async accept(ids: readonly string[], to: 'under_review' | 'staged'): Promise<void> {
    for (const id of ids) {
      // oxlint-disable-next-line no-await-in-loop -- each verb follows the one before it
      await this.move('start', id);
      // oxlint-disable-next-line no-await-in-loop
      await this.move('submit', id);
      if (to === 'staged') {
        // oxlint-disable-next-line no-await-in-loop
        await this.move('stage', id);
      }
    }
  }

  /** Land a delivery at its milestone, which finishes its staged tasks. */
  async land(id: string): Promise<void> {
    await this.engine().deliveryLand({ id });
  }

  /** Move a record under another parent, as another session does. */
  async reparent(id: string, to: string): Promise<void> {
    await this.engine().move({ id, to });
  }

  /** Add a note to a record, so its preview leads with that note. */
  async annotate(id: string, content: string): Promise<void> {
    await this.engine().annotate({ content, id });
  }

  /** Block a task on you, so it needs you and shows on the Needs you list. */
  async blockOnYou(id: string, reason: string): Promise<void> {
    await this.engine().block({ id, on: 'you', reason });
  }

  /** The records a project's inbox lists now, by id, as the host's Engine reads it. */
  async inbox(project: string): Promise<string[]> {
    return (await this.engine().inbox({ project })).map((row) => row.subject);
  }

  /** Lift a task's block, so a suite that needed it leaves the shared host as it found it. */
  async unblock(id: string): Promise<void> {
    await this.engine().unblock({ id });
  }

  /** Start a task with run handles (a branch, a worker), so its record shows a run. */
  async startWith(id: string, handles: Omit<EngineInput<'start'>, 'id'>): Promise<void> {
    await this.engine().start({ id, ...handles });
  }

  /**
   * Set a task's grooming state. `needs_answers` takes the questions as its
   * note, a line each, and puts a task that is todo and not on hold on the
   * Needs you list as a question.
   */
  async groom(id: string, state: 'groomed' | 'needs_answers', note?: string): Promise<void> {
    await this.engine().groom({ ids: [id], state, ...(note === undefined ? {} : { note }) });
  }

  /** Dismiss every entry the inbox lists, so a suite starts from an empty one whatever ran before it. */
  async clearInbox(): Promise<void> {
    const engine = this.engine();
    for (const row of await engine.inbox({})) {
      // oxlint-disable-next-line no-await-in-loop -- one write at a time on the shared store
      await engine.inboxDismiss({ id: row.decisions?.[0] ?? row.subject });
    }
  }

  /** A record's status word, as the host's Engine reads it now. */
  async status(id: string): Promise<string> {
    return (await this.engine().getNode({ id })).status;
  }

  /** Declare that `id` depends on `on`, as a write from another page would. */
  async depend(id: string, on: string[]): Promise<void> {
    await this.engine().depend({ id, on });
  }

  /** The ids a task declares it depends on, as the host's Engine reads them now. */
  async dependsOn(id: string): Promise<string[]> {
    const node = await this.engine().getNode({ facets: ['deps'], id });
    return (node.deps?.dependsOn ?? []).map((ref) => ref.id);
  }

  /** A record's parent, title, description and grooming state (null for a container), as the host's Engine reads them now. */
  async record(id: string): Promise<{
    description: string | null;
    grooming: string | null;
    parent: string | null;
    title: string;
  }> {
    const { description, grooming, parent, title } = await this.engine().getNode({ id });
    return { description: description ?? null, grooming: grooming ?? null, parent, title };
  }

  /** Turn a project's workflow on without its page, for a suite about what follows. */
  async enableWorkflow(project: string): Promise<void> {
    const script = resolvePath(HOST_ROOT, 'e2e/enable-workflow.ts');
    await this.runBun([script, this.storeFile, project], 'turning the workflow on');
  }

  /** Where a task stands with its agreement, as the host's Engine reads it for a paired device. */
  async agreement(id: string): Promise<EngineOutput<'agreement'>> {
    return this.engine().agreement({ history: true, id });
  }

  /** Record an agreement as a paired device's agent does, over the tasks as they read now. */
  async agree(
    ids: readonly string[],
    terms: Omit<EngineInput<'recordAgreement'>, 'action' | 'members'>,
  ): Promise<void> {
    const engine = this.engine();
    const members = await Promise.all(
      ids.map(async (id) => ({ id, version: (await engine.agreement({ id })).version })),
    );
    await engine.recordAgreement({ action: 'approve', members, ...terms });
  }

  /** Read a task's pickup as a paired device, which can see where it stands and answer nothing. */
  async pickup(id: string): Promise<ConsoleOutput<'pickup'>> {
    return this.engine().console.pickup({ id });
  }

  /** Try to answer a pickup as a paired device, which the host must refuse. */
  async answerPickupAsDevice(input: ConsoleInput<'answerPickup'>): Promise<void> {
    await this.engine().console.answerPickup(input);
  }

  /** Reserve a task for a T3 thread, as a launch does once T3 has answered. */
  async queueFor(id: string, session: string, host: string): Promise<void> {
    await this.engine().queue({ harness: 't3', host, id, session });
  }

  /**
   * Write one statement straight into the host's store, as damage a host
   * could find there: the one way a case can make a read fault inside the host.
   */
  async damageStore(sql: string, ...params: string[]): Promise<void> {
    const script =
      "const { Database } = require('bun:sqlite');" +
      'const [file, sql, ...params] = process.argv.slice(1);' +
      'const db = new Database(file);' +
      'db.exec("PRAGMA busy_timeout = 5000");' +
      'db.query(sql).run(...params);' +
      'db.close();';
    await this.runBun(['-e', script, this.storeFile, sql, ...params], 'store damage');
  }

  /** Run Bun over the host's store: Node, which runs the suite, cannot open it. */
  private async runBun(args: readonly string[], what: string): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const child = spawn('bun', [...args], { stdio: 'inherit' });
      child.once('error', reject);
      child.once('exit', (code) => {
        if (code === 0) {
          resolve();
        } else {
          reject(new Error(`${what} exited ${String(code)}`));
        }
      });
    });
  }

  private async waitForHost(): Promise<void> {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      if (this.host?.exitCode !== null) {
        throw new Error('PWA fixture host exited before it answered');
      }
      try {
        if ((await fetch(`${this.hostOrigin}/health`)).ok) {
          return;
        }
      } catch {
        // not listening yet
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('PWA fixture host did not answer within 30s');
  }

  private stopHost(): void {
    this.host?.kill();
    this.host = undefined;
  }

  /** Forward a server-route request to the host and relay its answer. */
  private async proxy(request: IncomingMessage, url: URL, response: ServerResponse) {
    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers)) {
      if (!UNFORWARDED.has(name) && value !== undefined) {
        headers.set(name, Array.isArray(value) ? value.join(', ') : value);
      }
    }
    const method = request.method ?? 'GET';
    const answer = await fetch(`${this.hostOrigin}${url.pathname}${url.search}`, {
      body: method === 'GET' || method === 'HEAD' ? undefined : await bodyOf(request),
      headers,
      method,
    });
    const relayed: Record<string, string> = {};
    answer.headers.forEach((value, name) => {
      if (name !== 'content-encoding' && name !== 'content-length') {
        relayed[name] = value;
      }
    });
    response.writeHead(answer.status, relayed);
    if (this.losesAnswer && method === 'POST') {
      this.losesAnswer = false;
      // Past the headers, so the browser cannot take it for a stale connection and send it again.
      response.write('{', () => response.destroy());
      return;
    }
    response.end(Buffer.from(await answer.arrayBuffer()));
  }

  private async respond(request: IncomingMessage, response: ServerResponse) {
    const url = new URL(request.url ?? '/', this.origin);
    if (url.pathname === '/health') {
      response.writeHead(this.hostOnline ? 200 : 503, {
        'cache-control': 'no-store',
        'content-type': 'application/json; charset=utf-8',
      });
      response.end(
        this.hostOnline
          ? JSON.stringify({
              minClient: MIN_CLIENT,
              schema: 10,
              status: 'ok',
              version: this.healthVersion,
            })
          : 'offline',
      );
      return;
    }
    if (SERVER_ROUTE.test(url.pathname)) {
      if (!this.hostOnline) {
        response.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' });
        response.end('offline');
        return;
      }
      await this.proxy(request, url, response);
      return;
    }

    const requestPath =
      url.pathname === '/' ? '_shell.html' : decodeURIComponent(url.pathname.slice(1));
    let filePath = resolvePath(this.root, requestPath);
    if (!filePath.startsWith(`${this.root}/`)) {
      response.writeHead(404);
      response.end('not found');
      return;
    }
    let body: Buffer;
    try {
      body = await readFile(filePath);
    } catch {
      filePath = resolvePath(this.root, '_shell.html');
      body = await readFile(filePath);
    }
    const immutable = url.pathname.startsWith('/assets/');
    response.writeHead(200, {
      'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      'content-type': CONTENT_TYPES[extension(filePath)] ?? 'application/octet-stream',
    });
    response.end(body);
  }

  private async start(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    const address = this.server.address();
    if (address === null || typeof address === 'string') {
      throw new Error('fixture has no TCP port');
    }
    this.origin = `http://127.0.0.1:${String(address.port)}`;
  }
}

export async function precacheUrls(buildRoot: string): Promise<string[]> {
  return assertPrecache(buildRoot);
}
