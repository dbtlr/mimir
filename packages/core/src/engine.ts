import {
  agreementIntentView,
  consoleIntentViews,
  consoleSchemas,
  decodeBrief,
  decodeDelivery,
  decodeDeliverySince,
  decodeDecision,
  engineSchemas,
  guidanceIntentViews,
  intentViews,
  parseEngineInput,
  progressIntentView,
  storedTags,
  taskGuidanceIntentView,
  workflowIntentView,
} from '@mimir/contract';
import type { ConsoleEngine, Engine, EngineInput, Scratchpad } from '@mimir/contract';

import {
  answerPickup,
  readPickup,
  readPickupReservation,
  reservePickup,
} from './agreements/pickup';
import { agreementOf, agreementStatus } from './agreements/read';
import { recordAgreement } from './agreements/write';
import { addItem, checkItem, dropItem } from './checklist/intent';
import { briefChangesOf } from './daily-brief/changes';
import { getBrief, latestBrief, markBriefRead, saveBrief } from './daily-brief/intent';
import { briefRecordsOf } from './daily-brief/records';
import { decide, decisions, getDecision, updateDecision, answerDecision } from './decisions/intent';
import {
  addLimitation,
  createDelivery,
  declineFinding,
  getDelivery,
  sinceDelivery,
  listDeliveries,
  updateDelivery,
  transitionDelivery,
} from './deliveries';
import { parseStoredInput } from './engine-input';
import {
  annotateEngine,
  attachEngine,
  createEngine,
  createOutlineEngine,
  dependEngine,
  groomEngine,
  moveEngine,
  reorderEngine,
  tagEngine,
  undependEngine,
  UniformEngineBase,
  untagEngine,
  updateArtifactEngine,
  updateEngine,
  updateProjectEngine,
} from './engine-node-writes';
import { notFound, projectNotFound } from './errors';
import { compareScratchpadRows } from './format';
import { answerGuidanceFinding, finishGuidanceCheck, startGuidanceCheck } from './guidance/checks';
import {
  draftGuidance,
  editGuidanceChange,
  editGuidanceRule,
  followUpGuidance,
  listGuidanceChanges,
  listGuidanceRules,
  openGuidance,
  readGuidanceChange,
  readGuidanceRule,
  removeGuidance,
  searchGuidance,
} from './guidance/intent';
import {
  approveGuidance,
  declineGuidance,
  sendBackGuidance,
  withdrawGuidance,
} from './guidance/rulings';
import { checkTask, exceptTask, readTaskStanding } from './guidance/task-checks';
import {
  buildArtifactDetail,
  getArtifact,
  getNode,
  listArtifacts,
  listNodes,
  markInbox,
  nextTasks,
  overviewOf,
  overviewScratchpadOf,
  readConsoleInbox,
  readInbox,
  statusOfNode,
} from './intent';
import type { FindingsProvider } from './intent/console';
import {
  nodeWorkOf,
  openTasksOf,
  projectOverviewOf,
  projectWorkOf,
  reviewPageOf,
  upstreamTasksOf,
} from './intent/console';
import { deliveryJournalOf, deliveryPageOf, phaseDeliveriesOf } from './intent/delivery-page';
import { sentBackOf } from './intent/sent-back';
import { packedPageOf } from './packed-page';
import { refuseDecisionOrBriefInput } from './record-refusal';
import { listProjects, listProjectsByRemote, nodeTree } from './resource';
import { createScratchpadService } from './scratchpads';
import type { ScratchpadService } from './scratchpads';
import { searchEngine } from './search/engine';
import { searchRecords } from './search/intent';
import {
  fileSeed,
  getSeed,
  listSeeds,
  parkSeed,
  promoteSeed,
  transitionSeed,
  triage,
  unparkSeed,
  updateSeed,
} from './seeds';
import type { Store } from './store';
import { readProgress, recordProgress } from './workflow/handoff';
import { readWorkflow, saveWorkflow, setWorkflowEnabled } from './workflow/intent';

/** What the host supplies to the Engine. Core never runs doctor itself. */
export type LocalEngineOptions = {
  /** Per-project `doctor` finding counts for `console.review`; absent counts no findings. */
  findings?: FindingsProvider;
};

/** The store-owning Engine; transports use the same methods locally or remotely. */
export class LocalEngine extends UniformEngineBase implements Engine {
  protected readonly store: Store;
  readonly console: ConsoleEngine;

  constructor(store: Store, options: LocalEngineOptions = {}) {
    super();
    this.store = store;
    this.console = consoleMethods(store, options);
  }

  private get scratchpads() {
    return createScratchpadService(this.store.scratchpads, this.store.artifacts, this.store);
  }

  /** An archived or unknown project reads as absent, as overview refuses it. */
  private async isActiveProject(key: string) {
    const found = (await this.store.loadProjects()).find((candidate) => candidate.key === key);
    return found !== undefined && found.archived_at === null;
  }

  async decisions(input: EngineInput<'decisions'>) {
    return (
      await decisions(this.store, parseStoredInput(engineSchemas.decisions.input, input))
    ).map(decodeDecision);
  }
  async decide(input: EngineInput<'decide'>) {
    return decodeDecision(
      await decide(this.store, parseStoredInput(engineSchemas.decide.input, input)),
    );
  }
  async getDecision(input: EngineInput<'getDecision'>) {
    return decodeDecision(
      await getDecision(this.store, parseStoredInput(engineSchemas.getDecision.input, input).id),
    );
  }
  async decisionUpdate(input: EngineInput<'decisionUpdate'>) {
    return decodeDecision(
      await updateDecision(this.store, parseStoredInput(engineSchemas.decisionUpdate.input, input)),
    );
  }
  async confirm(input: EngineInput<'confirm'>) {
    return decodeDecision(
      await answerDecision(
        this.store,
        'confirm',
        parseStoredInput(engineSchemas.confirm.input, input),
      ),
    );
  }
  async overturn(input: EngineInput<'overturn'>) {
    return decodeDecision(
      await answerDecision(
        this.store,
        'overturn',
        parseStoredInput(engineSchemas.overturn.input, input),
      ),
    );
  }

  // Guidance (MMR-1103): a rule and a change are read and written only here.
  async getGuidanceRule(input: EngineInput<'getGuidanceRule'>) {
    const args = parseStoredInput(engineSchemas.getGuidanceRule.input, input);
    return guidanceIntentViews.rule.parse(await readGuidanceRule(this.store, args));
  }

  async getGuidanceChange(input: EngineInput<'getGuidanceChange'>) {
    const args = parseStoredInput(engineSchemas.getGuidanceChange.input, input);
    return guidanceIntentViews.change.parse(await readGuidanceChange(this.store, args));
  }

  async guidanceRules(input: EngineInput<'guidanceRules'>) {
    const args = parseStoredInput(engineSchemas.guidanceRules.input, input);
    return guidanceIntentViews.rules.parse(await listGuidanceRules(this.store, args));
  }

  async guidanceSearch(input: EngineInput<'guidanceSearch'>) {
    const args = parseStoredInput(engineSchemas.guidanceSearch.input, input);
    return guidanceIntentViews.search.parse(await searchGuidance(this.store, args));
  }

  async guidanceChanges(input: EngineInput<'guidanceChanges'>) {
    const args = parseStoredInput(engineSchemas.guidanceChanges.input, input);
    return guidanceIntentViews.changes.parse(await listGuidanceChanges(this.store, args));
  }

  async guidanceOpen(input: EngineInput<'guidanceOpen'>) {
    const args = parseStoredInput(engineSchemas.guidanceOpen.input, input);
    return guidanceIntentViews.change.parse(await openGuidance(this.store, args));
  }

  async guidanceDraft(input: EngineInput<'guidanceDraft'>) {
    const args = parseStoredInput(engineSchemas.guidanceDraft.input, input);
    return guidanceIntentViews.change.parse(await draftGuidance(this.store, args));
  }

  async guidanceRemove(input: EngineInput<'guidanceRemove'>) {
    const args = parseStoredInput(engineSchemas.guidanceRemove.input, input);
    return guidanceIntentViews.change.parse(await removeGuidance(this.store, args));
  }

  async guidanceEditRule(input: EngineInput<'guidanceEditRule'>) {
    const args = parseStoredInput(engineSchemas.guidanceEditRule.input, input);
    return guidanceIntentViews.rule.parse(await editGuidanceRule(this.store, args));
  }

  async guidanceEditChange(input: EngineInput<'guidanceEditChange'>) {
    const args = parseStoredInput(engineSchemas.guidanceEditChange.input, input);
    return guidanceIntentViews.change.parse(await editGuidanceChange(this.store, args));
  }

  async guidanceFollowUps(input: EngineInput<'guidanceFollowUps'>) {
    const args = parseStoredInput(engineSchemas.guidanceFollowUps.input, input);
    return guidanceIntentViews.change.parse(await followUpGuidance(this.store, args));
  }

  async guidanceWithdraw(input: EngineInput<'guidanceWithdraw'>) {
    const args = parseStoredInput(engineSchemas.guidanceWithdraw.input, input);
    return guidanceIntentViews.change.parse(await withdrawGuidance(this.store, args));
  }

  async guidanceDecline(input: EngineInput<'guidanceDecline'>) {
    const args = parseStoredInput(engineSchemas.guidanceDecline.input, input);
    return guidanceIntentViews.change.parse(await declineGuidance(this.store, args));
  }

  async guidanceApprove(input: EngineInput<'guidanceApprove'>) {
    const args = parseStoredInput(engineSchemas.guidanceApprove.input, input);
    return guidanceIntentViews.change.parse(await approveGuidance(this.store, args));
  }

  async guidanceSendBack(input: EngineInput<'guidanceSendBack'>) {
    const args = parseStoredInput(engineSchemas.guidanceSendBack.input, input);
    return guidanceIntentViews.change.parse(await sendBackGuidance(this.store, args));
  }

  async guidanceStartCheck(input: EngineInput<'guidanceStartCheck'>) {
    const args = parseStoredInput(engineSchemas.guidanceStartCheck.input, input);
    return guidanceIntentViews.change.parse(await startGuidanceCheck(this.store, args));
  }

  async guidanceFinishCheck(input: EngineInput<'guidanceFinishCheck'>) {
    const args = parseStoredInput(engineSchemas.guidanceFinishCheck.input, input);
    return guidanceIntentViews.change.parse(await finishGuidanceCheck(this.store, args));
  }

  async guidanceAnswer(input: EngineInput<'guidanceAnswer'>) {
    const args = parseStoredInput(engineSchemas.guidanceAnswer.input, input);
    return guidanceIntentViews.change.parse(await answerGuidanceFinding(this.store, args));
  }

  async progress(input: EngineInput<'progress'>) {
    const args = parseStoredInput(engineSchemas.progress.input, input);
    return progressIntentView.parse(await readProgress(this.store, args));
  }

  async recordProgress(input: EngineInput<'recordProgress'>) {
    const args = parseStoredInput(engineSchemas.recordProgress.input, input);
    return progressIntentView.parse(await recordProgress(this.store, args));
  }

  async agreement(input: EngineInput<'agreement'>) {
    const { id, history } = parseStoredInput(engineSchemas.agreement.input, input);
    return agreementIntentView.parse(
      await this.store.readAgreements((read) => agreementOf(read, id, history)),
    );
  }

  async recordAgreement(input: EngineInput<'recordAgreement'>) {
    const args = parseStoredInput(engineSchemas.recordAgreement.input, input);
    return agreementIntentView.parse(await recordAgreement(this.store, args));
  }

  async taskGuidance(input: EngineInput<'taskGuidance'>) {
    const args = parseStoredInput(engineSchemas.taskGuidance.input, input);
    return taskGuidanceIntentView.parse(await readTaskStanding(this.store, args));
  }

  async checkTask(input: EngineInput<'checkTask'>) {
    const args = parseStoredInput(engineSchemas.checkTask.input, input);
    return taskGuidanceIntentView.parse(await checkTask(this.store, args));
  }

  async exceptTask(input: EngineInput<'exceptTask'>) {
    const args = parseStoredInput(engineSchemas.exceptTask.input, input);
    return taskGuidanceIntentView.parse(await exceptTask(this.store, args));
  }

  // Read only here: the save is in the console's own namespace.
  async workflow(input: EngineInput<'workflow'>) {
    const args = parseStoredInput(engineSchemas.workflow.input, input);
    return workflowIntentView.parse(await readWorkflow(this.store, args));
  }

  async getBrief(input: EngineInput<'getBrief'>) {
    return decodeBrief(
      await getBrief(this.store, parseStoredInput(engineSchemas.getBrief.input, input).id),
    );
  }
  async latestBrief(input: EngineInput<'latestBrief'>) {
    const brief = await latestBrief(
      this.store,
      parseStoredInput(engineSchemas.latestBrief.input, input).project,
    );
    return brief === null ? null : decodeBrief(brief);
  }
  async markBriefRead(input: EngineInput<'markBriefRead'>) {
    return decodeBrief(
      await markBriefRead(
        this.store,
        parseStoredInput(engineSchemas.markBriefRead.input, input).id,
      ),
    );
  }
  // Unscanned up front: a NUL or half a character in the model or the brief joins the combined failure list in
  // `saveBrief`, so the contract's refusal order (unknown project first) holds.
  async saveBrief(input: EngineInput<'saveBrief'>) {
    return decodeBrief(
      await saveBrief(this.store, parseEngineInput(engineSchemas.saveBrief.input, input)),
    );
  }

  async itemAdd(input: EngineInput<'itemAdd'>) {
    const { task, content } = parseStoredInput(engineSchemas.itemAdd.input, input);
    return addItem(this.store, task, content);
  }
  async itemCheck(input: EngineInput<'itemCheck'>) {
    const { task, number } = parseStoredInput(engineSchemas.itemCheck.input, input);
    return checkItem(this.store, task, number);
  }
  async itemDrop(input: EngineInput<'itemDrop'>) {
    const { task, number, reason } = parseStoredInput(engineSchemas.itemDrop.input, input);
    return dropItem(this.store, task, number, reason);
  }

  async deliveryStart(input: EngineInput<'deliveryStart'>) {
    refuseDecisionOrBriefInput(input);
    const args = parseStoredInput(engineSchemas.deliveryStart.input, input);
    return decodeDelivery(await transitionDelivery(this.store, 'start', args));
  }

  async deliveryBlock(input: EngineInput<'deliveryBlock'>) {
    refuseDecisionOrBriefInput(input);
    const args = parseStoredInput(engineSchemas.deliveryBlock.input, input);
    return decodeDelivery(await transitionDelivery(this.store, 'block', args));
  }

  async deliveryUnblock(input: EngineInput<'deliveryUnblock'>) {
    refuseDecisionOrBriefInput(input);
    const args = parseStoredInput(engineSchemas.deliveryUnblock.input, input);
    return decodeDelivery(await transitionDelivery(this.store, 'unblock', args));
  }

  async deliveryPark(input: EngineInput<'deliveryPark'>) {
    refuseDecisionOrBriefInput(input);
    const args = parseStoredInput(engineSchemas.deliveryPark.input, input);
    return decodeDelivery(await transitionDelivery(this.store, 'park', args));
  }

  async deliveryUnpark(input: EngineInput<'deliveryUnpark'>) {
    refuseDecisionOrBriefInput(input);
    const args = parseStoredInput(engineSchemas.deliveryUnpark.input, input);
    return decodeDelivery(await transitionDelivery(this.store, 'unpark', args));
  }

  async deliverySubmit(input: EngineInput<'deliverySubmit'>) {
    refuseDecisionOrBriefInput(input);
    const args = parseStoredInput(engineSchemas.deliverySubmit.input, input);
    return decodeDelivery(await transitionDelivery(this.store, 'submit', args));
  }

  async deliveryReturn(input: EngineInput<'deliveryReturn'>) {
    refuseDecisionOrBriefInput(input);
    const args = parseStoredInput(engineSchemas.deliveryReturn.input, input);
    return decodeDelivery(await transitionDelivery(this.store, 'return', args));
  }

  async deliveryLand(input: EngineInput<'deliveryLand'>) {
    refuseDecisionOrBriefInput(input);
    const args = parseStoredInput(engineSchemas.deliveryLand.input, input);
    const {
      agreement_changes,
      rule_changes = [],
      ...landed
    } = await transitionDelivery(this.store, 'land', args);
    return {
      ...decodeDelivery(landed),
      ...(agreement_changes && { agreement_changes }),
      rule_changes,
    };
  }

  async deliveryAbandon(input: EngineInput<'deliveryAbandon'>) {
    refuseDecisionOrBriefInput(input);
    const args = parseStoredInput(engineSchemas.deliveryAbandon.input, input);
    return decodeDelivery(await transitionDelivery(this.store, 'abandon', args));
  }

  async deliveryLimitation(input: EngineInput<'deliveryLimitation'>) {
    refuseDecisionOrBriefInput(input);
    const args = parseStoredInput(engineSchemas.deliveryLimitation.input, input);
    return decodeDelivery(await addLimitation(this.store, args));
  }

  async deliveryDecline(input: EngineInput<'deliveryDecline'>) {
    refuseDecisionOrBriefInput(input);
    const args = parseStoredInput(engineSchemas.deliveryDecline.input, input);
    return decodeDelivery(await declineFinding(this.store, args));
  }

  async deliveryCreate(input: EngineInput<'deliveryCreate'>) {
    refuseDecisionOrBriefInput(input);
    return decodeDelivery(
      await createDelivery(this.store, parseStoredInput(engineSchemas.deliveryCreate.input, input)),
    );
  }

  async deliveryUpdate(input: EngineInput<'deliveryUpdate'>) {
    refuseDecisionOrBriefInput(input);
    return decodeDelivery(
      await updateDelivery(this.store, parseStoredInput(engineSchemas.deliveryUpdate.input, input)),
    );
  }

  async getDelivery(input: EngineInput<'getDelivery'>) {
    refuseDecisionOrBriefInput(input);
    const { id } = parseStoredInput(engineSchemas.getDelivery.input, input);
    const delivery = await getDelivery(this.store, id);
    const status = await agreementStatus(this.store, delivery);
    if (status) {
      delivery.agreement_status = status;
    }
    return decodeDelivery(delivery);
  }

  async deliverySince(input: EngineInput<'deliverySince'>) {
    refuseDecisionOrBriefInput(input);
    return decodeDeliverySince(
      await sinceDelivery(this.store, parseStoredInput(engineSchemas.deliverySince.input, input)),
    );
  }

  async deliveries(input: EngineInput<'deliveries'>) {
    refuseDecisionOrBriefInput(input);
    const { project } = parseStoredInput(engineSchemas.deliveries.input, input);
    return (await listDeliveries(this.store, project)).map(decodeDelivery);
  }

  async inbox(input: EngineInput<'inbox'>) {
    refuseDecisionOrBriefInput(input);
    const { project } = parseStoredInput(engineSchemas.inbox.input, input);
    if (project !== undefined && !(await this.isActiveProject(project))) {
      throw projectNotFound(project);
    }
    return readInbox(this.store, { project });
  }

  async inboxRead(input: EngineInput<'inboxRead'>) {
    const { decisions: shown, id } = parseStoredInput(engineSchemas.inboxRead.input, input);
    return markInbox(this.store, id, 'read_at', shown);
  }

  async inboxDismiss(input: EngineInput<'inboxDismiss'>) {
    const { decisions: shown, id } = parseStoredInput(engineSchemas.inboxDismiss.input, input);
    return markInbox(this.store, id, 'dismissed_at', shown);
  }

  async artifacts(input: EngineInput<'artifacts'>) {
    refuseDecisionOrBriefInput(input);
    const { project, ...opts } = parseStoredInput(engineSchemas.artifacts.input, input);
    return intentViews.artifactSet.parse(
      await listArtifacts(this.store, { ...opts, scope: project }),
    );
  }

  async getArtifact(input: EngineInput<'getArtifact'>) {
    refuseDecisionOrBriefInput(input);
    const { id, content } = parseStoredInput(engineSchemas.getArtifact.input, input);
    return intentViews.artifactDetail.parse(await getArtifact(this.store, id, { content }));
  }

  async getNode(input: EngineInput<'getNode'>) {
    refuseDecisionOrBriefInput(input);
    const { id, facets } = parseStoredInput(engineSchemas.getNode.input, input);
    const node = await getNode(this.store, id, { facets });
    if (node.type === 'task') {
      const status = await agreementStatus(this.store, node);
      if (status) {
        node.agreement_status = status;
      }
      node.decisions = await this.store.decisions.forTask(node.id);
      node.items = await this.store.checklist.forTask(node.id);
      const sentBack = await sentBackOf(this.store, node);
      if (sentBack !== undefined) {
        node.sentBack = sentBack;
      }
    }
    return intentViews.node.parse(node);
  }

  async getSeed(input: EngineInput<'getSeed'>) {
    refuseDecisionOrBriefInput(input);
    const { id, content, history } = parseStoredInput(engineSchemas.getSeed.input, input);
    return intentViews.seedDetail.parse(await getSeed(this.store, id, { content, history }));
  }

  async list(input: EngineInput<'list'>) {
    refuseDecisionOrBriefInput(input);
    const { project, ...opts } = parseStoredInput(engineSchemas.list.input, input);
    return intentViews.nodeSet.parse(await listNodes(this.store, { ...opts, scope: project }));
  }

  async next(input: EngineInput<'next'>) {
    refuseDecisionOrBriefInput(input);
    const { project, ...opts } = parseStoredInput(engineSchemas.next.input, input);
    return intentViews.nodeSet.parse(await nextTasks(this.store, { ...opts, scope: project }));
  }

  async overview(input: EngineInput<'overview'>) {
    refuseDecisionOrBriefInput(input);
    const { project, asOf } = parseStoredInput(engineSchemas.overview.input, input);
    return intentViews.overview.parse(
      await overviewOf(this.store, project, { asOf: asOf?.toISOString() }),
    );
  }

  async projects(input: EngineInput<'projects'>) {
    refuseDecisionOrBriefInput(input);
    const { facets, status } = parseStoredInput(engineSchemas.projects.input, input);
    return intentViews.nodes.parse(await listProjects(this.store, facets, status));
  }

  /** Every active project whose Git remote is the same repository as `remote`, key-ordered. */
  async projectsByRemote(input: EngineInput<'projectsByRemote'>) {
    refuseDecisionOrBriefInput(input);
    const { facets, remote } = parseStoredInput(engineSchemas.projectsByRemote.input, input);
    return intentViews.nodes.parse(await listProjectsByRemote(this.store, remote, facets));
  }

  async scratchGet(input: EngineInput<'scratchGet'>) {
    refuseDecisionOrBriefInput(input);
    const { id } = parseStoredInput(engineSchemas.scratchGet.input, input);
    const scratchpad = await this.scratchpads.get(id);
    if (!(await this.isActiveProject(scratchpad.project))) {
      throw notFound(`${id} doesn't exist`);
    }
    return intentViews.scratchpad.parse(scratchpad);
  }

  async scratchList(input: EngineInput<'scratchList'>) {
    refuseDecisionOrBriefInput(input);
    const { project } = parseStoredInput(engineSchemas.scratchList.input, input);
    if (!(await this.isActiveProject(project))) {
      throw projectNotFound(project);
    }
    const rows = (await this.scratchpads.list(project)).toSorted(compareScratchpadRows);
    return intentViews.scratchpadRows.parse(rows.map(overviewScratchpadOf));
  }

  async packedPage(input: EngineInput<'packedPage'>) {
    refuseDecisionOrBriefInput(input);
    const { project, timeZone } = parseStoredInput(engineSchemas.packedPage.input, input);
    return intentViews.packedPage.parse(await packedPageOf(this.store, project, { timeZone }));
  }

  search(input: EngineInput<'search'>) {
    return searchEngine(this.store, input);
  }

  async seeds(input: EngineInput<'seeds'>) {
    refuseDecisionOrBriefInput(input);
    const opts = parseStoredInput(engineSchemas.seeds.input, input);
    return intentViews.seeds.parse(await listSeeds(this.store, opts));
  }

  async status(input: EngineInput<'status'>) {
    refuseDecisionOrBriefInput(input);
    const { id } = parseStoredInput(engineSchemas.status.input, input);
    return intentViews.status.parse(await statusOfNode(this.store, id));
  }

  async tree(input: EngineInput<'tree'>) {
    refuseDecisionOrBriefInput(input);
    const { id, facets } = parseStoredInput(engineSchemas.tree.input, input);
    return intentViews.tree.parse(await nodeTree(this.store, id, facets));
  }

  // Node writes (MMR-517): one method per verb, in their own block.
  annotate(input: EngineInput<'annotate'>) {
    return annotateEngine(this.store, input);
  }

  attach(input: EngineInput<'attach'>) {
    return attachEngine(this.store, input);
  }

  create(input: EngineInput<'create'>) {
    return createEngine(this.store, input);
  }

  createOutline(input: EngineInput<'createOutline'>) {
    return createOutlineEngine(this.store, input);
  }

  depend(input: EngineInput<'depend'>) {
    return dependEngine(this.store, input);
  }

  groom(input: EngineInput<'groom'>) {
    return groomEngine(this.store, input);
  }

  move(input: EngineInput<'move'>) {
    return moveEngine(this.store, input);
  }

  reorder(input: EngineInput<'reorder'>) {
    return reorderEngine(this.store, input);
  }

  tag(input: EngineInput<'tag'>) {
    return tagEngine(this.store, input);
  }

  undepend(input: EngineInput<'undepend'>) {
    return undependEngine(this.store, input);
  }

  untag(input: EngineInput<'untag'>) {
    return untagEngine(this.store, input);
  }

  update(input: EngineInput<'update'>) {
    return updateEngine(this.store, input);
  }

  updateArtifact(input: EngineInput<'updateArtifact'>) {
    return updateArtifactEngine(this.store, input);
  }

  updateProject(input: EngineInput<'updateProject'>) {
    return updateProjectEngine(this.store, input);
  }

  // Seed and Scratchpad writes (MMR-518). Seed verbs guard their own board. A Scratchpad
  // in an archived project reads as absent to every id-keyed write, as it does to
  // `scratchGet`.

  /** Refuse a Scratchpad write whose project is archived, as an absent record would be. */
  private async assertScratchpadWritable(id: string) {
    const scratchpad = await this.store.scratchpads.load(id);
    if (scratchpad !== undefined && !(await this.isActiveProject(scratchpad.project))) {
      throw notFound(`${id} doesn't exist`);
    }
  }

  /** Run one id-keyed Scratchpad write and decode the Scratchpad it returns. */
  private async scratchWrite(
    id: string,
    write: (service: ScratchpadService) => Promise<Scratchpad>,
  ) {
    await this.assertScratchpadWritable(id);
    return intentViews.scratchpad.parse(await write(this.scratchpads));
  }

  async scratchAgendaAdd(input: EngineInput<'scratchAgendaAdd'>) {
    refuseDecisionOrBriefInput(input);
    const { id, expectedUpdatedAt, content } = parseStoredInput(
      engineSchemas.scratchAgendaAdd.input,
      input,
    );
    return this.scratchWrite(id, (service) =>
      service.agendaAdd(id, { content, expectedUpdatedAt: expectedUpdatedAt.toISOString() }),
    );
  }

  async scratchAgendaComplete(input: EngineInput<'scratchAgendaComplete'>) {
    refuseDecisionOrBriefInput(input);
    const { id, expectedUpdatedAt, number } = parseStoredInput(
      engineSchemas.scratchAgendaComplete.input,
      input,
    );
    return this.scratchWrite(id, (service) =>
      service.agendaComplete(id, { expectedUpdatedAt: expectedUpdatedAt.toISOString(), number }),
    );
  }

  async scratchAgendaSupersede(input: EngineInput<'scratchAgendaSupersede'>) {
    refuseDecisionOrBriefInput(input);
    const { id, expectedUpdatedAt, number, reason } = parseStoredInput(
      engineSchemas.scratchAgendaSupersede.input,
      input,
    );
    return this.scratchWrite(id, (service) =>
      service.agendaSupersede(id, {
        expectedUpdatedAt: expectedUpdatedAt.toISOString(),
        number,
        reason,
      }),
    );
  }

  async scratchCheckpoint(input: EngineInput<'scratchCheckpoint'>) {
    refuseDecisionOrBriefInput(input);
    const { id, expectedUpdatedAt, content } = parseStoredInput(
      engineSchemas.scratchCheckpoint.input,
      input,
    );
    return this.scratchWrite(id, (service) =>
      service.checkpoint(id, { content, expectedUpdatedAt: expectedUpdatedAt.toISOString() }),
    );
  }

  async scratchCreate(input: EngineInput<'scratchCreate'>) {
    refuseDecisionOrBriefInput(input);
    const opts = parseStoredInput(engineSchemas.scratchCreate.input, input);
    return intentViews.scratchpad.parse(await this.scratchpads.create(opts));
  }

  async scratchDiscard(input: EngineInput<'scratchDiscard'>) {
    refuseDecisionOrBriefInput(input);
    const { id, expectedUpdatedAt, force, reason } = parseStoredInput(
      engineSchemas.scratchDiscard.input,
      input,
    );
    await this.assertScratchpadWritable(id);
    await this.scratchpads.discard(id, {
      expectedUpdatedAt: expectedUpdatedAt.toISOString(),
      force,
      reason,
    });
    return intentViews.scratchpadDiscard.parse({ id, result: 'discarded' });
  }

  async scratchFreeze(input: EngineInput<'scratchFreeze'>) {
    refuseDecisionOrBriefInput(input);
    const { id, expectedUpdatedAt, summary, tags } = parseStoredInput(
      engineSchemas.scratchFreeze.input,
      input,
    );
    await this.assertScratchpadWritable(id);
    const artifact = await this.scratchpads.freeze(id, {
      expectedUpdatedAt: expectedUpdatedAt.toISOString(),
      summary,
      tags: tags === undefined ? undefined : storedTags(tags),
    });
    // A recovered freeze (the pad is already gone) returns the existing artifact, so its
    // project is checked here: an archived project's artifacts read as absent.
    if (!(await this.isActiveProject(artifact.key))) {
      throw notFound(`${id} doesn't exist`);
    }
    return intentViews.artifactDetail.parse(buildArtifactDetail(artifact));
  }

  async scratchUpdate(input: EngineInput<'scratchUpdate'>) {
    refuseDecisionOrBriefInput(input);
    const { id, expectedUpdatedAt, anchors, title } = parseStoredInput(
      engineSchemas.scratchUpdate.input,
      input,
    );
    return this.scratchWrite(id, (service) =>
      service.updateMetadata(id, {
        anchors,
        expectedUpdatedAt: expectedUpdatedAt.toISOString(),
        title,
      }),
    );
  }

  async seedCreate(input: EngineInput<'seedCreate'>) {
    refuseDecisionOrBriefInput(input);
    const opts = parseStoredInput(engineSchemas.seedCreate.input, input);
    return intentViews.seed.parse(await fileSeed(this.store, opts));
  }

  async seedPark(input: EngineInput<'seedPark'>) {
    refuseDecisionOrBriefInput(input);
    const { id, reason } = parseStoredInput(engineSchemas.seedPark.input, input);
    return intentViews.seed.parse(await parkSeed(this.store, id, reason));
  }

  async seedPromote(input: EngineInput<'seedPromote'>) {
    refuseDecisionOrBriefInput(input);
    const { id, tags, ...opts } = parseStoredInput(engineSchemas.seedPromote.input, input);
    return intentViews.seedPromotion.parse(
      await promoteSeed(this.store, id, {
        ...opts,
        tags: tags === undefined ? undefined : storedTags(tags),
      }),
    );
  }

  async seedReject(input: EngineInput<'seedReject'>) {
    refuseDecisionOrBriefInput(input);
    const { id, reason } = parseStoredInput(engineSchemas.seedReject.input, input);
    return intentViews.seed.parse(await transitionSeed(this.store, id, 'rejected', reason));
  }

  async seedResolve(input: EngineInput<'seedResolve'>) {
    refuseDecisionOrBriefInput(input);
    const { id, reason } = parseStoredInput(engineSchemas.seedResolve.input, input);
    return intentViews.seed.parse(await transitionSeed(this.store, id, 'resolved', reason));
  }

  async seedUnpark(input: EngineInput<'seedUnpark'>) {
    refuseDecisionOrBriefInput(input);
    const { id } = parseStoredInput(engineSchemas.seedUnpark.input, input);
    return intentViews.seed.parse(await unparkSeed(this.store, id));
  }

  async seedUpdate(input: EngineInput<'seedUpdate'>) {
    refuseDecisionOrBriefInput(input);
    const { id, expected, ...fields } = parseStoredInput(engineSchemas.seedUpdate.input, input, [
      'expected',
    ]);
    return intentViews.seed.parse(await updateSeed(this.store, id, fields, expected));
  }

  async triage(input: EngineInput<'triage'>) {
    refuseDecisionOrBriefInput(input);
    const opts = parseStoredInput(engineSchemas.triage.input, input);
    return intentViews.triageReport.parse(await triage(this.store, opts));
  }
}

/** Instants cross core as ISO strings; the page options take them that way. */
const isoOf = (instant: Date | undefined) => instant?.toISOString();

/** The console's views: core assembles them, the schemas decode their instants into `Date`s. */
function consoleMethods(store: Store, options: LocalEngineOptions): ConsoleEngine {
  return {
    answerPickup(input) {
      return answerPickup(store, parseStoredInput(consoleSchemas.answerPickup.input, input));
    },
    briefChanges(input) {
      const { id } = parseStoredInput(consoleSchemas.briefChanges.input, input);
      return briefChangesOf(store, id);
    },
    briefRecords(input) {
      const { id } = parseStoredInput(consoleSchemas.briefRecords.input, input);
      return briefRecordsOf(store, id);
    },
    async deliveryJournal(input) {
      return deliveryJournalOf(
        store,
        parseStoredInput(consoleSchemas.deliveryJournal.input, input).id,
      );
    },
    async deliveryPage(input) {
      return deliveryPageOf(store, parseStoredInput(consoleSchemas.deliveryPage.input, input).id);
    },
    async inbox(input) {
      parseStoredInput(consoleSchemas.inbox.input, input);
      return readConsoleInbox(store);
    },
    async nodeWork(input) {
      const { asOf, id, timeZone } = parseStoredInput(consoleSchemas.nodeWork.input, input);
      return consoleIntentViews.work.parse(
        await nodeWorkOf(store, id, { asOf: isoOf(asOf), timeZone }),
      );
    },
    async openTasks(input) {
      const { q } = parseStoredInput(consoleSchemas.openTasks.input, input);
      return intentViews.nodeSet.parse(await openTasksOf(store, q));
    },
    async overview(input) {
      const { asOf, project } = parseStoredInput(consoleSchemas.overview.input, input);
      return intentViews.overview.parse(
        await projectOverviewOf(store, project, { asOf: isoOf(asOf) }),
      );
    },
    async phaseDeliveries(input) {
      return phaseDeliveriesOf(
        store,
        parseStoredInput(consoleSchemas.phaseDeliveries.input, input).id,
      );
    },
    pickup(input) {
      return readPickup(store, parseStoredInput(consoleSchemas.pickup.input, input));
    },
    pickupReservation(input) {
      return readPickupReservation(
        store,
        parseStoredInput(consoleSchemas.pickupReservation.input, input),
      );
    },
    async projectWork(input) {
      const { asOf, project, timeZone } = parseStoredInput(consoleSchemas.projectWork.input, input);
      return consoleIntentViews.work.parse(
        await projectWorkOf(store, project, { asOf: isoOf(asOf), timeZone }),
      );
    },
    reservePickup(input) {
      return reservePickup(store, parseStoredInput(consoleSchemas.reservePickup.input, input));
    },
    async review(input) {
      const { asOf, timeZone } = parseStoredInput(consoleSchemas.review.input, input);
      return consoleIntentViews.review.parse(
        await reviewPageOf(store, options.findings, { asOf: isoOf(asOf), timeZone }),
      );
    },
    async saveWorkflow(input) {
      const args = parseStoredInput(consoleSchemas.saveWorkflow.input, input);
      return workflowIntentView.parse(await saveWorkflow(store, args));
    },
    async search(input) {
      const opts = parseStoredInput(consoleSchemas.search.input, input);
      return intentViews.searchSet.parse(await searchRecords(store, opts));
    },
    async setWorkflowEnabled(input) {
      const args = parseStoredInput(consoleSchemas.setWorkflowEnabled.input, input);
      return workflowIntentView.parse(await setWorkflowEnabled(store, args));
    },
    async upstreamTasks(input) {
      const { seed } = parseStoredInput(consoleSchemas.upstreamTasks.input, input);
      return intentViews.nodeSet.parse(await upstreamTasksOf(store, seed));
    },
  };
}
