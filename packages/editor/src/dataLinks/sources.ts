import {
  load as loadEngines,
  Document,
  type DocRange,
  type LinkReference,
  type LinkState,
  type LinkValue,
  type LinkTarget,
  type LinkError,
  type Run,
} from '@usual-office/core';
import { DocIndex, lengthOf, samePlace } from '../doc/model.ts';
import { allParagraphs } from '../doc/parts/indexes.ts';
import { documentHeadings } from '../doc/headings.ts';
import { Canvas } from '@usual-office/core/canvas';
import { Sheets } from '@usual-office/core/sheets';
import { readCanvasAssets, readFile, sheetsId } from '@usual-office/session/indexeddb';
import { workbookAssets } from '@usual-office/session';
import {
  openLatestCanvas,
  openLatestDocument,
  openLatestGrids,
} from '@usual-office/session/indexeddb';
import { resolveSheet, sheetPlaces, type SheetTab } from './sheetSources.ts';

export type Place = {
  id: string;
  name: string;
  kind: 'Heading' | 'Bookmark' | 'Table' | 'Name';
  /** A canvas anchor's frame name (CANVAS-LINK-008). */
  frame?: string;
};
export type Entry = { target: LinkTarget; state: LinkState };
export type Resolution = { value?: LinkValue; error?: LinkError; shown?: string };
export type Query = { book: string; ref: LinkReference; consumer?: string | undefined };
export function shown(name: string, place: string) {
  const title = /^[\p{L}\p{N}]+$/u.test(name) ? name : "'" + name.replaceAll("'", "''") + "'";
  return title + '#' + place;
}
export function parseShown(address: string) {
  const match = /^(?:'((?:[^']|'')+)'|([\p{L}\p{N}]+))#(.+)$/su.exec(address);
  if (match?.[3])
    return { name: match[1]?.replaceAll("''", "'") ?? match[2] ?? '', place: match[3] };
}
/** The document's links, in its order: the body's, then those in tables, notes and the rest. */
export function entries(body: DocIndex): Entry[] {
  const result: Entry[] = [];
  const inline = (p: { id: string; runs?: readonly Run[] | undefined }) => {
    let at = 0;
    for (const r of p.runs ?? []) {
      if (r.object?.kind === 'link')
        result.push({ target: { object: { paragraph: p.id, at } }, state: r.object });
      at += r.text.length;
    }
  };
  const top = new Set<string>();
  for (const b of body.doc.blocks)
    if (b.kind === 'linked') result.push({ target: { block: b.id }, state: b });
    else if (b.kind === 'paragraph') {
      top.add(b.id);
      inline(b);
    }
  for (const p of allParagraphs(body).paragraphs) if (!top.has(p.id)) inline(p);
  return result;
}
export function places(body: DocIndex): Place[] {
  const index = allParagraphs(body);
  const items: { place: Place; position: number; offset: number }[] = [];
  function add(id: string, name: string, kind: Place['kind'], p: string, offset = 0) {
    items.push({ place: { id, name, kind }, position: index.indexOf(p), offset });
  }
  for (const b of body.doc.bookmarks ?? [])
    if (!b.range.deleted) add(b.id, b.name, 'Bookmark', b.range.from.paragraph, b.range.from.at);
  for (const h of documentHeadings(index)) add(h.paragraph, h.text, 'Heading', h.paragraph);
  let n = 0;
  for (const { table } of body.tables.values()) {
    n++;
    add(
      table.id,
      table.title || 'Table ' + n,
      'Table',
      table.rows[0]?.cells[0]?.paragraphs[0]?.id ?? '',
    );
  }
  return items
    .toSorted((a, b) => a.position - b.position || a.offset - b.offset)
    .map((i) => i.place);
}
function sourceFromModel(model: Document, meta: { name: string; book: string }) {
  const body = new DocIndex(model.view()),
    index = allParagraphs(body),
    locations = places(body);
  const links = entries(body).filter(({ target }) => {
    if (!('object' in target)) return false;
    const p = index.paragraph(target.object.paragraph);
    let at = 0;
    for (const run of p?.runs ?? []) {
      if (at === target.object.at) return !run.deleted;
      at += run.text.length;
    }
    return false;
  });
  function dependencies(id: string) {
    const table = body.tables.get(id);
    const range = model.resolveAnchor(id)?.range;
    return links
      .filter(({ target }) => {
        if (!('object' in target)) return false;
        if (table) return body.cells.get(target.object.paragraph)?.grid === table;
        return (
          range &&
          index.compare(range.from, target.object) <= 0 &&
          index.compare(target.object, range.to) < 0
        );
      })
      .map((l) => l.state.link);
  }
  return { model, locations, dependencies, name: meta.name, book: meta.book };
}
function source(file: NonNullable<Awaited<ReturnType<typeof readFile>>>) {
  return sourceFromModel(
    Document.fromJson(file.content, { assets: workbookAssets(file.book) }),
    file,
  );
}
/** A sheet tab's record as the tab, with the workbook's sheets read from storage. */
async function storedSheet(
  record: NonNullable<Awaited<ReturnType<typeof readFile>>>,
  read = readFile,
) {
  if (!record.sheet) return undefined;
  const tab: SheetTab = { id: record.id, name: record.name, sheet: record.sheet };
  if (read === readFile) {
    const workbook = await openLatestGrids(record.book);
    return workbook ? { tab, workbook } : undefined;
  }
  const [sheets] = await Promise.all([
    read(sheetsId(record.book)),
    loadEngines({ engines: ['sheets'] }),
  ]);
  if (!sheets) return undefined;
  return {
    tab,
    workbook: Sheets.fromJson(sheets.content, { assets: workbookAssets(record.book) }),
  };
}
/**
 * A canvas's anchors (CANVAS-LINK-008): named ones, then hidden ones (`_Ref1`), each in page,
 * frame and source order, with its frame's name.
 */
export function canvasPlaces(canvas: Canvas): Place[] {
  const frames = canvas.pages().flatMap((p) => canvas.frames({ page: p.id }));
  const order = new Map(frames.map((f, i) => [f.id, i]));
  const trees = new Map<string, Map<string, number>>();
  const at = (frame: string, element: string) => {
    let tree = trees.get(frame);
    if (!tree) {
      tree = new Map(canvas.elementTree(frame).map((e, i) => [e.id, i]));
      trees.set(frame, tree);
    }
    return tree.get(element) ?? Number.MAX_SAFE_INTEGER;
  };
  const last = Number.MAX_SAFE_INTEGER;
  return canvas
    .anchors()
    .filter((a) => order.has(a.frame))
    .toSorted(
      (a, b) =>
        Number(a.name.startsWith('_')) - Number(b.name.startsWith('_')) ||
        (order.get(a.frame) ?? last) - (order.get(b.frame) ?? last) ||
        at(a.frame, a.element) - at(b.frame, b.element),
    )
    .map((a) => ({
      id: a.id,
      name: a.name,
      kind: 'Bookmark' as const,
      frame: frames.find((f) => f.id === a.frame)?.name ?? '',
    }));
}

type StoredRecord = NonNullable<Awaited<ReturnType<typeof readFile>>>;

/** A canvas tab's file from storage, its pictures' bytes included (for a picture's value). */
async function storedCanvas(record: StoredRecord) {
  const [, assets] = await Promise.all([
    loadEngines({ engines: ['canvas'] }),
    readCanvasAssets(record),
  ]);
  return Canvas.fromJson(record.content, assets);
}

// Shared by every editor on the page: a cache keyed by tab and save, the same for all.
/** Canvases opened for reading text, by tab, with the save they were read at. */
const textCanvases = new Map<string, { saved: string; canvas: Canvas }>();
/** How many stored canvases stay open for reads. */
const TEXT_CANVASES = 4;

/**
 * A canvas tab's file from storage for reading anchors and text (CANVAS-LINK-004): without its
 * assets' bytes, opened once per save of the tab and kept for the next reads. Owned here: not
 * to be freed by the caller.
 */
function textCanvas(record: StoredRecord): Canvas {
  const saved = `${record.updatedAt}:${record.content.length}`;
  const known = textCanvases.get(record.id);
  if (known?.saved === saved) {
    textCanvases.delete(record.id);
    textCanvases.set(record.id, known);
    return known.canvas;
  }
  known?.canvas.free();
  textCanvases.delete(record.id);
  const file = JSON.parse(record.content) as { assets?: unknown };
  // Assets' bytes are records of their own; the text an anchor gives needs none of them.
  file.assets = [];
  const canvas = Canvas.fromJson(JSON.stringify(file));
  textCanvases.set(record.id, { saved, canvas });
  for (const [id, old] of textCanvases) {
    if (textCanvases.size <= TEXT_CANVASES) break;
    old.canvas.free();
    textCanvases.delete(id);
  }
  return canvas;
}

/** What a link to a canvas anchor gives (CANVAS-LINK-007, -008). */
export function resolveCanvas(canvas: Canvas, name: string, anchor: string): Resolution {
  const found = canvas.anchors().find((a) => a.id === anchor);
  if (!found) return { error: 'missingAddress' };
  try {
    // The canvas engine gives the same value as LINK-VALUE-001, typed apart.
    return { value: canvas.linkValue(anchor) as LinkValue, shown: shown(name, found.name) };
  } catch {
    return { error: 'missingAddress' };
  }
}

/**
 * A stored canvas anchor's value: read without asset bytes; a picture's value (whose bytes it
 * gives) read again from the file with them.
 */
async function resolveStoredCanvas(record: StoredRecord, anchor: string): Promise<Resolution> {
  await loadEngines({ engines: ['canvas'] });
  const canvas = textCanvas(record);
  if (!canvas.anchors().some((a) => a.id === anchor)) return { error: 'missingAddress' };
  try {
    const value = canvas.linkValue(anchor);
    if (value.type !== 'picture') return resolveCanvas(canvas, record.name, anchor);
  } catch {
    /* A picture: its asset is not in the text read. */
  }
  using full = await storedCanvas(record);
  return resolveCanvas(full, record.name, anchor);
}

export async function listPlaces(book: string, file: string) {
  const docOpened = await openLatestDocument(file);
  if (docOpened) {
    try {
      if (docOpened.record.book !== book) return [];
      return sourceFromModel(docOpened.model, docOpened.record).locations;
    } finally {
      docOpened.model.free();
    }
  }
  const canvasOpened = await openLatestCanvas(file, { withAssets: false });
  if (canvasOpened) {
    try {
      if (canvasOpened.record.book !== book) return [];
      return canvasPlaces(canvasOpened.canvas);
    } finally {
      canvasOpened.canvas.free();
    }
  }
  const record = await readFile(file);
  if (record?.book !== book || record.kind === 'sheets') return [];
  if (record.kind === 'canvas' || record.kind === 'html') {
    await loadEngines({ engines: ['canvas'] });
    return canvasPlaces(textCanvas(record));
  }
  // A slide or object as a link's target comes with SLIDES-TAB-006.
  if (record.kind === 'slides') return [];
  if (record.kind === 'sheet') {
    const sheet = await storedSheet(record);
    if (!sheet) return [];
    try {
      return sheetPlaces(sheet.workbook, sheet.tab);
    } finally {
      sheet.workbook.free();
    }
  }
  await loadEngines({ engines: ['docs'] });
  const s = source(record);
  try {
    return s.locations;
  } finally {
    s.model.free();
  }
}
/** One IndexedDB read and one engine handle per source for the whole batch. */
export async function resolveBatch(queries: Query[], read = readFile): Promise<Resolution[]> {
  const cache = new Map<string, Promise<ReturnType<typeof source> | undefined>>();
  // A sheet tab's record and the workbook's sheets, read once per workbook for the batch.
  const records = new Map<string, ReturnType<typeof read>>();
  const books = new Map<string, Promise<Sheets | undefined>>();
  function record(file: string) {
    let p = records.get(file);
    if (!p) {
      p = read(file);
      records.set(file, p);
    }
    return p;
  }
  const useDirectBinary = read === readFile;
  function sheets(book: string) {
    let p = books.get(book);
    if (!p) {
      p = useDirectBinary
        ? openLatestGrids(book)
        : Promise.all([read(sheetsId(book)), loadEngines({ engines: ['sheets'] })]).then(([f]) =>
            f ? Sheets.fromJson(f.content, { assets: workbookAssets(book) }) : undefined,
          );
      books.set(book, p);
    }
    return p;
  }
  function load(file: string) {
    let p = cache.get(file);
    if (!p) {
      p = useDirectBinary
        ? openLatestDocument(file).then((opened) =>
            opened ? sourceFromModel(opened.model, opened.record) : undefined,
          )
        : record(file).then(async (f) => {
            if (!f || (f.kind && f.kind !== 'doc')) return undefined;
            await loadEngines({ engines: ['docs'] });
            return source(f);
          });
      cache.set(file, p);
    }
    return p;
  }
  async function cycle(
    ref: LinkReference,
    path: Set<string>,
    checked: Set<string>,
  ): Promise<boolean> {
    if (!('anchor' in ref.at) || !ref.part) return false;
    const key = JSON.stringify([ref.part, ref.at.anchor]);
    if (path.has(key)) return true;
    if (checked.has(key)) return false;
    const s = await load(ref.part);
    if (s?.book !== ref.file) return false;
    path.add(key);
    try {
      for (const dep of s.dependencies(ref.at.anchor))
        if (dep.file === ref.file && (await cycle(dep, path, checked))) return true;
      checked.add(key);
      return false;
    } finally {
      path.delete(key);
    }
  }
  try {
    return await Promise.all(
      queries.map(async ({ ref, consumer, book }): Promise<Resolution> => {
        if (ref.file !== book || !ref.part) return { error: 'missingFile' };
        const stored = await record(ref.part);
        if (stored?.kind === 'sheet' && stored.sheet && stored.book === book) {
          const workbook = await sheets(book);
          if (!workbook) return { error: 'missingFile' };
          const tab = { id: stored.id, name: stored.name, sheet: stored.sheet };
          return resolveSheet(workbook, tab, ref);
        }
        if (stored?.kind === 'slides') return { error: 'missingAddress' };
        if ((stored?.kind === 'canvas' || stored?.kind === 'html') && stored.book === book) {
          if (!('anchor' in ref.at)) return { error: 'missingAddress' };
          if (ref.part === consumer) return { error: 'cycle' };
          return resolveStoredCanvas(stored, ref.at.anchor);
        }
        const s = await load(ref.part);
        if (s?.book !== book) return { error: 'missingFile' };
        if (!('anchor' in ref.at)) return { error: 'missingAddress' };
        const id = ref.at.anchor;
        let value: LinkValue;
        try {
          value = s.model.linkValue(id);
        } catch {
          return { error: 'missingAddress' };
        }
        if (ref.part === consumer || (await cycle(ref, new Set(), new Set())))
          return { error: 'cycle' };
        const name = s.locations.find((p) => p.id === id)?.name ?? id;
        return { value, shown: shown(s.name, name) };
      }),
    );
  } finally {
    for (const p of cache.values()) (await p)?.model.free();
    for (const p of books.values()) (await p)?.free();
  }
}
function sameRange(a: DocRange, b: DocRange) {
  return samePlace(a.from, b.from) && samePlace(a.to, b.to);
}
export function exactAnchor(index: DocIndex, range: DocRange) {
  const existing = index.doc.bookmarks?.find((b) => !b.range.deleted && sameRange(b.range, range));
  if (existing) return existing.id;
  const h = documentHeadings(index).find((heading) => heading.paragraph === range.from.paragraph);
  const paragraph = index.paragraph(range.from.paragraph);
  if (
    h &&
    paragraph &&
    range.to.paragraph === h.paragraph &&
    (range.from.at === range.to.at || (range.from.at === 0 && range.to.at === lengthOf(paragraph)))
  )
    return h.paragraph;
  return undefined;
}
