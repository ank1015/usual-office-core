import { expect, test, vi } from 'vitest';
import { Document, type LinkReference } from '@usual-office/core';
import { resolveBatch, shown } from './sources.ts';
import { localResolver } from './resolver.ts';
import type { StoredDocument } from '@usual-office/session/indexeddb';

function ref(file: string, anchor = 'p1'): LinkReference {
  return { file: 'workbook', part: file, at: { anchor }, shown: shown(file, anchor) };
}
function record(id: string, link?: LinkReference): StoredDocument {
  using doc = Document.create();
  doc.apply({
    type: 'insertText',
    paragraph: 'p1',
    at: 0,
    text: link ? '\uFFFC' : id,
    ...(link && {
      marks: {
        object: {
          kind: 'link',
          link,
          checked: 1,
          cached: { type: 'text', paragraphs: [{ text: 'cached' }] },
        },
      },
    }),
  });
  return {
    book: 'workbook',
    bookName: 'Test',
    tab: 0,
    id,
    name: id,
    content: doc.toJson(),
    createdAt: 1,
    updatedAt: 2,
    lastOpenedAt: 1,
  };
}
test('[LINK-RESOLVE-001, LINK-RESOLVE-002, LINK-REF-001, LINK-REF-002, LINK-REF-003] a batch reads one snapshot per source and refreshes its shown name', async () => {
  const read = vi.fn(async () => record('Q3]report'));
  const out = await resolveBatch(
    [
      { book: 'workbook', ref: ref('A') },
      { book: 'workbook', ref: ref('A', 'gone') },
    ],
    read,
  );
  expect(read).toHaveBeenCalledTimes(1);
  expect(out[0]).toEqual({
    shown: "'Q3]report'#p1",
    value: { type: 'text', paragraphs: [{ text: 'Q3]report', style: 'Normal' }] },
  });
  expect(out[1]).toEqual({ error: 'missingAddress' });
});
test('[LINK-ERROR-001, LINK-VALUE-002] follow dependencies for cycles and return only the cached text', async () => {
  const docs = new Map([
    ['A', record('A', ref('B'))],
    ['B', record('B', ref('C'))],
    ['C', record('C')],
  ]);
  const read = async (id: string) => docs.get(id);
  const values = await resolveBatch(
    [
      { book: 'workbook', ref: ref('A'), consumer: 'C' },
      { book: 'workbook', ref: ref('A'), consumer: 'Z' },
      { book: 'workbook', ref: ref('D') },
    ],
    read,
  );
  expect(values[0]?.value).toEqual(values[1]?.value);
  docs.set('C', record('C', ref('A')));
  expect(
    (await resolveBatch([{ book: 'workbook', ref: ref('A'), consumer: 'C' }], read))[0]?.error,
  ).toBe('cycle');
  expect(values[1]?.value).toMatchObject({ paragraphs: [{ text: 'cached' }] });
  expect(values[2]?.error).toBe('missingFile');
});
test('[LINK-RESOLVE-001, LINK-RESOLVE-002] watchers batch initial reads, suppress equal results, and unsubscribe', async () => {
  const changes = new Set<(m: { file: string; updatedAt: number }) => void>();
  const batch = vi.fn(async (q: { ref: LinkReference }[]) => q.map(() => ({ shown: 'one' })));
  const resolver = localResolver(
    batch,
    (fn) => {
      changes.add(fn);
      return () => {
        changes.delete(fn);
      };
    },
    () => 'workbook',
  );
  const seen = vi.fn(),
    stop = resolver.watch(ref('A'), seen),
    stop2 = resolver.watch(ref('A', 'b'), seen);
  await vi.waitFor(() => expect(seen).toHaveBeenCalledTimes(2));
  expect(batch).toHaveBeenCalledTimes(1);
  for (const f of changes) f({ file: 'A', updatedAt: 2 });
  await vi.waitFor(() => expect(batch).toHaveBeenCalledTimes(2));
  expect(seen).toHaveBeenCalledTimes(2);
  stop();
  stop2();
  expect(changes.size).toBe(0);
});

test('[LINK-RESOLVE-002] a save of the workbook reads a watched sheet again, and an unchanged value is not passed on', async () => {
  const changes = new Set<(m: { file: string; updatedAt: number; book?: string }) => void>();
  let text = 'one';
  const batch = vi.fn(async (q: { ref: LinkReference }[]) => q.map(() => ({ shown: text })));
  const resolver = localResolver(
    batch,
    (fn) => {
      changes.add(fn);
      return () => {
        changes.delete(fn);
      };
    },
    () => 'workbook',
  );
  const seen = vi.fn();
  const stop = resolver.watch(ref('Sheet'), seen);
  await vi.waitFor(() => expect(seen).toHaveBeenCalledTimes(1));
  // A sheet's save names the workbook's sheets record, not the sheet.
  text = 'two';
  for (const f of changes) f({ file: 'sheets', updatedAt: 2, book: 'workbook' });
  await vi.waitFor(() => expect(seen).toHaveBeenCalledTimes(2));
  for (const f of changes) f({ file: 'sheets', updatedAt: 3, book: 'workbook' });
  await vi.waitFor(() => expect(batch).toHaveBeenCalledTimes(3));
  expect(seen).toHaveBeenCalledTimes(2);
  // Another workbook's save reads nothing.
  for (const f of changes) f({ file: 'other', updatedAt: 4, book: 'elsewhere' });
  await new Promise((r) => setTimeout(r, 10));
  expect(batch).toHaveBeenCalledTimes(3);
  stop();
  expect(changes.size).toBe(0);
});

test('[LINK-ERROR-001] refuse both a foreign workbook and a document outside the named workbook', async () => {
  const read = vi.fn(async () => record('A'));
  const foreign = { ...ref('A'), file: 'other' };
  expect(await resolveBatch([{ book: 'workbook', ref: foreign }], read)).toEqual([
    { error: 'missingFile' },
  ]);
  expect(read).not.toHaveBeenCalled();
  expect(await resolveBatch([{ book: 'other', ref: foreign }], read)).toEqual([
    { error: 'missingFile' },
  ]);
});
