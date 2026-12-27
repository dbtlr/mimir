import { randomUUID } from 'node:crypto';

import type { Scratchpad, ScratchpadAgendaItem } from '@mimir/contract';

import type { ArtifactRecord, ArtifactStore } from '../artifacts/store';
import { stripTrailingNewline } from '../content';
import { deriveSet } from '../derive';
import { MimirError, notFound, projectArchived, validation } from '../errors';
import { parseDeliveryRef, parseIdentity, renderArtifactRef, renderDeliveryRef } from '../ids';
import { normalizeSummary, resolveAttachTargetsInSet } from '../mutations/data';
import type { Store } from '../store';
import { now } from '../time';
import { encodeScratchpadBody, legacyScratchpadBody } from './codec';
import { freezeConflict } from './recovery';
import type { ScratchpadStore } from './store';

export type ScratchpadMutationGuard = { expectedUpdatedAt: string };

/** Whether a `--link` token names a delivery rather than a node. */
const isDelivery = (token: string): boolean => parseIdentity(token)?.kind === 'delivery';

export type ScratchpadService = ReturnType<typeof createScratchpadService>;

/** A discard is terminal, so it is checked before the freeze lock and the token. */
function assertKept(scratchpad: Scratchpad): void {
  if (scratchpad.discardedAt !== null) {
    throw validation(
      `${scratchpad.id} was discarded and accepts no more writes`,
      'read it by its id; create a new scratchpad to continue the work',
    );
  }
}

function assertWorking(scratchpad: Scratchpad): void {
  assertKept(scratchpad);
  if (scratchpad.freezingAt !== null) {
    throw validation(`${scratchpad.id} is freezing and cannot accept working mutations`);
  }
}

/**
 * Whether an error is Mimir's own refusal of the input. A busy store or an
 * unknown failure is not: another attempt may still succeed.
 */
function isCertainRefusal(error: unknown): boolean {
  return error instanceof MimirError && (error.code === 'validation' || error.code === 'not_found');
}

function assertGuard(scratchpad: Scratchpad, expectedUpdatedAt: string): void {
  if (scratchpad.updatedAt !== expectedUpdatedAt) {
    throw validation('the scratchpad changed concurrently', 'reload it and retry the mutation');
  }
}

export function createScratchpadService(
  scratchpads: ScratchpadStore,
  artifacts: ArtifactStore,
  projects: Pick<Store, 'deliveries' | 'loadProjects' | 'loadWorkingSet'>,
  deps: { clock?: () => string; uuid?: () => string } = {},
) {
  const clock = deps.clock ?? now;
  const uuid = deps.uuid ?? randomUUID;

  const loadRequired = async (id: string): Promise<Scratchpad> => {
    const scratchpad = await scratchpads.load(id);
    if (scratchpad === undefined) {
      throw notFound(`${id} doesn't exist`);
    }
    return scratchpad;
  };

  const stampAfter = (current: string): string => {
    const candidate = clock();
    return candidate > current
      ? candidate
      : new Date(new Date(current).valueOf() + 1).toISOString();
  };

  /**
   * Split `--link` tokens into node anchors and the one delivery they may
   * name. Two delivery ids, a delivery of another
   * project, and a delivery that does not exist are refused.
   */
  const resolveLinks = async (
    tokens: readonly string[],
    project: string,
  ): Promise<{ anchors: string[]; delivery: string | null }> => {
    // The Engine refuses a padded id before it gets here, so each token is canonical.
    const deliveries = [
      ...new Set(
        tokens.filter(isDelivery).map((token) => {
          const ref = parseDeliveryRef(token);
          return ref === null ? token : renderDeliveryRef(ref);
        }),
      ),
    ];
    if (deliveries.length > 1) {
      throw validation(
        `a scratchpad is the journal of one delivery, not ${deliveries.join(' and ')}`,
        'link one delivery id',
      );
    }
    const nodeTokens = tokens.filter((token) => !isDelivery(token));
    const anchors =
      nodeTokens.length === 0
        ? []
        : resolveAttachTargetsInSet(deriveSet(await projects.loadWorkingSet()), nodeTokens, project)
            .linkNodeIds;
    const id = deliveries[0];
    const identity = id === undefined ? null : parseIdentity(id);
    if (id === undefined || identity?.kind !== 'delivery') {
      return { anchors, delivery: null };
    }
    if (identity.key !== project) {
      throw validation(
        `${id} is in project ${identity.key}, not ${project}`,
        'a scratchpad links work of its own project',
      );
    }
    if ((await projects.deliveries.load(identity.key, identity.seq)) === undefined) {
      throw notFound(`${id} doesn't exist`);
    }
    return { anchors, delivery: id };
  };

  /**
   * Return a pad to active after its artifact was refused. The refusal is what
   * the caller needs to see, so a failure here only leaves the pad locked, as an
   * interrupted freeze does.
   */
  const releaseRefusedFreeze = async (staged: Scratchpad): Promise<void> => {
    try {
      if ((await artifacts.findBySourceScratch(staged.id)) !== undefined) {
        return;
      }
      await scratchpads.replace(
        { ...staged, freezingAt: null, updatedAt: stampAfter(staged.updatedAt) },
        staged.updatedAt,
      );
    } catch {
      // The next freeze resumes from the locked pad.
    }
  };

  const mutate = async (
    id: string,
    guard: ScratchpadMutationGuard,
    change: (scratchpad: Scratchpad) => Scratchpad,
  ): Promise<Scratchpad> => {
    const current = await loadRequired(id);
    assertWorking(current);
    assertGuard(current, guard.expectedUpdatedAt);
    const replacement = {
      ...change(current),
      updatedAt: stampAfter(current.updatedAt),
    };
    await scratchpads.replace(replacement, current.updatedAt);
    return replacement;
  };

  return {
    async agendaAdd(
      id: string,
      input: ScratchpadMutationGuard & { content: string },
    ): Promise<Scratchpad> {
      if (input.content.trim() === '') {
        throw validation('agenda content is required');
      }
      return mutate(id, input, (scratchpad) => ({
        ...scratchpad,
        agenda: [
          ...scratchpad.agenda,
          {
            content: input.content.trim(),
            number: scratchpad.agenda.length + 1,
            reason: null,
            state: 'open',
          },
        ],
      }));
    },

    async agendaComplete(
      id: string,
      input: ScratchpadMutationGuard & { number: number },
    ): Promise<Scratchpad> {
      return mutate(id, input, (scratchpad) => ({
        ...scratchpad,
        agenda: transitionAgenda(scratchpad.agenda, input.number, 'done'),
      }));
    },

    async agendaSupersede(
      id: string,
      input: ScratchpadMutationGuard & { number: number; reason: string },
    ): Promise<Scratchpad> {
      if (input.reason.trim() === '') {
        throw validation('superseding an Agenda item requires a reason');
      }
      return mutate(id, input, (scratchpad) => ({
        ...scratchpad,
        agenda: transitionAgenda(
          scratchpad.agenda,
          input.number,
          'superseded',
          input.reason.trim(),
        ),
      }));
    },

    async checkpoint(
      id: string,
      input: ScratchpadMutationGuard & { content: string },
    ): Promise<Scratchpad> {
      if (input.content.trim() === '') {
        throw validation('checkpoint content is required');
      }
      return mutate(id, input, (scratchpad) => ({
        ...scratchpad,
        journal: [
          ...scratchpad.journal,
          {
            at: clock(),
            content: input.content.trim(),
            number: scratchpad.journal.length + 1,
          },
        ],
      }));
    },

    async create(input: {
      project: string;
      title: string;
      anchors?: string[];
    }): Promise<Scratchpad> {
      if (input.title.trim() === '') {
        throw validation('scratchpad create requires a title');
      }
      const project = (await projects.loadProjects()).find(
        (candidate) => candidate.key === input.project,
      );
      if (project === undefined) {
        throw notFound(`project ${input.project} doesn't exist`);
      }
      if (project.archived_at !== null) {
        throw projectArchived(project.key);
      }
      const { anchors: links, delivery } = await resolveLinks(input.anchors ?? [], input.project);
      const timestamp = clock();
      const scratchpad: Scratchpad = {
        agenda: [],
        anchors: links,
        createdAt: timestamp,
        delivery,
        discardReason: null,
        discardedAt: null,
        freezingAt: null,
        id: uuid(),
        journal: [],
        project: input.project,
        title: input.title.trim(),
        updatedAt: timestamp,
      };
      await scratchpads.create(scratchpad);
      return scratchpad;
    },

    async discard(
      id: string,
      input: ScratchpadMutationGuard & { force?: boolean; reason?: string },
    ): Promise<void> {
      const scratchpad = await loadRequired(id);
      assertWorking(scratchpad);
      assertGuard(scratchpad, input.expectedUpdatedAt);
      const open = scratchpad.agenda.filter((item) => item.state === 'open');
      if (open.length > 0 && input.force !== true) {
        throw validation(
          `discard refused with open Agenda items: ${open.map((item) => `${item.number}. ${item.content}`).join('; ')}`,
          'settle the items or retry with force and a reason',
        );
      }
      const reason = input.reason?.trim() || null;
      if (input.force === true && reason === null) {
        throw validation('forced discard requires a reason');
      }
      const stamp = stampAfter(scratchpad.updatedAt);
      await scratchpads.replace(
        { ...scratchpad, discardReason: reason, discardedAt: stamp, updatedAt: stamp },
        scratchpad.updatedAt,
      );
    },

    async freeze(
      id: string,
      input: ScratchpadMutationGuard & { summary: string; tags?: string[] },
    ): Promise<ArtifactRecord & { content: string }> {
      const summary = normalizeSummary(input.summary);
      if (summary === null) {
        throw validation('freeze requires a summary');
      }

      let scratchpad = await scratchpads.load(id);
      const recovered = await artifacts.findBySourceScratch(id);
      if (scratchpad === undefined) {
        if (recovered !== undefined) {
          return recovered;
        }
        throw notFound(`${id} doesn't exist`);
      }
      assertKept(scratchpad);
      assertGuard(scratchpad, input.expectedUpdatedAt);

      if (recovered === undefined && scratchpad.anchors.length > 0) {
        resolveAttachTargetsInSet(
          deriveSet(await projects.loadWorkingSet()),
          scratchpad.anchors,
          scratchpad.project,
        );
      }

      if (scratchpad.freezingAt === null) {
        if (recovered !== undefined) {
          throw freezeConflict(scratchpad, recovered);
        }
        const stamp = stampAfter(scratchpad.updatedAt);
        const staged = { ...scratchpad, freezingAt: stamp, updatedAt: stamp };
        await scratchpads.replace(staged, scratchpad.updatedAt);
        scratchpad = staged;
      }

      const content = encodeScratchpadBody(scratchpad);
      let artifact = recovered;
      if (artifact === undefined) {
        try {
          artifact = await artifacts.create({
            content,
            delivery: scratchpad.delivery,
            expectedScratchUpdatedAt: scratchpad.updatedAt,
            key: scratchpad.project,
            links: scratchpad.anchors,
            sourceScratch: scratchpad.id,
            summary,
            tags: [...new Set(['scratchpad', ...(input.tags ?? [])])],
            title: scratchpad.title,
          });
        } catch (error) {
          if (isCertainRefusal(error)) {
            await releaseRefusedFreeze(scratchpad);
          }
          throw error;
        }
      }
      const artifactId = renderArtifactRef(artifact);
      if (
        artifact.key !== scratchpad.project ||
        artifact.delivery !== scratchpad.delivery ||
        (artifact.content !== stripTrailingNewline(content) &&
          artifact.content !== stripTrailingNewline(legacyScratchpadBody(scratchpad)))
      ) {
        // A conflict tells the caller the pad is editable. Propagate a failed unlock instead.
        await scratchpads.replace(
          { ...scratchpad, freezingAt: null, updatedAt: stampAfter(scratchpad.updatedAt) },
          scratchpad.updatedAt,
          artifactId,
        );
        throw freezeConflict(scratchpad, artifact);
      }
      await scratchpads.delete(scratchpad.id, scratchpad.updatedAt, artifactId);
      return artifact;
    },

    get: (id: string) => loadRequired(id),

    list: (project?: string) => scratchpads.list(project),

    async updateMetadata(
      id: string,
      input: ScratchpadMutationGuard & { title?: string; anchors?: string[] },
    ): Promise<Scratchpad> {
      if (input.title !== undefined && input.title.trim() === '') {
        throw validation('scratchpad title cannot be blank');
      }
      const scratchpad = await loadRequired(id);
      assertKept(scratchpad);
      assertGuard(scratchpad, input.expectedUpdatedAt);
      let anchors = scratchpad.anchors;
      let delivery = scratchpad.delivery;
      if (input.anchors === undefined) {
        assertWorking(scratchpad);
      } else {
        const set = deriveSet(await projects.loadWorkingSet());
        // `--link` replaces the node anchors and the delivery together.
        ({ anchors, delivery } = await resolveLinks(input.anchors, scratchpad.project));
        if (scratchpad.freezingAt !== null) {
          // Only invalid links prove this snapshot cannot create an artifact.
          // Read failures and ordinary interrupted freezes must stay locked.
          let invalidLinks = false;
          try {
            resolveAttachTargetsInSet(set, scratchpad.anchors, scratchpad.project);
          } catch (error) {
            if (!isCertainRefusal(error)) {
              throw error;
            }
            invalidLinks = true;
          }
          if (!invalidLinks) {
            assertWorking(scratchpad);
          }
          if ((await artifacts.findBySourceScratch(id)) !== undefined) {
            throw validation(
              'the scratchpad already has a frozen artifact',
              'run freeze to check whether the artifact matches',
            );
          }
        }
      }
      const replacement = {
        ...scratchpad,
        anchors,
        delivery,
        freezingAt: null,
        title: input.title?.trim() ?? scratchpad.title,
        updatedAt: stampAfter(scratchpad.updatedAt),
      };
      await scratchpads.replace(replacement, scratchpad.updatedAt);
      return replacement;
    },
  };
}

function transitionAgenda(
  agenda: readonly ScratchpadAgendaItem[],
  number: number,
  state: 'done' | 'superseded',
  reason: string | null = null,
): ScratchpadAgendaItem[] {
  const item = agenda.find((candidate) => candidate.number === number);
  if (item === undefined) {
    throw notFound(`Agenda item ${String(number)} doesn't exist`);
  }
  if (item.state !== 'open') {
    throw validation(`Agenda item ${String(number)} is already ${item.state}`);
  }
  return agenda.map((candidate) =>
    candidate.number === number ? { ...candidate, reason, state } : candidate,
  );
}
