import { beforeAll, describe, expect, test } from 'bun:test';

import type { AgreementRecord } from '@mimir/contract';

import { versionsOf } from '../agreements/read';
import { LocalEngine } from '../engine';
import { writeExportedDocument } from '../export';
import type { Store } from '../store';
import { bootPglite } from '../store-postgres/testing';
import { backends, errorOf, postgresInstance, sqliteInstance } from '../testing/conformance';
import { documentSource, textSource } from '../transfer-source';
import { parseTransferDocument } from '../transfer-validate';

beforeAll(bootPglite);

// PGlite starts on its first query, so make one here instead of in the first case.
// Closing returns the instance to the pool that every case draws from.
beforeAll(async () => {
  const { close, store } = await postgresInstance();
  await store.loadProjects();
  await close();
});

const answer: Omit<AgreementRecord, 'number' | 'caller'> = {
  action: 'approve',
  at: '2026-12-20T00:00:00.000Z',
  delivery: 'ABC-d1',
  members: [
    { authorized: false, description: null, id: 'ABC-4', title: 'B' },
    { authorized: true, description: 'Old text\nwith two lines.', id: 'ABC-3', title: 'A' },
  ],
  merge_by: 'operator',
  method: 'squash',
  project: 'ABC',
  reply: 'Yes. Start A.',
  summary: 'Ship both.',
  target: 'main',
  terms: 'One PR',
  time_cap_minutes: 90,
};

async function seed(store: Store) {
  const e = new LocalEngine(store);
  await e.create({ key: 'ABC', name: 'Alphabet', type: 'project' });
  await e.create({ parent: 'ABC', title: 'Plan', type: 'initiative' });
  await e.create({ parent: 'ABC-1', title: 'Phase', type: 'phase' });
  await e.create({ description: 'New text', parent: 'ABC-2', title: 'A', type: 'task' });
  await e.create({ parent: 'ABC-2', title: 'B', type: 'task' });
  await e.deliveryCreate({
    agreement: 'An editable note',
    phase: 'ABC-2',
    tasks: ['ABC-3', 'ABC-4'],
    title: 'Attempt',
  });
}

describe.each(backends)('agreement storage ($name)', ({ make }) => {
  test('an uncapped delivery can use its sole task’s matching approval from before reservation', async () => {
    const { store, close } = await make();
    try {
      const engine = new LocalEngine(store.withCaller('console'));
      const project = 'ABC';
      await engine.create({ key: project, name: 'Alphabet', type: 'project' });
      const initiative = await engine.create({
        parent: project,
        title: 'Plan',
        type: 'initiative',
      });
      const { id: phase } = await engine.create({
        parent: initiative.id,
        title: 'Phase',
        type: 'phase',
      });
      const { id } = await engine.create({ parent: phase, title: 'A', type: 'task' });
      const terms = 'Test the report';
      await engine.recordAgreement({
        action: 'approve',
        authorize: [id],
        members: [{ id, version: (await engine.agreement({ id })).version }],
        merge_by: 'agent',
        method: 'squash',
        reply: 'Yes',
        target: 'main',
        terms,
      });
      const delivery = await engine.deliveryCreate({
        agreement: terms,
        phase,
        tasks: [id],
        title: 'Report',
      });
      const group = { id: delivery.id };
      const task = await engine.agreement({ id });
      expect(task.status).toMatchObject({ merge_by: 'agent', state: 'current' });
      expect((await engine.agreement(group)).status).toEqual(task.status);
      await engine.deliveryUpdate({ ...group, agreement: 'Different terms' });
      expect((await engine.agreement(group)).status.merge_by).toBe('operator');
      await engine.deliveryUpdate({ ...group, agreement: terms, time_cap_minutes: 30 });
      expect((await engine.agreement(group)).status.merge_by).toBe('operator');
      await engine.deliveryUpdate({ ...group, time_cap_minutes: null });
      await engine.deliveryStart(group);
      await engine.start({ id });
      await engine.submit({ id });
      await engine.stage({ id });
      expect((await engine.deliverySubmit(group)).lifecycle).toBe('milestone');
      const past = { ...group, history: true };
      for (const action of ['revoke', 'delegate', 'revoke'] as const) {
        await engine.recordAgreement({
          action,
          members: [{ id, version: (await engine.agreement({ id })).version }],
          reply: action,
        });
      }
      const before = await engine.agreement(past);
      expect(before.history?.map((entry) => entry.number)).toEqual([4, 3, 2, 1]);
      const { id: other } = await engine.create({ parent: phase, title: 'B', type: 'task' });
      for (const ids of [[id, other], [id]]) {
        const members = [];
        for (const taskId of ids) {
          members.push({ id: taskId, version: (await engine.agreement({ id: taskId })).version });
        }
        await engine.recordAgreement({
          action: 'approve',
          authorize: ids,
          members,
          merge_by: 'operator',
          method: 'squash',
          reply: 'Different delivery',
          target: ids.length === 1 ? 'next' : 'main',
          terms,
        });
      }
      await engine.deliveryLand(group);
      const landed = await engine.agreement(past);
      expect(landed.history).toEqual(before.history);
      expect(landed.status).toMatchObject({ authorized: false, merge_by: 'operator', number: 4 });

      // Land leaves the task pointer in place until reopen. Even a later
      // capped answer must not become part of this delivery.
      await engine.recordAgreement({
        action: 'approve',
        authorize: [id],
        members: [{ id, version: (await engine.agreement({ id })).version }],
        merge_by: 'operator',
        method: 'squash',
        reply: 'Yes, with a limit',
        target: 'main',
        terms: 'Another reservation',
        time_cap_minutes: 30,
      });
      expect((await engine.agreement(past)).history).toEqual(landed.history);
      await engine.recordAgreement({
        action: 'approve',
        authorize: [id],
        members: [{ id, version: (await engine.agreement({ id })).version }],
        merge_by: 'operator',
        method: 'squash',
        reply: 'Yes, separately',
        target: 'main',
        terms: 'New work',
      });
      await engine.reopen({ id });
      expect((await engine.agreement(past)).history).toEqual(landed.history);
      const document = await store.export();
      // Closed first, so the copy reuses this PGlite instance instead of booting a second one.
      await close();
      const copy = await make();
      try {
        await copy.store.import(documentSource(document), { dryRun: false, mode: 'fresh' });
        const restored = await new LocalEngine(copy.store).agreement(past);
        expect(restored.history).toEqual(landed.history);
        expect(restored.status).toEqual(landed.status);
      } finally {
        await copy.close();
      }
    } finally {
      await close();
    }
  });

  test('a former member’s next group cannot replace the agreement of the remaining delivery', async () => {
    const { store, close } = await make();
    try {
      await seed(store);
      const engine = new LocalEngine(store.withCaller('console'));
      const { id: c } = await engine.create({ parent: 'ABC-2', title: 'C', type: 'task' });
      const a = 'ABC-3';
      const b = 'ABC-4';
      const delivery = 'ABC-d1';
      const approve = async (ids: string[], first: boolean) => {
        const members = [];
        for (const id of ids) {
          members.push({ id, version: (await engine.agreement({ id })).version });
        }
        return engine.recordAgreement({
          action: 'approve',
          authorize: ids,
          ...(first ? { delivery } : {}),
          members,
          merge_by: 'agent',
          method: 'squash',
          reply: 'Yes',
          target: 'main',
          terms: first ? 'An editable note' : 'Another group',
        });
      };
      await approve([a, b], true);
      await engine.deliveryStart({ id: delivery });
      await engine.update({ delivery: null, id: b });
      expect((await engine.agreement({ id: delivery })).changed).toContain('membership');
      await approve([a], true);
      await engine.start({ id: a });
      await engine.submit({ id: a });
      await engine.stage({ id: a });
      await approve([b, c], false);
      for (const id of [a, delivery]) {
        const view = await engine.agreement({ history: true, id });
        expect(view.status).toMatchObject({ merge_by: 'agent', number: 2, state: 'current' });
        expect(view.history?.map((entry) => entry.number)).toEqual([2, 1]);
      }
      for (const id of [b, c]) {
        expect((await engine.agreement({ id })).status.number).toBe(3);
      }
      expect((await engine.deliverySubmit({ id: delivery })).lifecycle).toBe('milestone');
      // The last answer on the project belongs to the other group.
      await approve([b, c], false);
      await engine.deliveryLand({ id: delivery });
      const past = await engine.agreement({ history: true, id: delivery });
      expect(past.history?.map((entry) => entry.number)).toEqual([2, 1]);
    } finally {
      await close();
    }
  });

  test('a group keeps its order, authorizations and text through every member and the delivery', async () => {
    const { store, close } = await make();
    try {
      await seed(store);
      const first = await store
        .withCaller('device:phone')
        .transact((w) => w.insertAgreement(answer));
      expect(first).toEqual({ ...answer, caller: 'device:phone', number: 1 });
      const next = await store.withCaller('console').transact((w) =>
        w.insertAgreement({
          ...answer,
          action: 'delegate',
          merge_by: 'agent',
          reply: 'You merge.',
        }),
      );
      expect(next).toMatchObject({ caller: 'console', number: 2 });
      await store.readAgreements(async (w) => {
        for (const id of ['ABC-3', 'ABC-4', 'ABC-d1']) {
          expect(await w.agreementHistory(id)).toEqual([next, first]);
        }
        expect(await w.agreementHistory('ABC-3', 'latest')).toEqual([next]);
        expect(await w.agreementHistory('ABC-2')).toEqual([]);
        const latest = await w.agreementLatest(['ABC-2', 'ABC-3', 'ABC-4']);
        expect(latest).toEqual(
          new Map([
            ['ABC-3', next],
            ['ABC-4', next],
          ]),
        );
        expect(latest.get('ABC-3')).toBe(latest.get('ABC-4'));
        expect(await w.agreementDelivery('ABC-d1')).toMatchObject({
          agreement: 'An editable note',
          members: ['ABC-3', 'ABC-4'],
        });
        expect(await w.agreementTasks(['ABC-3'])).toMatchObject([{ description: 'New text' }]);
      });
      const refreshed = {
        ...answer,
        member_only: 'ABC-3',
        members: answer.members.map((member) =>
          member.id === 'ABC-3' ? { ...member, description: 'New text' } : member,
        ),
        reply: 'Approve the new A.',
        summary: null,
      };
      const third = await store.withCaller('console').transact((w) => w.insertAgreement(refreshed));
      const target = await make();
      try {
        let text = '';
        await writeExportedDocument(store, (chunk) => {
          text += chunk;
        });
        await target.store.import(textSource(text, 47), { dryRun: false, mode: 'fresh' });
        const backup = await target.store.export();
        expect(backup.agreements).toStrictEqual([first, next, third]);
        const task = { description: 'New text', id: 'ABC-3', title: 'A' };
        const latest = await target.store.readAgreements((w) => w.agreementLatest([task.id]));
        expect(versionsOf(latest)(task)).toBe(versionsOf(new Map([[task.id, third]]))(task));
        const restored = await target.store
          .withCaller('device:other')
          .transact((w) =>
            w.insertAgreement({ ...refreshed, action: 'revoke', reply: 'I merge.' }),
          );
        expect(restored.number).toBe(4);
        // A later answer to A must not be superseded when B gets a go-ahead.
        const consoleStore = target.store.withCaller('console');
        const separate = await consoleStore.transact((w) =>
          w.insertAgreement({
            ...answer,
            delivery: null,
            members: [answer.members[1]!],
            target: 'next',
            time_cap_minutes: null,
          }),
        );
        const scoped = await consoleStore.transact((w) =>
          w.insertAgreement({
            ...refreshed,
            action: 'authorize',
            member_only: 'ABC-4',
            members: [
              { ...refreshed.members[0]!, authorized: true },
              { ...refreshed.members[1]!, superseded: true },
            ],
          }),
        );
        const copy = await make();
        try {
          await copy.store.import(documentSource(await target.store.export()), {
            dryRun: false,
            mode: 'fresh',
          });
          await copy.store.readAgreements(async (w) => {
            expect(await w.agreementHistory('ABC-3', 'latest')).toEqual([separate]);
            expect(await w.agreementLatest(['ABC-3', 'ABC-4'])).toEqual(
              new Map([
                ['ABC-3', separate],
                ['ABC-4', scoped],
              ]),
            );
          });
        } finally {
          await copy.close();
        }
      } finally {
        await target.close();
      }
    } finally {
      await close();
    }
  });
});

test('an unsigned write, a grant and a hosted run cannot record an agreement', async () => {
  const { store, close } = await sqliteInstance();
  try {
    await seed(store);
    for (const client of [store, store.withCaller('grant:ci'), store.withCaller('agent-run')]) {
      expect(await errorOf(client.transact((w) => w.insertAgreement(answer)))).toMatchObject({
        code: 'validation',
      });
    }
    expect(await store.transact((w) => w.agreementHistory('ABC-3'))).toEqual([]);
  } finally {
    await close();
  }
});

test('a prior format carries no permission and a resume cannot replace a project’s agreement history', async () => {
  const { store, close } = await sqliteInstance();
  const older = await sqliteInstance();
  try {
    await seed(store);
    const first = await store.withCaller('console').transact((w) => w.insertAgreement(answer));
    const second = await store
      .withCaller('console')
      .transact((w) => w.insertAgreement({ ...answer, action: 'delegate', merge_by: 'agent' }));
    const { agreements, ...document } = await store.export();
    expect(agreements).toEqual([first, second]);
    await older.store.import(documentSource({ ...document, schema_version: 24 }), {
      dryRun: false,
      mode: 'fresh',
    });
    expect(await older.store.readAgreements((w) => w.agreementHistory('ABC-3'))).toEqual([]);
    const resume = (records: AgreementRecord[]) =>
      store.import(documentSource({ ...document, agreements: records }), {
        dryRun: false,
        mode: 'resume',
      });
    expect(await resume([second, first])).toMatchObject({ created: 0 });
    expect(
      (await errorOf(resume([first, { ...second, reply: 'Something else' }]))).message,
    ).toContain('already exists and differs');
  } finally {
    await close();
    await older.close();
  }
});

test('import rejects missing or misplaced readiness and landing references', async () => {
  const { store, close } = await sqliteInstance();
  try {
    await seed(store);
    const document = await store.export();
    const member = document.deliveries[0]!.history[0]!;
    const milestone = {
      ...member,
      agreement_number: 1,
      from_value: 'running',
      kind: 'lifecycle' as const,
      task: null,
      to_value: 'milestone',
    };
    for (const entry of [milestone, { ...member, agreement_number: 1 }]) {
      const deliveries = [{ ...document.deliveries[0]!, history: [entry] }];
      expect(() => parseTransferDocument({ ...document, deliveries })).toThrow(
        'milestone approval',
      );
    }
    const end = {
      ...member,
      agreement_through: 1,
      from_value: 'milestone',
      kind: 'lifecycle',
      task: null,
      to_value: 'landed',
    };
    for (const entry of [end, { ...member, agreement_through: 1 }]) {
      const deliveries = [{ ...document.deliveries[0]!, history: [entry], lifecycle: 'landed' }];
      expect(() => parseTransferDocument({ ...document, deliveries })).toThrow('agreement cutoff');
    }
  } finally {
    await close();
  }
});

describe.each(backends)('agreement transfer ($name)', ({ make }) => {
  test('a local approval, handback and later method survive export and restore', async () => {
    const source = await make();
    const target = await make();
    try {
      await seed(source.store);
      const engine = new LocalEngine(source.store.withCaller('device:operator'));
      const { id } = await engine.create({ parent: 'ABC-2', title: 'Report', type: 'task' });
      const members = async () => [{ id, version: (await engine.agreement({ id })).version }];
      const build = { action: 'approve' as const, authorize: [id], terms: 'Check the report.' };
      await engine.recordAgreement({
        ...build,
        local: true,
        members: await members(),
        reply: 'Keep it local.',
      });
      await engine.recordAgreement({
        ...build,
        members: await members(),
        reply: 'Open a PR.',
        target: 'main',
      });
      await engine.recordAgreement({
        action: 'delegate',
        members: await members(),
        method: 'rebase',
        reply: 'Rebase when green.',
      });
      const snapshot = await source.store.export();
      await target.store.import(documentSource(snapshot), { dryRun: false, mode: 'fresh' });
      const restored = new LocalEngine(target.store);
      expect(await restored.agreement({ history: true, id })).toEqual(
        await engine.agreement({ history: true, id }),
      );
    } finally {
      await target.close();
      await source.close();
    }
  });
});
