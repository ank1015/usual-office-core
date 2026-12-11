// CHANGE-BACKEND-003: a workbook whose device log follows a log elsewhere. Two devices, each with
// its own IndexedDB, keep copies of one room (`withLocalCache(room, indexedDbBackend(...))`):
// what one device commits there, the other opens and follows, and each opens the room's copy
// again from its own storage.

import { afterAll, afterEach, expect, test, vi } from 'vitest';

import type { CachingBackend } from '@usual-office/core/backend';
import { Document } from '@usual-office/core';

import { withLocalCache } from '../src/cache.ts';
import { memoryBackend } from '../src/memory.ts';
import { openWorkbook, type Session } from '../src/session.ts';
import { installFakeIndexedDb, resetFakeIndexedDb } from './fakeIndexedDb.ts';

afterEach(resetFakeIndexedDb);

/** Each device's way to close its connection. */
const closers: (() => void)[] = [];
// The devices' module graphs are let go, so later test files import the page's own again.
afterAll(() => {
  for (const close of closers) close();
  vi.resetModules();
});

/** A device: its own database, in a module graph of its own, as a page of its own would be. */
async function device(name: string): Promise<CachingBackend> {
  installFakeIndexedDb();
  const factory = globalThis.indexedDB;
  vi.resetModules();
  const core = await import('@usual-office/core');
  await core.load({ engines: [...core.ENGINES] });
  const { indexedDbBackend } = await import('../src/indexeddb/backend.ts');
  closers.push((await import('../src/indexeddb/db.ts')).resetDbForTests);
  return indexedDbBackend({ name, indexedDB: () => factory });
}

const ana = { id: 'u1', kind: 'person', name: 'Ana' } as const;
const ben = { id: 'u2', kind: 'person', name: 'Ben' } as const;
const settle = async (...sessions: Session[]) => {
  for (let i = 0; i < 5; i++) {
    await Promise.all(sessions.map((s) => s.flush()));
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};
const paragraphs = (s: Session) =>
  (
    JSON.parse(s.workbook.engine<Document>('d1')?.toJson() ?? '{}') as {
      doc: { blocks: { runs?: { text: string }[] }[] };
    }
  ).doc.blocks.map((b) => (b.runs ?? []).map((r) => r.text).join(''));

test('[CHANGE-BACKEND-003] a workbook follows a log elsewhere: a new device opens it, and each follows the other', async () => {
  const room = memoryBackend();
  const localA = await device('device-a');
  const a = withLocalCache(room, localA);

  // A workbook made on this device starts the room's log when it opens.
  using doc = Document.create();
  doc.apply({ type: 'setDoc', paragraphs: [{ id: 'p1', style: 'Normal', runs: [] }] });
  await a.create(
    {
      id: 'w1',
      name: 'Notes',
      timezone: 'UTC',
      tabs: [{ id: 'd1', kind: 'document', name: 'Notes' }],
    },
    [{ of: 'd1', json: doc.toJson() }],
  );
  const onA = await openWorkbook({ backend: a, id: 'w1', author: ana });
  onA.edit(
    onA.change().document('d1', { type: 'insertText', paragraph: 'p1', at: 0, text: 'Hello' }),
  );
  await settle(onA);
  expect(await room.open('w1').changesAfter(0)).toHaveLength(1);

  // Another device has none of it: it opens the workbook from the room.
  const localB = await device('device-b');
  const b = withLocalCache(room, localB);
  const onB = await openWorkbook({ backend: b, id: 'w1', author: ben });
  expect(paragraphs(onB)).toEqual(['Hello']);

  // Each follows what the other commits.
  onB.edit(
    onB.change().document('d1', { type: 'insertText', paragraph: 'p1', at: 5, text: ' world' }),
  );
  await settle(onA, onB);
  expect(paragraphs(onA)).toEqual(['Hello world']);
  onA.edit(
    onA.change().document('d1', { type: 'splitParagraph', paragraph: 'p1', at: 11, id: 'p2' }),
  );
  onA.edit(
    onA.change().document('d1', { type: 'insertText', paragraph: 'p2', at: 0, text: 'Second' }),
  );
  await settle(onA, onB);
  expect(paragraphs(onB)).toEqual(['Hello world', 'Second']);
  expect(onA.revision).toBe(4);
  expect(onB.revision).toBe(4);
  await onA.close();
  await onB.close();

  // Opened again, each device's copy is the room's, from its own storage.
  for (const [local, author] of [
    [localA, ana],
    [localB, ben],
  ] as const) {
    await using again = await openWorkbook({ backend: local, id: 'w1', author });
    expect(again.revision).toBe(4);
    expect(paragraphs(again)).toEqual(['Hello world', 'Second']);
  }
});
