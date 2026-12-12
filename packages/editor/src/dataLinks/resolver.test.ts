import { expect, test, vi } from 'vitest';
import { Document } from '@usual-office/core/docs';
import { type LinkReference } from '@usual-office/core/links';
import type { Query, Resolution } from './sources.ts';
import { resolveBatch, shown, type Sources } from './sources.ts';
import { localResolver, type ResolverWorkbook } from './resolver.ts';

function ref(file: string, anchor = 'p1'): LinkReference {
  return { file: 'workbook', part: file, at: { anchor }, shown: shown(file, anchor) };
}
/** A document tab's content: its first paragraph's text, or a link to `link`. */
function record(id: string, link?: LinkReference): { id: string; content: string } {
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
  return { id, content: doc.toJson() };
}

/** A workbook `book` of document tabs as a batch reads it, counting the engines it opens. */
function sourcesOf(
  docs: ReadonlyMap<string, { id: string; content: string } | undefined>,
  book = 'workbook',
) {
  const opened = vi.fn();
  const engines: Document[] = [];
  const sources: Sources = {
    book,
    tabs: () =>
      [...docs.keys()].map((id) => ({ id, name: docs.get(id)?.id ?? id, kind: 'document' })),
    engine(target) {
      const doc = docs.get(target);
      if (!doc) return Promise.resolve(undefined);
      opened(target);
      const engine = Document.fromJson(doc.content);
      engines.push(engine);
      return Promise.resolve(engine);
    },
    done() {
      for (const engine of engines.splice(0)) engine.free();
    },
  };
  return { sources, opened };
}

/** A workbook the resolver reads through, whose changes the test makes. */
function workbookOf(batch: (q: Query[]) => Promise<Resolution[]>) {
  const changes = new Set<() => void>();
  const workbook: ResolverWorkbook = {
    id: 'workbook',
    sources: () => ({ book: 'workbook', tabs: () => [], engine: async () => undefined, done() {} }),
    onChange(listener) {
      changes.add(listener);
      return () => {
        changes.delete(listener);
      };
    },
  };
  return {
    resolver: localResolver(
      () => workbook,
      (q) => batch(q),
    ),
    changes,
  };
}
test('[LINK-RESOLVE-001, LINK-RESOLVE-002, LINK-REF-001, LINK-REF-002, LINK-REF-003] a batch reads one snapshot per source and refreshes its shown name', async () => {
  const { sources, opened } = sourcesOf(new Map([['A', record('Q3]report')]]));
  const out = await resolveBatch(
    [
      { book: 'workbook', ref: ref('A') },
      { book: 'workbook', ref: ref('A', 'gone') },
    ],
    sources,
  );
  expect(opened).toHaveBeenCalledTimes(1);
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
  const values = await resolveBatch(
    [
      { book: 'workbook', ref: ref('A'), consumer: 'C' },
      { book: 'workbook', ref: ref('A'), consumer: 'Z' },
      { book: 'workbook', ref: ref('D') },
    ],
    sourcesOf(docs).sources,
  );
  expect(values[0]?.value).toEqual(values[1]?.value);
  docs.set('C', record('C', ref('A')));
  expect(
    (
      await resolveBatch(
        [{ book: 'workbook', ref: ref('A'), consumer: 'C' }],
        sourcesOf(docs).sources,
      )
    )[0]?.error,
  ).toBe('cycle');
  expect(values[1]?.value).toMatchObject({ paragraphs: [{ text: 'cached' }] });
  expect(values[2]?.error).toBe('missingFile');
});
test('[LINK-RESOLVE-001, LINK-RESOLVE-002] watchers batch initial reads, suppress equal results, and unsubscribe', async () => {
  const batch = vi.fn(async (q: Query[]) => q.map((): Resolution => ({ shown: 'one' })));
  const { resolver, changes } = workbookOf(batch);
  const seen = vi.fn(),
    stop = resolver.watch(ref('A'), seen),
    stop2 = resolver.watch(ref('A', 'b'), seen);
  await vi.waitFor(() => expect(seen).toHaveBeenCalledTimes(2));
  expect(batch).toHaveBeenCalledTimes(1);
  for (const f of changes) f();
  await vi.waitFor(() => expect(batch).toHaveBeenCalledTimes(2));
  expect(seen).toHaveBeenCalledTimes(2);
  stop();
  stop2();
  expect(changes.size).toBe(0);
});

test('[LINK-RESOLVE-002] a change to the workbook reads a watched sheet again, and an unchanged value is not passed on', async () => {
  let text = 'one';
  const batch = vi.fn(async (q: Query[]) => q.map((): Resolution => ({ shown: text })));
  const { resolver, changes } = workbookOf(batch);
  const seen = vi.fn();
  const stop = resolver.watch(ref('Sheet'), seen);
  await vi.waitFor(() => expect(seen).toHaveBeenCalledTimes(1));
  text = 'two';
  for (const f of changes) f();
  await vi.waitFor(() => expect(seen).toHaveBeenCalledTimes(2));
  for (const f of changes) f();
  await vi.waitFor(() => expect(batch).toHaveBeenCalledTimes(3));
  expect(seen).toHaveBeenCalledTimes(2);
  stop();
  expect(changes.size).toBe(0);
});

test('[LINK-ERROR-001] refuse both a foreign workbook and a document outside the named workbook', async () => {
  const { sources, opened } = sourcesOf(new Map([['A', record('A')]]));
  const foreign = { ...ref('A'), file: 'other' };
  expect(await resolveBatch([{ book: 'workbook', ref: foreign }], sources)).toEqual([
    { error: 'missingFile' },
  ]);
  expect(opened).not.toHaveBeenCalled();
  expect(await resolveBatch([{ book: 'other', ref: foreign }], sources)).toEqual([
    { error: 'missingFile' },
  ]);
});
