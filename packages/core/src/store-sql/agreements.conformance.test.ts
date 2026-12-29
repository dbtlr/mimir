import { beforeAll, describe, expect, test } from 'bun:test';

import type { AgreementRecord } from '@mimir/contract';

import { versionsOf } from '../agreements/read';
import { LocalEngine } from '../engine';
import { writeExportedDocument } from '../export';
import type { Store } from '../store';
import { bootPglite } from '../store-postgres/testing';
import { backends, errorOf, sqliteInstance } from '../testing/conformance';
import { documentSource, textSource } from '../transfer-source';

beforeAll(bootPglite);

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
