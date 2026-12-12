import { load as loadEngines } from '@usual-office/core';
import { Document, type DocRange, type LinkTarget, type Run } from '@usual-office/core/docs';
import {
  type LinkReference,
  type LinkState,
  type LinkValue,
  type LinkError,
} from '@usual-office/core/links';
import { DocIndex, lengthOf, samePlace } from '../doc/model.ts';
import { allParagraphs } from '../doc/parts/indexes.ts';
import { documentHeadings } from '../doc/headings.ts';
import { Canvas } from '@usual-office/core/canvas';
import type { Sheets } from '@usual-office/core/sheets';
import type { Tab } from '@usual-office/core/book';
import type { Session } from '@usual-office/session';
import { resolveSheet, sheetPlaces } from './sheetSources.ts';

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
/**
 * What a batch reads a workbook's sources through: its tabs, and the engine of a tab (or of the
 * grids, `sheets`) at the latest revision the reader has, opened for the batch. `done` lets go of
 * what the batch opened. The editor's is its session's (`sessionSources`).
 */
export type Sources = {
  book: string;
  tabs(): readonly Pick<Tab, 'id' | 'name' | 'kind' | 'part'>[];
  engine(target: string): Promise<unknown>;
  done(): void;
};

/** A session's workbook as a batch's sources: engines it opens for the batch are freed after. */
export function sessionSources(session: Session): Sources {
  const opened = new Map<string, Promise<{ engine: unknown; close(): void } | undefined>>();
  return {
    book: session.id,
    tabs: () => session.workbook.book.value.tabs,
    async engine(target) {
      let open = opened.get(target);
      if (!open) {
        const wasOpen = session.has(target);
        open = session.open(target).then(
          (o) =>
            o && {
              engine: o.engine,
              close() {
                o.close();
                if (!wasOpen && !session.has(target)) (o.engine as { free?(): void }).free?.();
              },
            },
          () => undefined,
        );
        opened.set(target, open);
      }
      return (await open)?.engine;
    },
    done() {
      for (const open of opened.values()) void open.then((o) => o?.close());
      opened.clear();
    },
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

/** What a link to a canvas anchor gives (CANVAS-LINK-007, -008). */
export function resolveCanvas(canvas: Canvas, name: string, anchor: string): Resolution {
  const found = canvas.anchors().find((a) => a.id === anchor);
  if (!found) return { error: 'missingAddress' };
  try {
    return { value: canvas.linkValue(anchor) as LinkValue, shown: shown(name, found.name) };
  } catch {
    return { error: 'missingAddress' };
  }
}

/** The places a tab of the workbook offers to link to. */
export async function listPlaces(sources: Sources, file: string): Promise<Place[]> {
  try {
    const tab = sources.tabs().find((t) => t.id === file);
    if (!tab) return [];
    if (tab.kind === 'canvas' || tab.kind === 'html') {
      await loadEngines({ engines: ['canvas'] });
      const canvas = (await sources.engine(tab.id)) as Canvas | undefined;
      return canvas ? canvasPlaces(canvas) : [];
    }
    // A slide or object as a link's target comes with SLIDES-TAB-006.
    if (tab.kind === 'slides') return [];
    if (tab.kind === 'sheet') {
      if (!tab.part) return [];
      const grids = (await sources.engine('sheets')) as Sheets | undefined;
      return grids ? sheetPlaces(grids, { id: tab.id, name: tab.name, sheet: tab.part }) : [];
    }
    await loadEngines({ engines: ['docs'] });
    const model = (await sources.engine(tab.id)) as Document | undefined;
    return model ? sourceFromModel(model, { name: tab.name, book: sources.book }).locations : [];
  } finally {
    sources.done();
  }
}

/** One engine per source for the whole batch, read at the latest revision the sources have. */
export async function resolveBatch(queries: Query[], sources: Sources): Promise<Resolution[]> {
  const book = sources.book;
  const tabs = sources.tabs();
  const docs = new Map<string, Promise<ReturnType<typeof sourceFromModel> | undefined>>();
  function load(file: string) {
    let p = docs.get(file);
    if (!p) {
      const tab = tabs.find((t) => t.id === file);
      p =
        !tab || tab.kind !== 'document'
          ? Promise.resolve(undefined)
          : loadEngines({ engines: ['docs'] })
              .then(() => sources.engine(file))
              .then((model) =>
                model ? sourceFromModel(model as Document, { name: tab.name, book }) : undefined,
              );
      docs.set(file, p);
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
      queries.map(async ({ ref, consumer, book: of }): Promise<Resolution> => {
        if (ref.file !== of || of !== book || !ref.part) return { error: 'missingFile' };
        const tab = tabs.find((t) => t.id === ref.part);
        if (tab?.kind === 'sheet' && tab.part) {
          await loadEngines({ engines: ['sheets'] });
          const grids = (await sources.engine('sheets')) as Sheets | undefined;
          if (!grids) return { error: 'missingFile' };
          return resolveSheet(grids, { id: tab.id, name: tab.name, sheet: tab.part }, ref);
        }
        if (tab?.kind === 'slides') return { error: 'missingAddress' };
        if (tab?.kind === 'canvas' || tab?.kind === 'html') {
          if (!('anchor' in ref.at)) return { error: 'missingAddress' };
          if (ref.part === consumer) return { error: 'cycle' };
          await loadEngines({ engines: ['canvas'] });
          const canvas = (await sources.engine(tab.id)) as Canvas | undefined;
          if (!canvas) return { error: 'missingFile' };
          return resolveCanvas(canvas, tab.name, ref.at.anchor);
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
    sources.done();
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
