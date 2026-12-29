import { mimirErrorSchema, MimirError, UNIFORM_VERBS } from '@mimir/contract';
import type {
  ConsoleEngine,
  ConsoleInput,
  Engine,
  EngineInput,
  UniformVerb,
} from '@mimir/contract';
import { createTRPCClient, httpLink, TRPCClientError } from '@trpc/client';
import type { TRPCClient } from '@trpc/client';
import superjson from 'superjson';

import type { EngineRouter } from './server';

type RemoteEngineOptions = {
  url: string;
  version: string;
  headers?:
    | Record<string, string>
    | (() => Record<string, string> | Promise<Record<string, string>>);
  fetch?: Parameters<typeof httpLink<EngineRouter>>[0]['fetch'];
};

/** The client a uniform-verb method calls through, read from the Engine that extends the base. */
class UniformVerbMethods {
  declare protected readonly client: object;
}
for (const verb of UNIFORM_VERBS) {
  Object.defineProperty(UniformVerbMethods.prototype, verb, {
    // Writable and configurable, like a class method.
    configurable: true,
    value(this: UniformVerbMethods, input: unknown) {
      const procedure: unknown = Reflect.get(this.client, verb);
      if (!isMutation(procedure)) {
        throw new Error(`the client has no ${verb} procedure`);
      }
      return domainResult(procedure.mutate(input));
    },
    writable: true,
  });
}

/**
 * The twelve uniform verbs as Engine methods, derived from the contract's
 * operation facts rather than written out.
 */
// The loop above installs exactly the UNIFORM_VERBS methods this type names.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion
const UniformEngineBase = UniformVerbMethods as unknown as abstract new () => Pick<
  Engine,
  UniformVerb
>;

/** A store-free Engine; only the client entry and contract are runtime dependencies. */
export class RemoteEngine extends UniformEngineBase implements Engine {
  protected readonly client: TRPCClient<EngineRouter>;
  readonly console: ConsoleEngine;

  constructor(options: RemoteEngineOptions) {
    super();
    const { headers, version, ...linkOptions } = options;
    this.client = createTRPCClient<EngineRouter>({
      links: [
        httpLink({
          ...linkOptions,
          headers: async () => {
            const requestHeaders = new Headers(
              typeof headers === 'function' ? await headers() : headers,
            );
            requestHeaders.set('x-mimir-version', version);
            return Object.fromEntries(requestHeaders);
          },
          transformer: superjson,
        }),
      ],
    });
    this.console = consoleBindings(this.client);
  }

  decisions(input: EngineInput<'decisions'>) {
    return domainResult(this.client.decisions.query(input));
  }
  deliveryLimitation(input: EngineInput<'deliveryLimitation'>) {
    return domainResult(this.client.deliveryLimitation.mutate(input));
  }

  deliveryDecline(input: EngineInput<'deliveryDecline'>) {
    return domainResult(this.client.deliveryDecline.mutate(input));
  }

  itemAdd(input: EngineInput<'itemAdd'>) {
    return domainResult(this.client.itemAdd.mutate(input));
  }

  itemCheck(input: EngineInput<'itemCheck'>) {
    return domainResult(this.client.itemCheck.mutate(input));
  }

  itemDrop(input: EngineInput<'itemDrop'>) {
    return domainResult(this.client.itemDrop.mutate(input));
  }

  decide(input: EngineInput<'decide'>) {
    return domainResult(this.client.decide.mutate(input));
  }

  decisionUpdate(input: EngineInput<'decisionUpdate'>) {
    return domainResult(this.client.decisionUpdate.mutate(input));
  }

  getBrief(input: EngineInput<'getBrief'>) {
    return domainResult(this.client.getBrief.query(input));
  }

  latestBrief(input: EngineInput<'latestBrief'>) {
    return domainResult(this.client.latestBrief.query(input));
  }

  markBriefRead(input: EngineInput<'markBriefRead'>) {
    return domainResult(this.client.markBriefRead.mutate(input));
  }

  saveBrief(input: EngineInput<'saveBrief'>) {
    return domainResult(this.client.saveBrief.mutate(input));
  }

  getDecision(input: EngineInput<'getDecision'>) {
    return domainResult(this.client.getDecision.query(input));
  }

  confirm(input: EngineInput<'confirm'>) {
    return domainResult(this.client.confirm.mutate(input));
  }

  overturn(input: EngineInput<'overturn'>) {
    return domainResult(this.client.overturn.mutate(input));
  }

  progress(input: EngineInput<'progress'>) {
    return domainResult(this.client.progress.query(input));
  }

  recordProgress(input: EngineInput<'recordProgress'>) {
    return domainResult(this.client.recordProgress.mutate(input));
  }

  agreement(input: EngineInput<'agreement'>) {
    return domainResult(this.client.agreement.query(input));
  }

  recordAgreement(input: EngineInput<'recordAgreement'>) {
    return domainResult(this.client.recordAgreement.mutate(input));
  }

  taskGuidance(input: EngineInput<'taskGuidance'>) {
    return domainResult(this.client.taskGuidance.query(input));
  }

  workflow(input: EngineInput<'workflow'>) {
    return domainResult(this.client.workflow.query(input));
  }

  checkTask(input: EngineInput<'checkTask'>) {
    return domainResult(this.client.checkTask.mutate(input));
  }

  exceptTask(input: EngineInput<'exceptTask'>) {
    return domainResult(this.client.exceptTask.mutate(input));
  }

  getGuidanceChange(input: EngineInput<'getGuidanceChange'>) {
    return domainResult(this.client.getGuidanceChange.query(input));
  }

  getGuidanceRule(input: EngineInput<'getGuidanceRule'>) {
    return domainResult(this.client.getGuidanceRule.query(input));
  }

  guidanceChanges(input: EngineInput<'guidanceChanges'>) {
    return domainResult(this.client.guidanceChanges.query(input));
  }

  guidanceSearch(input: EngineInput<'guidanceSearch'>) {
    return domainResult(this.client.guidanceSearch.query(input));
  }

  guidanceRules(input: EngineInput<'guidanceRules'>) {
    return domainResult(this.client.guidanceRules.query(input));
  }

  guidanceAnswer(input: EngineInput<'guidanceAnswer'>) {
    return domainResult(this.client.guidanceAnswer.mutate(input));
  }

  guidanceApprove(input: EngineInput<'guidanceApprove'>) {
    return domainResult(this.client.guidanceApprove.mutate(input));
  }

  guidanceFinishCheck(input: EngineInput<'guidanceFinishCheck'>) {
    return domainResult(this.client.guidanceFinishCheck.mutate(input));
  }

  guidanceSendBack(input: EngineInput<'guidanceSendBack'>) {
    return domainResult(this.client.guidanceSendBack.mutate(input));
  }

  guidanceStartCheck(input: EngineInput<'guidanceStartCheck'>) {
    return domainResult(this.client.guidanceStartCheck.mutate(input));
  }

  guidanceDecline(input: EngineInput<'guidanceDecline'>) {
    return domainResult(this.client.guidanceDecline.mutate(input));
  }

  guidanceDraft(input: EngineInput<'guidanceDraft'>) {
    return domainResult(this.client.guidanceDraft.mutate(input));
  }

  guidanceEditChange(input: EngineInput<'guidanceEditChange'>) {
    return domainResult(this.client.guidanceEditChange.mutate(input));
  }

  guidanceEditRule(input: EngineInput<'guidanceEditRule'>) {
    return domainResult(this.client.guidanceEditRule.mutate(input));
  }

  guidanceFollowUps(input: EngineInput<'guidanceFollowUps'>) {
    return domainResult(this.client.guidanceFollowUps.mutate(input));
  }

  guidanceOpen(input: EngineInput<'guidanceOpen'>) {
    return domainResult(this.client.guidanceOpen.mutate(input));
  }

  guidanceRemove(input: EngineInput<'guidanceRemove'>) {
    return domainResult(this.client.guidanceRemove.mutate(input));
  }

  guidanceWithdraw(input: EngineInput<'guidanceWithdraw'>) {
    return domainResult(this.client.guidanceWithdraw.mutate(input));
  }

  deliveryStart(input: EngineInput<'deliveryStart'>) {
    return domainResult(this.client.deliveryStart.mutate(input));
  }

  deliveryBlock(input: EngineInput<'deliveryBlock'>) {
    return domainResult(this.client.deliveryBlock.mutate(input));
  }

  deliveryUnblock(input: EngineInput<'deliveryUnblock'>) {
    return domainResult(this.client.deliveryUnblock.mutate(input));
  }

  deliveryPark(input: EngineInput<'deliveryPark'>) {
    return domainResult(this.client.deliveryPark.mutate(input));
  }

  deliveryUnpark(input: EngineInput<'deliveryUnpark'>) {
    return domainResult(this.client.deliveryUnpark.mutate(input));
  }

  deliverySubmit(input: EngineInput<'deliverySubmit'>) {
    return domainResult(this.client.deliverySubmit.mutate(input));
  }

  deliveryReturn(input: EngineInput<'deliveryReturn'>) {
    return domainResult(this.client.deliveryReturn.mutate(input));
  }

  deliveryLand(input: EngineInput<'deliveryLand'>) {
    return domainResult(this.client.deliveryLand.mutate(input));
  }

  deliveryAbandon(input: EngineInput<'deliveryAbandon'>) {
    return domainResult(this.client.deliveryAbandon.mutate(input));
  }

  deliveryCreate(input: EngineInput<'deliveryCreate'>) {
    return domainResult(this.client.deliveryCreate.mutate(input));
  }

  deliveryUpdate(input: EngineInput<'deliveryUpdate'>) {
    return domainResult(this.client.deliveryUpdate.mutate(input));
  }

  deliverySince(input: EngineInput<'deliverySince'>) {
    return domainResult(this.client.deliverySince.query(input));
  }

  getDelivery(input: EngineInput<'getDelivery'>) {
    return domainResult(this.client.getDelivery.query(input));
  }

  inbox(input: EngineInput<'inbox'>) {
    return domainResult(this.client.inbox.mutate(input));
  }

  inboxDismiss(input: EngineInput<'inboxDismiss'>) {
    return domainResult(this.client.inboxDismiss.mutate(input));
  }

  inboxRead(input: EngineInput<'inboxRead'>) {
    return domainResult(this.client.inboxRead.mutate(input));
  }

  deliveries(input: EngineInput<'deliveries'>) {
    return domainResult(this.client.deliveries.query(input));
  }

  artifacts(input: EngineInput<'artifacts'>) {
    return domainResult(this.client.artifacts.query(input));
  }

  getArtifact(input: EngineInput<'getArtifact'>) {
    return domainResult(this.client.getArtifact.query(input));
  }

  getNode(input: EngineInput<'getNode'>) {
    return domainResult(this.client.getNode.query(input));
  }

  getSeed(input: EngineInput<'getSeed'>) {
    return domainResult(this.client.getSeed.query(input));
  }

  list(input: EngineInput<'list'>) {
    return domainResult(this.client.list.query(input));
  }

  next(input: EngineInput<'next'>) {
    return domainResult(this.client.next.query(input));
  }

  overview(input: EngineInput<'overview'>) {
    return domainResult(this.client.overview.query(input));
  }

  packedPage(input: EngineInput<'packedPage'>) {
    return domainResult(this.client.packedPage.query(input));
  }

  projects(input: EngineInput<'projects'>) {
    return domainResult(this.client.projects.query(input));
  }

  projectsByRemote(input: EngineInput<'projectsByRemote'>) {
    return domainResult(this.client.projectsByRemote.query(input));
  }

  scratchGet(input: EngineInput<'scratchGet'>) {
    return domainResult(this.client.scratchGet.query(input));
  }

  scratchList(input: EngineInput<'scratchList'>) {
    return domainResult(this.client.scratchList.query(input));
  }

  search(input: EngineInput<'search'>) {
    return domainResult(this.client.search.query(input));
  }

  seeds(input: EngineInput<'seeds'>) {
    return domainResult(this.client.seeds.query(input));
  }

  status(input: EngineInput<'status'>) {
    return domainResult(this.client.status.query(input));
  }

  tree(input: EngineInput<'tree'>) {
    return domainResult(this.client.tree.query(input));
  }

  annotate(input: EngineInput<'annotate'>) {
    return domainResult(this.client.annotate.mutate(input));
  }

  attach(input: EngineInput<'attach'>) {
    return domainResult(this.client.attach.mutate(input));
  }

  create(input: EngineInput<'create'>) {
    return domainResult(this.client.create.mutate(input));
  }

  createOutline(input: EngineInput<'createOutline'>) {
    return domainResult(this.client.createOutline.mutate(input));
  }

  depend(input: EngineInput<'depend'>) {
    return domainResult(this.client.depend.mutate(input));
  }

  groom(input: EngineInput<'groom'>) {
    return domainResult(this.client.groom.mutate(input));
  }

  move(input: EngineInput<'move'>) {
    return domainResult(this.client.move.mutate(input));
  }

  reorder(input: EngineInput<'reorder'>) {
    return domainResult(this.client.reorder.mutate(input));
  }

  tag(input: EngineInput<'tag'>) {
    return domainResult(this.client.tag.mutate(input));
  }

  undepend(input: EngineInput<'undepend'>) {
    return domainResult(this.client.undepend.mutate(input));
  }

  untag(input: EngineInput<'untag'>) {
    return domainResult(this.client.untag.mutate(input));
  }

  update(input: EngineInput<'update'>) {
    return domainResult(this.client.update.mutate(input));
  }

  updateArtifact(input: EngineInput<'updateArtifact'>) {
    return domainResult(this.client.updateArtifact.mutate(input));
  }

  updateProject(input: EngineInput<'updateProject'>) {
    return domainResult(this.client.updateProject.mutate(input));
  }

  scratchAgendaAdd(input: EngineInput<'scratchAgendaAdd'>) {
    return domainResult(this.client.scratchAgendaAdd.mutate(input));
  }

  scratchAgendaComplete(input: EngineInput<'scratchAgendaComplete'>) {
    return domainResult(this.client.scratchAgendaComplete.mutate(input));
  }

  scratchAgendaSupersede(input: EngineInput<'scratchAgendaSupersede'>) {
    return domainResult(this.client.scratchAgendaSupersede.mutate(input));
  }

  scratchCheckpoint(input: EngineInput<'scratchCheckpoint'>) {
    return domainResult(this.client.scratchCheckpoint.mutate(input));
  }

  scratchCreate(input: EngineInput<'scratchCreate'>) {
    return domainResult(this.client.scratchCreate.mutate(input));
  }

  scratchDiscard(input: EngineInput<'scratchDiscard'>) {
    return domainResult(this.client.scratchDiscard.mutate(input));
  }

  scratchFreeze(input: EngineInput<'scratchFreeze'>) {
    return domainResult(this.client.scratchFreeze.mutate(input));
  }

  scratchUpdate(input: EngineInput<'scratchUpdate'>) {
    return domainResult(this.client.scratchUpdate.mutate(input));
  }

  seedCreate(input: EngineInput<'seedCreate'>) {
    return domainResult(this.client.seedCreate.mutate(input));
  }

  seedPark(input: EngineInput<'seedPark'>) {
    return domainResult(this.client.seedPark.mutate(input));
  }

  seedPromote(input: EngineInput<'seedPromote'>) {
    return domainResult(this.client.seedPromote.mutate(input));
  }

  seedReject(input: EngineInput<'seedReject'>) {
    return domainResult(this.client.seedReject.mutate(input));
  }

  seedResolve(input: EngineInput<'seedResolve'>) {
    return domainResult(this.client.seedResolve.mutate(input));
  }

  seedUnpark(input: EngineInput<'seedUnpark'>) {
    return domainResult(this.client.seedUnpark.mutate(input));
  }

  seedUpdate(input: EngineInput<'seedUpdate'>) {
    return domainResult(this.client.seedUpdate.mutate(input));
  }

  triage(input: EngineInput<'triage'>) {
    return domainResult(this.client.triage.mutate(input));
  }
}

function isMutation(value: unknown): value is { mutate: (input: unknown) => Promise<unknown> } {
  // tRPC's client is a proxy, so a procedure is a function whose `mutate` is read, not listed.
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    typeof Reflect.get(value, 'mutate') === 'function'
  );
}

/** The console namespace's bindings, one procedure per method. */
function consoleBindings(client: TRPCClient<EngineRouter>): ConsoleEngine {
  return {
    answerPickup: (input: ConsoleInput<'answerPickup'>) =>
      domainResult(client.console.answerPickup.mutate(input)),
    briefChanges: (input: ConsoleInput<'briefChanges'>) =>
      domainResult(client.console.briefChanges.query(input)),
    briefRecords: (input: ConsoleInput<'briefRecords'>) =>
      domainResult(client.console.briefRecords.query(input)),
    deliveryJournal: (input: ConsoleInput<'deliveryJournal'>) =>
      domainResult(client.console.deliveryJournal.query(input)),
    deliveryPage: (input: ConsoleInput<'deliveryPage'>) =>
      domainResult(client.console.deliveryPage.query(input)),
    inbox: (input: ConsoleInput<'inbox'>) => domainResult(client.console.inbox.mutate(input)),
    nodeWork: (input: ConsoleInput<'nodeWork'>) =>
      domainResult(client.console.nodeWork.query(input)),
    openTasks: (input: ConsoleInput<'openTasks'>) =>
      domainResult(client.console.openTasks.query(input)),
    overview: (input: ConsoleInput<'overview'>) =>
      domainResult(client.console.overview.query(input)),
    phaseDeliveries: (input: ConsoleInput<'phaseDeliveries'>) =>
      domainResult(client.console.phaseDeliveries.query(input)),
    pickup: (input: ConsoleInput<'pickup'>) => domainResult(client.console.pickup.query(input)),
    pickupReservation: (input: ConsoleInput<'pickupReservation'>) =>
      domainResult(client.console.pickupReservation.query(input)),
    projectWork: (input: ConsoleInput<'projectWork'>) =>
      domainResult(client.console.projectWork.query(input)),
    reservePickup: (input: ConsoleInput<'reservePickup'>) =>
      domainResult(client.console.reservePickup.mutate(input)),
    review: (input: ConsoleInput<'review'>) => domainResult(client.console.review.query(input)),
    saveWorkflow: (input: ConsoleInput<'saveWorkflow'>) =>
      domainResult(client.console.saveWorkflow.mutate(input)),
    search: (input: ConsoleInput<'search'>) => domainResult(client.console.search.query(input)),
    setWorkflowEnabled: (input: ConsoleInput<'setWorkflowEnabled'>) =>
      domainResult(client.console.setWorkflowEnabled.mutate(input)),
    upstreamTasks: (input: ConsoleInput<'upstreamTasks'>) =>
      domainResult(client.console.upstreamTasks.query(input)),
  };
}

/**
 * Reconstruct domain refusals; network and protocol failures keep their
 * transport identity. A MimirError the caller's own fetch raised is already a
 * refusal with its remedy, so it surfaces as itself.
 */
async function domainResult<T>(result: Promise<T>): Promise<T> {
  try {
    return await result;
  } catch (error) {
    if (error instanceof TRPCClientError) {
      if (error.cause instanceof MimirError) {
        throw error.cause;
      }
      const parsed = mimirErrorSchema.safeParse(error.data?.mimirError);
      if (parsed.success) {
        throw new MimirError(parsed.data.code, parsed.data.message, parsed.data.hint);
      }
    }
    throw error;
  }
}
