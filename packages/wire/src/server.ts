import {
  consoleSchemas,
  engineSchemas,
  MimirError,
  MIN_CLIENT,
  parseEngineInput,
  UNIFORM_VERBS,
} from '@mimir/contract';
import type {
  ConsoleEngine,
  Engine,
  EngineMethods,
  EngineOutput,
  ErrorCode,
  UniformVerb,
} from '@mimir/contract';
import { describeFault, formatDiagnostic } from '@mimir/helpers';
import { getTRPCErrorShape, initTRPC, transformTRPCResponse, TRPCError } from '@trpc/server';
import type { TRPCMutationProcedure, TRPCQueryProcedure } from '@trpc/server';
import { fetchRequestHandler } from '@trpc/server/adapters/fetch';
import { parse } from 'semver';
import superjson from 'superjson';

import { versionWindow } from './version-window';

type VersionContext = { clientVersion: string | null; hostVersion: string };

const t = initTRPC.context<VersionContext>().create({
  errorFormatter({ shape, error }) {
    const cause = error.cause;
    const internal = error.code === 'INTERNAL_SERVER_ERROR' && !(cause instanceof MimirError);
    const data = {
      ...shape.data,
      hint: internal ? "run 'mimir-host doctor' inside the host container" : undefined,
      mimirError:
        cause instanceof MimirError
          ? { code: cause.code, hint: cause.hint, message: cause.message }
          : null,
    };
    delete data.stack;
    return {
      ...shape,
      data,
      message: internal ? 'the request did not complete' : shape.message,
    };
  },
  transformer: superjson,
});

const domainCodes = {
  conflict: 'CONFLICT',
  invariant: 'INTERNAL_SERVER_ERROR',
  not_found: 'NOT_FOUND',
  validation: 'BAD_REQUEST',
} as const satisfies Record<ErrorCode, string>;

const procedure = t.procedure
  .use(async ({ next }) => {
    const result = await next();
    if (!result.ok && result.error.cause instanceof MimirError) {
      const cause = result.error.cause;
      throw new TRPCError({ cause, code: domainCodes[cause.code], message: cause.message });
    }
    return result;
  })
  .use(({ ctx, next }) => {
    const refusal = versionRefusal(ctx);
    if (refusal) {
      throw refusal;
    }
    return next();
  });

function versionRefusal(ctx: VersionContext): MimirError | undefined {
  if (!ctx.clientVersion) {
    return new MimirError(
      'validation',
      'missing x-mimir-version header; client is outside the version window',
      'update this CLI',
    );
  }
  const verdict = versionWindow(ctx.clientVersion, ctx.hostVersion);
  if (verdict === 'malformed') {
    return new MimirError(
      'validation',
      'invalid x-mimir-version header; client is outside the version window',
      'update this CLI',
    );
  }
  if (verdict === 'below-minimum') {
    return new MimirError(
      'validation',
      `client ${ctx.clientVersion} is older than the minimum supported client ${MIN_CLIENT}`,
      'update this CLI',
    );
  }
  if (verdict === 'above-host') {
    return new MimirError(
      'validation',
      `client ${ctx.clientVersion} is newer than host ${ctx.hostVersion} by minor version`,
      'update the host first',
    );
  }
  return undefined;
}

export type EngineProcedures = {
  [K in keyof EngineMethods]: (typeof engineSchemas)[K]['kind'] extends 'query'
    ? TRPCQueryProcedure<{
        input: Parameters<Engine[K]>[0];
        output: Awaited<ReturnType<Engine[K]>>;
        meta: unknown;
      }>
    : TRPCMutationProcedure<{
        input: Parameters<Engine[K]>[0];
        output: Awaited<ReturnType<Engine[K]>>;
        meta: unknown;
      }>;
} & {
  console: {
    [K in keyof ConsoleEngine]: (typeof consoleSchemas)[K]['kind'] extends 'query'
      ? TRPCQueryProcedure<{
          input: Parameters<ConsoleEngine[K]>[0];
          output: Awaited<ReturnType<ConsoleEngine[K]>>;
          meta: unknown;
        }>
      : TRPCMutationProcedure<{
          input: Parameters<ConsoleEngine[K]>[0];
          output: Awaited<ReturnType<ConsoleEngine[K]>>;
          meta: unknown;
        }>;
  };
};

/** The uniform verbs' procedures, built from the same registry the schemas derive from. */
type UniformProcedures = Pick<EngineProcedures, UniformVerb>;

function uniformProcedures(engine: Engine): UniformProcedures {
  const entries = UNIFORM_VERBS.map((verb) => {
    const run = (input: unknown): Promise<EngineOutput<UniformVerb>> =>
      Reflect.apply(Reflect.get(engine, verb), engine, [input]);
    return [
      verb,
      procedure
        .input((value: unknown) => parseEngineInput(engineSchemas[verb].input, value))
        .output(engineSchemas[verb].output)
        .mutation(({ input }) => run(input)),
    ] as const;
  });
  // Built by iterating exactly UNIFORM_VERBS, so the table has every uniform procedure.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return Object.fromEntries(entries) as unknown as UniformProcedures;
}

/** The node writes' procedures (MMR-517): fourteen explicit ones plus the derived uniform verbs. */
function nodeWriteProcedures(engine: Engine) {
  return {
    ...uniformProcedures(engine),
    annotate: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.annotate.input, value))
      .output(engineSchemas.annotate.output)
      .mutation(({ input }) => engine.annotate(input)),
    attach: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.attach.input, value))
      .output(engineSchemas.attach.output)
      .mutation(({ input }) => engine.attach(input)),
    create: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.create.input, value))
      .output(engineSchemas.create.output)
      .mutation(({ input }) => engine.create(input)),
    createOutline: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.createOutline.input, value))
      .output(engineSchemas.createOutline.output)
      .mutation(({ input }) => engine.createOutline(input)),
    depend: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.depend.input, value))
      .output(engineSchemas.depend.output)
      .mutation(({ input }) => engine.depend(input)),
    groom: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.groom.input, value))
      .output(engineSchemas.groom.output)
      .mutation(({ input }) => engine.groom(input)),
    move: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.move.input, value))
      .output(engineSchemas.move.output)
      .mutation(({ input }) => engine.move(input)),
    reorder: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.reorder.input, value))
      .output(engineSchemas.reorder.output)
      .mutation(({ input }) => engine.reorder(input)),
    tag: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.tag.input, value))
      .output(engineSchemas.tag.output)
      .mutation(({ input }) => engine.tag(input)),
    undepend: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.undepend.input, value))
      .output(engineSchemas.undepend.output)
      .mutation(({ input }) => engine.undepend(input)),
    untag: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.untag.input, value))
      .output(engineSchemas.untag.output)
      .mutation(({ input }) => engine.untag(input)),
    update: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.update.input, value))
      .output(engineSchemas.update.output)
      .mutation(({ input }) => engine.update(input)),
    updateArtifact: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.updateArtifact.input, value))
      .output(engineSchemas.updateArtifact.output)
      .mutation(({ input }) => engine.updateArtifact(input)),
    updateProject: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.updateProject.input, value))
      .output(engineSchemas.updateProject.output)
      .mutation(({ input }) => engine.updateProject(input)),
  };
}

/** Adapt an Engine without giving the router access to a Store. */
export function createEngineRouter(engine: Engine) {
  const procedures = {
    agreement: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.agreement.input, value))
      .output(engineSchemas.agreement.output)
      .query(({ input }) => engine.agreement(input)),
    artifacts: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.artifacts.input, value))
      .output(engineSchemas.artifacts.output)
      .query(({ input }) => engine.artifacts(input)),
    checkTask: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.checkTask.input, value))
      .output(engineSchemas.checkTask.output)
      .mutation(({ input }) => engine.checkTask(input)),
    confirm: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.confirm.input, value))
      .output(engineSchemas.confirm.output)
      .mutation(({ input }) => engine.confirm(input)),
    console: t.router({
      answerPickup: procedure
        .input((value: unknown) => parseEngineInput(consoleSchemas.answerPickup.input, value))
        .output(consoleSchemas.answerPickup.output)
        .mutation(({ input }) => engine.console.answerPickup(input)),
      briefChanges: procedure
        .input((value: unknown) => parseEngineInput(consoleSchemas.briefChanges.input, value))
        .output(consoleSchemas.briefChanges.output)
        .query(({ input }) => engine.console.briefChanges(input)),
      briefRecords: procedure
        .input((value: unknown) => parseEngineInput(consoleSchemas.briefRecords.input, value))
        .output(consoleSchemas.briefRecords.output)
        .query(({ input }) => engine.console.briefRecords(input)),
      deliveryJournal: procedure
        .input((value: unknown) => parseEngineInput(consoleSchemas.deliveryJournal.input, value))
        .output(consoleSchemas.deliveryJournal.output)
        .query(({ input }) => engine.console.deliveryJournal(input)),
      deliveryPage: procedure
        .input((value: unknown) => parseEngineInput(consoleSchemas.deliveryPage.input, value))
        .output(consoleSchemas.deliveryPage.output)
        .query(({ input }) => engine.console.deliveryPage(input)),
      inbox: procedure
        .input((value: unknown) => parseEngineInput(consoleSchemas.inbox.input, value))
        .output(consoleSchemas.inbox.output)
        .mutation(({ input }) => engine.console.inbox(input)),
      nodeWork: procedure
        .input((value: unknown) => parseEngineInput(consoleSchemas.nodeWork.input, value))
        .output(consoleSchemas.nodeWork.output)
        .query(({ input }) => engine.console.nodeWork(input)),
      openTasks: procedure
        .input((value: unknown) => parseEngineInput(consoleSchemas.openTasks.input, value))
        .output(consoleSchemas.openTasks.output)
        .query(({ input }) => engine.console.openTasks(input)),
      overview: procedure
        .input((value: unknown) => parseEngineInput(consoleSchemas.overview.input, value))
        .output(consoleSchemas.overview.output)
        .query(({ input }) => engine.console.overview(input)),
      phaseDeliveries: procedure
        .input((value: unknown) => parseEngineInput(consoleSchemas.phaseDeliveries.input, value))
        .output(consoleSchemas.phaseDeliveries.output)
        .query(({ input }) => engine.console.phaseDeliveries(input)),
      pickup: procedure
        .input((value: unknown) => parseEngineInput(consoleSchemas.pickup.input, value))
        .output(consoleSchemas.pickup.output)
        .query(({ input }) => engine.console.pickup(input)),
      pickupReservation: procedure
        .input((value: unknown) => parseEngineInput(consoleSchemas.pickupReservation.input, value))
        .output(consoleSchemas.pickupReservation.output)
        .query(({ input }) => engine.console.pickupReservation(input)),
      projectWork: procedure
        .input((value: unknown) => parseEngineInput(consoleSchemas.projectWork.input, value))
        .output(consoleSchemas.projectWork.output)
        .query(({ input }) => engine.console.projectWork(input)),
      reservePickup: procedure
        .input((value: unknown) => parseEngineInput(consoleSchemas.reservePickup.input, value))
        .output(consoleSchemas.reservePickup.output)
        .mutation(({ input }) => engine.console.reservePickup(input)),
      review: procedure
        .input((value: unknown) => parseEngineInput(consoleSchemas.review.input, value))
        .output(consoleSchemas.review.output)
        .query(({ input }) => engine.console.review(input)),
      saveWorkflow: procedure
        .input((value: unknown) => parseEngineInput(consoleSchemas.saveWorkflow.input, value))
        .output(consoleSchemas.saveWorkflow.output)
        .mutation(({ input }) => engine.console.saveWorkflow(input)),
      search: procedure
        .input((value: unknown) => parseEngineInput(consoleSchemas.search.input, value))
        .output(consoleSchemas.search.output)
        .query(({ input }) => engine.console.search(input)),
      setWorkflowEnabled: procedure
        .input((value: unknown) => parseEngineInput(consoleSchemas.setWorkflowEnabled.input, value))
        .output(consoleSchemas.setWorkflowEnabled.output)
        .mutation(({ input }) => engine.console.setWorkflowEnabled(input)),
      upstreamTasks: procedure
        .input((value: unknown) => parseEngineInput(consoleSchemas.upstreamTasks.input, value))
        .output(consoleSchemas.upstreamTasks.output)
        .query(({ input }) => engine.console.upstreamTasks(input)),
    }),
    decide: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.decide.input, value))
      .output(engineSchemas.decide.output)
      .mutation(({ input }) => engine.decide(input)),
    decisionUpdate: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.decisionUpdate.input, value))
      .output(engineSchemas.decisionUpdate.output)
      .mutation(({ input }) => engine.decisionUpdate(input)),
    decisions: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.decisions.input, value))
      .output(engineSchemas.decisions.output)
      .query(({ input }) => engine.decisions(input)),
    deliveries: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.deliveries.input, value))
      .output(engineSchemas.deliveries.output)
      .query(({ input }) => engine.deliveries(input)),
    deliveryAbandon: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.deliveryAbandon.input, value))
      .output(engineSchemas.deliveryAbandon.output)
      .mutation(({ input }) => engine.deliveryAbandon(input)),
    deliveryBlock: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.deliveryBlock.input, value))
      .output(engineSchemas.deliveryBlock.output)
      .mutation(({ input }) => engine.deliveryBlock(input)),
    deliveryCreate: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.deliveryCreate.input, value))
      .output(engineSchemas.deliveryCreate.output)
      .mutation(({ input }) => engine.deliveryCreate(input)),
    deliveryDecline: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.deliveryDecline.input, value))
      .output(engineSchemas.deliveryDecline.output)
      .mutation(({ input }) => engine.deliveryDecline(input)),
    deliveryLand: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.deliveryLand.input, value))
      .output(engineSchemas.deliveryLand.output)
      .mutation(({ input }) => engine.deliveryLand(input)),
    deliveryLimitation: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.deliveryLimitation.input, value))
      .output(engineSchemas.deliveryLimitation.output)
      .mutation(({ input }) => engine.deliveryLimitation(input)),
    deliveryPark: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.deliveryPark.input, value))
      .output(engineSchemas.deliveryPark.output)
      .mutation(({ input }) => engine.deliveryPark(input)),
    deliveryReturn: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.deliveryReturn.input, value))
      .output(engineSchemas.deliveryReturn.output)
      .mutation(({ input }) => engine.deliveryReturn(input)),
    deliverySince: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.deliverySince.input, value))
      .output(engineSchemas.deliverySince.output)
      .query(({ input }) => engine.deliverySince(input)),
    deliveryStart: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.deliveryStart.input, value))
      .output(engineSchemas.deliveryStart.output)
      .mutation(({ input }) => engine.deliveryStart(input)),
    deliverySubmit: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.deliverySubmit.input, value))
      .output(engineSchemas.deliverySubmit.output)
      .mutation(({ input }) => engine.deliverySubmit(input)),
    deliveryUnblock: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.deliveryUnblock.input, value))
      .output(engineSchemas.deliveryUnblock.output)
      .mutation(({ input }) => engine.deliveryUnblock(input)),
    deliveryUnpark: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.deliveryUnpark.input, value))
      .output(engineSchemas.deliveryUnpark.output)
      .mutation(({ input }) => engine.deliveryUnpark(input)),
    deliveryUpdate: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.deliveryUpdate.input, value))
      .output(engineSchemas.deliveryUpdate.output)
      .mutation(({ input }) => engine.deliveryUpdate(input)),
    exceptTask: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.exceptTask.input, value))
      .output(engineSchemas.exceptTask.output)
      .mutation(({ input }) => engine.exceptTask(input)),
    getArtifact: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.getArtifact.input, value))
      .output(engineSchemas.getArtifact.output)
      .query(({ input }) => engine.getArtifact(input)),
    getBrief: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.getBrief.input, value))
      .output(engineSchemas.getBrief.output)
      .query(({ input }) => engine.getBrief(input)),
    getDecision: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.getDecision.input, value))
      .output(engineSchemas.getDecision.output)
      .query(({ input }) => engine.getDecision(input)),
    getDelivery: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.getDelivery.input, value))
      .output(engineSchemas.getDelivery.output)
      .query(({ input }) => engine.getDelivery(input)),
    getGuidanceChange: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.getGuidanceChange.input, value))
      .output(engineSchemas.getGuidanceChange.output)
      .query(({ input }) => engine.getGuidanceChange(input)),
    getGuidanceRule: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.getGuidanceRule.input, value))
      .output(engineSchemas.getGuidanceRule.output)
      .query(({ input }) => engine.getGuidanceRule(input)),
    getNode: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.getNode.input, value))
      .output(engineSchemas.getNode.output)
      .query(({ input }) => engine.getNode(input)),
    getSeed: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.getSeed.input, value))
      .output(engineSchemas.getSeed.output)
      .query(({ input }) => engine.getSeed(input)),
    guidanceAnswer: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.guidanceAnswer.input, value))
      .output(engineSchemas.guidanceAnswer.output)
      .mutation(({ input }) => engine.guidanceAnswer(input)),
    guidanceApprove: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.guidanceApprove.input, value))
      .output(engineSchemas.guidanceApprove.output)
      .mutation(({ input }) => engine.guidanceApprove(input)),
    guidanceChanges: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.guidanceChanges.input, value))
      .output(engineSchemas.guidanceChanges.output)
      .query(({ input }) => engine.guidanceChanges(input)),
    guidanceDecline: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.guidanceDecline.input, value))
      .output(engineSchemas.guidanceDecline.output)
      .mutation(({ input }) => engine.guidanceDecline(input)),
    guidanceDraft: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.guidanceDraft.input, value))
      .output(engineSchemas.guidanceDraft.output)
      .mutation(({ input }) => engine.guidanceDraft(input)),
    guidanceEditChange: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.guidanceEditChange.input, value))
      .output(engineSchemas.guidanceEditChange.output)
      .mutation(({ input }) => engine.guidanceEditChange(input)),
    guidanceEditRule: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.guidanceEditRule.input, value))
      .output(engineSchemas.guidanceEditRule.output)
      .mutation(({ input }) => engine.guidanceEditRule(input)),
    guidanceFinishCheck: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.guidanceFinishCheck.input, value))
      .output(engineSchemas.guidanceFinishCheck.output)
      .mutation(({ input }) => engine.guidanceFinishCheck(input)),
    guidanceFollowUps: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.guidanceFollowUps.input, value))
      .output(engineSchemas.guidanceFollowUps.output)
      .mutation(({ input }) => engine.guidanceFollowUps(input)),
    guidanceOpen: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.guidanceOpen.input, value))
      .output(engineSchemas.guidanceOpen.output)
      .mutation(({ input }) => engine.guidanceOpen(input)),
    guidanceRemove: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.guidanceRemove.input, value))
      .output(engineSchemas.guidanceRemove.output)
      .mutation(({ input }) => engine.guidanceRemove(input)),
    guidanceRules: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.guidanceRules.input, value))
      .output(engineSchemas.guidanceRules.output)
      .query(({ input }) => engine.guidanceRules(input)),
    guidanceSearch: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.guidanceSearch.input, value))
      .output(engineSchemas.guidanceSearch.output)
      .query(({ input }) => engine.guidanceSearch(input)),
    guidanceSendBack: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.guidanceSendBack.input, value))
      .output(engineSchemas.guidanceSendBack.output)
      .mutation(({ input }) => engine.guidanceSendBack(input)),
    guidanceStartCheck: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.guidanceStartCheck.input, value))
      .output(engineSchemas.guidanceStartCheck.output)
      .mutation(({ input }) => engine.guidanceStartCheck(input)),
    guidanceWithdraw: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.guidanceWithdraw.input, value))
      .output(engineSchemas.guidanceWithdraw.output)
      .mutation(({ input }) => engine.guidanceWithdraw(input)),
    inbox: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.inbox.input, value))
      .output(engineSchemas.inbox.output)
      .mutation(({ input }) => engine.inbox(input)),
    inboxDismiss: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.inboxDismiss.input, value))
      .output(engineSchemas.inboxDismiss.output)
      .mutation(({ input }) => engine.inboxDismiss(input)),
    inboxRead: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.inboxRead.input, value))
      .output(engineSchemas.inboxRead.output)
      .mutation(({ input }) => engine.inboxRead(input)),
    itemAdd: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.itemAdd.input, value))
      .output(engineSchemas.itemAdd.output)
      .mutation(({ input }) => engine.itemAdd(input)),
    itemCheck: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.itemCheck.input, value))
      .output(engineSchemas.itemCheck.output)
      .mutation(({ input }) => engine.itemCheck(input)),
    itemDrop: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.itemDrop.input, value))
      .output(engineSchemas.itemDrop.output)
      .mutation(({ input }) => engine.itemDrop(input)),
    latestBrief: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.latestBrief.input, value))
      .output(engineSchemas.latestBrief.output)
      .query(({ input }) => engine.latestBrief(input)),
    list: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.list.input, value))
      .output(engineSchemas.list.output)
      .query(({ input }) => engine.list(input)),
    markBriefRead: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.markBriefRead.input, value))
      .output(engineSchemas.markBriefRead.output)
      .mutation(({ input }) => engine.markBriefRead(input)),
    next: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.next.input, value))
      .output(engineSchemas.next.output)
      .query(({ input }) => engine.next(input)),
    overturn: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.overturn.input, value))
      .output(engineSchemas.overturn.output)
      .mutation(({ input }) => engine.overturn(input)),
    overview: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.overview.input, value))
      .output(engineSchemas.overview.output)
      .query(({ input }) => engine.overview(input)),
    packedPage: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.packedPage.input, value))
      .output(engineSchemas.packedPage.output)
      .query(({ input }) => engine.packedPage(input)),
    progress: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.progress.input, value))
      .output(engineSchemas.progress.output)
      .query(({ input }) => engine.progress(input)),
    projects: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.projects.input, value))
      .output(engineSchemas.projects.output)
      .query(({ input }) => engine.projects(input)),
    projectsByRemote: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.projectsByRemote.input, value))
      .output(engineSchemas.projectsByRemote.output)
      .query(({ input }) => engine.projectsByRemote(input)),
    recordAgreement: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.recordAgreement.input, value))
      .output(engineSchemas.recordAgreement.output)
      .mutation(({ input }) => engine.recordAgreement(input)),
    recordProgress: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.recordProgress.input, value))
      .output(engineSchemas.recordProgress.output)
      .mutation(({ input }) => engine.recordProgress(input)),
    saveBrief: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.saveBrief.input, value))
      .output(engineSchemas.saveBrief.output)
      .mutation(({ input }) => engine.saveBrief(input)),
    scratchAgendaAdd: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.scratchAgendaAdd.input, value))
      .output(engineSchemas.scratchAgendaAdd.output)
      .mutation(({ input }) => engine.scratchAgendaAdd(input)),
    scratchAgendaComplete: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.scratchAgendaComplete.input, value))
      .output(engineSchemas.scratchAgendaComplete.output)
      .mutation(({ input }) => engine.scratchAgendaComplete(input)),
    scratchAgendaSupersede: procedure
      .input((value: unknown) =>
        parseEngineInput(engineSchemas.scratchAgendaSupersede.input, value),
      )
      .output(engineSchemas.scratchAgendaSupersede.output)
      .mutation(({ input }) => engine.scratchAgendaSupersede(input)),
    scratchCheckpoint: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.scratchCheckpoint.input, value))
      .output(engineSchemas.scratchCheckpoint.output)
      .mutation(({ input }) => engine.scratchCheckpoint(input)),
    scratchCreate: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.scratchCreate.input, value))
      .output(engineSchemas.scratchCreate.output)
      .mutation(({ input }) => engine.scratchCreate(input)),
    scratchDiscard: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.scratchDiscard.input, value))
      .output(engineSchemas.scratchDiscard.output)
      .mutation(({ input }) => engine.scratchDiscard(input)),
    scratchFreeze: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.scratchFreeze.input, value))
      .output(engineSchemas.scratchFreeze.output)
      .mutation(({ input }) => engine.scratchFreeze(input)),
    scratchGet: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.scratchGet.input, value))
      .output(engineSchemas.scratchGet.output)
      .query(({ input }) => engine.scratchGet(input)),
    scratchList: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.scratchList.input, value))
      .output(engineSchemas.scratchList.output)
      .query(({ input }) => engine.scratchList(input)),
    scratchUpdate: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.scratchUpdate.input, value))
      .output(engineSchemas.scratchUpdate.output)
      .mutation(({ input }) => engine.scratchUpdate(input)),
    search: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.search.input, value))
      .output(engineSchemas.search.output)
      .query(({ input }) => engine.search(input)),
    seedCreate: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.seedCreate.input, value))
      .output(engineSchemas.seedCreate.output)
      .mutation(({ input }) => engine.seedCreate(input)),
    seedPark: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.seedPark.input, value))
      .output(engineSchemas.seedPark.output)
      .mutation(({ input }) => engine.seedPark(input)),
    seedPromote: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.seedPromote.input, value))
      .output(engineSchemas.seedPromote.output)
      .mutation(({ input }) => engine.seedPromote(input)),
    seedReject: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.seedReject.input, value))
      .output(engineSchemas.seedReject.output)
      .mutation(({ input }) => engine.seedReject(input)),
    seedResolve: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.seedResolve.input, value))
      .output(engineSchemas.seedResolve.output)
      .mutation(({ input }) => engine.seedResolve(input)),
    seedUnpark: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.seedUnpark.input, value))
      .output(engineSchemas.seedUnpark.output)
      .mutation(({ input }) => engine.seedUnpark(input)),
    seedUpdate: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.seedUpdate.input, value))
      .output(engineSchemas.seedUpdate.output)
      .mutation(({ input }) => engine.seedUpdate(input)),
    seeds: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.seeds.input, value))
      .output(engineSchemas.seeds.output)
      .query(({ input }) => engine.seeds(input)),
    status: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.status.input, value))
      .output(engineSchemas.status.output)
      .query(({ input }) => engine.status(input)),
    taskGuidance: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.taskGuidance.input, value))
      .output(engineSchemas.taskGuidance.output)
      .query(({ input }) => engine.taskGuidance(input)),
    tree: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.tree.input, value))
      .output(engineSchemas.tree.output)
      .query(({ input }) => engine.tree(input)),
    triage: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.triage.input, value))
      .output(engineSchemas.triage.output)
      .mutation(({ input }) => engine.triage(input)),
    workflow: procedure
      .input((value: unknown) => parseEngineInput(engineSchemas.workflow.input, value))
      .output(engineSchemas.workflow.output)
      .query(({ input }) => engine.workflow(input)),
    ...nodeWriteProcedures(engine),
  } satisfies EngineProcedures;
  return t.router(procedures);
}

export type EngineRouter = ReturnType<typeof createEngineRouter>;

/** A host without a SemVer build version has no upper bound for the window to enforce. */
export function assertHostVersion(version: string) {
  if (!parse(version)) {
    throw new Error(`invalid host version: ${version}`);
  }
}

/**
 * Enforce the version window and bearer credentials before Engine dispatch.
 * A verified request is served by the Engine `engineFor` names for its device.
 * The mounting host applies Host filtering and cross-origin write checks first.
 */
export function createEngineHandler(
  engineFor: (device: string) => Engine,
  options: {
    version: string;
    endpoint?: string;
    verifyToken: (token: string) => Promise<string | null>;
  },
) {
  assertHostVersion(options.version);
  // One router per Engine, so a device's requests share one.
  const routers = new WeakMap<Engine, ReturnType<typeof createEngineRouter>>();
  const routerFor = (engine: Engine) => {
    const router = routers.get(engine) ?? createEngineRouter(engine);
    routers.set(engine, router);
    return router;
  };
  return async (req: Request) => {
    const context = {
      clientVersion: req.headers.get('x-mimir-version'),
      hostVersion: options.version,
    };
    const refusal = versionRefusal(context);
    // Refuse before tRPC resolves procedures, methods, or inputs.
    if (refusal) {
      return requestRefusal(
        req,
        context,
        new TRPCError({
          cause: refusal,
          code: domainCodes[refusal.code],
          message: refusal.message,
        }),
      );
    }
    let device: string | null = null;
    try {
      const bearer = /^Bearer +([A-Za-z0-9\-._~+/]+=*)$/i.exec(
        req.headers.get('authorization') ?? '',
      );
      device = bearer ? await options.verifyToken(bearer[1] ?? '') : null;
      if (device === null) {
        return requestRefusal(
          req,
          context,
          new TRPCError({ code: 'UNAUTHORIZED', message: 'unauthorized' }),
        );
      }
    } catch (error) {
      logRequestFault(req, error);
      return requestRefusal(
        req,
        context,
        new TRPCError({ cause: error, code: 'INTERNAL_SERVER_ERROR' }),
      );
    }
    return fetchRequestHandler({
      createContext: () => context,
      endpoint: options.endpoint ?? '/trpc',
      onError({ error }) {
        if (error.code === 'INTERNAL_SERVER_ERROR' && !(error.cause instanceof MimirError)) {
          logRequestFault(req, error.cause ?? error);
        }
      },
      req,
      router: routerFor(engineFor(device)),
    });
  };
}

/** Preserve the tRPC envelope for early refusals, including one error per batched call. */
function requestRefusal(req: Request, context: VersionContext, error: TRPCError) {
  const shape = getTRPCErrorShape({
    config: t._config,
    ctx: context,
    error,
    input: undefined,
    path: undefined,
    type: 'unknown',
  });
  const result = { error: shape };
  const url = new URL(req.url);
  const body =
    url.searchParams.get('batch') === '1' ? url.pathname.split(/,|%2c/i).map(() => result) : result;
  return Response.json(transformTRPCResponse(t._config, body), {
    headers: { 'cache-control': 'no-store' },
    status: shape.data.httpStatus,
  });
}

function logRequestFault(req: Request, error: unknown) {
  const diagnostic = formatDiagnostic({
    ...describeFault(error),
    method: req.method,
    path: new URL(req.url).pathname,
  });
  console.error(`✗ host: request did not complete — ${diagnostic}`);
}
