// New workbooks, made in a backend (decision 0046): blank, imported, from a workbook file, or a
// copy of one open; and an open workbook written as one file (DOCS-BOOK-010).

import { load, type AssetStore } from '@usual-office/core';
import type { Backend, CanvasAsset, Content } from '@usual-office/core/backend';
import type { BookValue, Tab } from '@usual-office/core/book';
import { Canvas } from '@usual-office/core/canvas';
import {
  makeWorkbookFile,
  workbookFileAssets,
  type WorkbookFile,
  type WorkbookFileTab,
} from '@usual-office/core/io';
import { Sheets } from '@usual-office/core/sheets';
import { Deck } from '@usual-office/core/slides';
import { AssetStore as Store } from '@usual-office/core';
import type { Session } from '@usual-office/session';

import { canvasKind, noteImport, slidesKind, tabFiles } from './files.ts';
import type { Preferences } from '../preferences.ts';

/** Where a new workbook opens: its ID and the tab shown first. */
export type Created = { book: string; id: string };

export type { WorkbookFile, WorkbookFileTab };

function found<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('There is no such tab.');
  return value;
}

const timezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Makes the workbook, and gives its log the asset bytes its content names. */
async function create(
  backend: Backend,
  book: BookValue,
  contents: Content[],
  assets?: AssetStore,
): Promise<void> {
  await backend.create(book, contents);
  if (!assets?.size) return;
  const log = backend.open(book.id);
  try {
    for (const [, bytes] of assets.entries()) await log.assets.put(bytes);
  } finally {
    await log[Symbol.asyncDispose]();
  }
}

/** A new workbook of one document. */
export async function createWorkbook(
  backend: Backend,
  content: string,
  importedName?: string,
  note?: string,
  assets?: AssetStore,
  preferences?: Preferences,
): Promise<Created> {
  const book = crypto.randomUUID();
  const id = crypto.randomUUID();
  const tab: Tab = { id, kind: 'document', name: importedName || 'Document 1' };
  await create(
    backend,
    { id: book, name: importedName || 'Untitled workbook', timezone: timezone(), tabs: [tab] },
    [{ of: id, json: content }],
    assets,
  );
  if (note) noteImport(id, note, preferences);
  return { book, id };
}

/** A new workbook of a document and a sheet, the grids given. */
export async function createSheetWorkbook(
  backend: Backend,
  content: string,
  name: string,
  grids: Sheets,
): Promise<Created> {
  const book = crypto.randomUUID();
  const doc = crypto.randomUUID();
  const id = crypto.randomUUID();
  const sheet = found(grids.sheets()[0]);
  await create(
    backend,
    {
      id: book,
      name,
      timezone: timezone(),
      tabs: [
        { id: doc, kind: 'document', name: 'Document 1' },
        { id, kind: 'sheet', name: sheet.name, part: sheet.id },
      ],
    },
    [
      { of: doc, json: content },
      { of: 'sheets', json: grids.toJson() },
    ],
    grids.assetStore,
  );
  return { book, id };
}

/** A canvas's or deck's content without its asset bytes, and its assets, kept in `store`. */
function apart(engine: Canvas | Deck, store: AssetStore) {
  return {
    json: engine.toJson({ assetData: false }),
    assets: engine.assets().flatMap(({ id }): CanvasAsset[] => {
      const bytes = engine.assetBytes(id);
      return bytes ? [{ id, asset: store.put(bytes) }] : [];
    }),
  };
}

/** A new workbook of one slides tab, both named `name` (SLIDES-TAB-005). */
export async function createSlidesWorkbook(
  backend: Backend,
  deck: Deck,
  name: string,
  note?: string,
  preferences?: Preferences,
): Promise<Created> {
  const book = crypto.randomUUID();
  const id = crypto.randomUUID();
  const store = new Store();
  await create(
    backend,
    { id: book, name, timezone: timezone(), tabs: [{ id, kind: 'slides', name }] },
    [{ of: id, ...apart(deck, store) }],
    store,
  );
  if (note) noteImport(id, note, preferences);
  return { book, id };
}

/** The kinds of blank workbook `createBlank` makes. */
export type BlankKind = 'document' | 'sheet' | 'slides' | 'canvas';

/** A new, blank workbook of one tab of `kind`. */
export async function createBlank(backend: Backend, kind: BlankKind): Promise<Created> {
  await load({ engines: ['book'] });
  if (kind === 'document') {
    const { Document } = await import('@usual-office/core/docs');
    await load({ engines: ['docs'] });
    using blank = Document.create();
    return createWorkbook(backend, blank.toJson());
  }
  if (kind === 'slides') {
    await load({ engines: ['slides'] });
    using deck = Deck.create();
    return createSlidesWorkbook(backend, deck, 'Presentation 1');
  }
  const book = crypto.randomUUID();
  const id = crypto.randomUUID();
  if (kind === 'sheet') {
    await load({ engines: ['sheets'] });
    using grids = Sheets.create();
    const sheet = found(grids.sheets()[0]);
    await create(
      backend,
      {
        id: book,
        name: 'Untitled workbook',
        timezone: timezone(),
        tabs: [{ id, kind: 'sheet', name: sheet.name, part: sheet.id }],
      },
      [{ of: 'sheets', json: grids.toJson() }],
    );
    return { book, id };
  }
  await load({ engines: ['canvas'] });
  using canvas = Canvas.create();
  const store = new Store();
  await create(
    backend,
    {
      id: book,
      name: 'Untitled workbook',
      timezone: timezone(),
      tabs: [{ id, kind: 'canvas', name: 'Canvas 1' }],
    },
    [{ of: id, ...apart(canvas, store) }],
    store,
  );
  return { book, id };
}

/** A new workbook of an `.xlsx`'s sheets. */
export async function importExcelWorkbook(
  backend: Backend,
  content: string,
  name: string,
  note?: string,
  assets?: AssetStore,
  preferences?: Preferences,
): Promise<Created> {
  await Promise.all([load({ engines: ['book'] }), load({ engines: ['sheets'] })]);
  using imported = Sheets.fromJson(content);
  const book = crypto.randomUUID();
  const tabs: Tab[] = imported.sheets().map((s) => ({
    id: crypto.randomUUID(),
    kind: 'sheet',
    name: s.name,
    part: s.id,
    ...(s.color && { color: s.color }),
    ...(s.hidden && { hidden: true }),
  }));
  const active = found(tabs.find((t) => !t.hidden) ?? tabs[0]);
  await create(
    backend,
    { id: book, name, timezone: timezone(), tabs },
    [{ of: 'sheets', json: content }],
    assets,
  );
  if (note) noteImport(active.id, note, preferences);
  return { book, id: active.id };
}

/**
 * Every link to this workbook's tabs in this JSON, pointed at the new workbook and its tabs.
 */
export function relinked(json: string, from: string, to: string, ids: ReadonlyMap<string, string>) {
  if (!json.includes(from) && ![...ids.keys()].some((id) => json.includes(id))) return json;
  const tab = (id: unknown) => (typeof id === 'string' ? ids.get(id) : undefined);
  return JSON.stringify(
    JSON.parse(json, (_key, value: unknown) => {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
      const fields = value as {
        file?: unknown;
        part?: unknown;
        kind?: unknown;
        tab?: unknown;
        workbook?: unknown;
        library?: unknown;
        component?: unknown;
      };
      const out: Record<string, unknown> = {};
      const part = tab(fields.part);
      if (part !== undefined) out.part = part;
      if (fields.file === from) out.file = to;
      if (fields.kind === 'library' && tab(fields.tab) !== undefined) out.tab = tab(fields.tab);
      if (fields.kind === 'copy' && fields.workbook === from) {
        out.workbook = to;
        if (tab(fields.tab) !== undefined) out.tab = tab(fields.tab);
      }
      if (typeof fields.component === 'string' && tab(fields.library) !== undefined)
        out.library = tab(fields.library);
      return Object.keys(out).length ? { ...value, ...out } : value;
    }),
  );
}

/** A new workbook from a workbook file, with its links pointed at its own tabs. */
export async function openWorkbookFile(backend: Backend, file: WorkbookFile): Promise<Created> {
  const { book, id } = await fromFile(backend, file);
  return { book, id };
}

async function fromFile(
  backend: Backend,
  file: WorkbookFile,
): Promise<Created & { ids: Map<string, string> }> {
  const loaders: Promise<void>[] = [load({ engines: ['book'] })];
  if (file.tabs.some((t) => canvasKind(t.kind))) loaders.push(load({ engines: ['canvas'] }));
  if (file.tabs.some((t) => slidesKind(t.kind))) loaders.push(load({ engines: ['slides'] }));
  await Promise.all(loaders);
  const book = crypto.randomUUID();
  const store = new Store();
  workbookFileAssets(file, store);
  const ids = new Map(file.tabs.map((t) => [t.id, crypto.randomUUID()]));
  const from = file.id;
  const tabs: Tab[] = [];
  const contents: Content[] = [];
  for (const t of file.tabs) {
    const id = found(ids.get(t.id));
    const kind =
      t.kind === 'sheet' || canvasKind(t.kind) || slidesKind(t.kind) ? t.kind : 'document';
    tabs.push({
      id,
      kind,
      name: t.name,
      ...(t.kind === 'sheet' && t.part && { part: t.part }),
      ...(t.group && { group: t.group }),
      ...(t.color && { color: t.color }),
      ...(t.hidden && t.kind === 'sheet' && { hidden: true }),
    });
    if (canvasKind(t.kind)) {
      using canvas = Canvas.fromJson(relinked(t.canvas ?? '', from, book, ids), undefined, {
        assets: store,
      });
      contents.push({ of: id, ...apart(canvas, store) });
    } else if (slidesKind(t.kind)) {
      using deck = Deck.fromJson(t.slides ?? '', undefined, { assets: store });
      contents.push({ of: id, ...apart(deck, store) });
    } else if (t.kind !== 'sheet') {
      contents.push({ of: id, json: relinked(t.content ?? '', from, book, ids) });
    }
  }
  if (file.sheets !== null)
    contents.push({ of: 'sheets', json: relinked(file.sheets, from, book, ids) });
  await create(backend, { id: book, name: file.name, timezone: timezone(), tabs }, contents, store);
  const active = found(tabs.find((t) => !t.hidden) ?? tabs[0]);
  return { book, id: active.id, ids };
}

/** Each tab's file as an engine open, or opened for it, gives it. */
export async function withEngine<T>(
  session: Session,
  target: string,
  read: (engine: unknown) => T,
): Promise<T | undefined> {
  const wasOpen = session.has(target);
  const opened = await session.open(target);
  if (!opened) return undefined;
  try {
    return read(opened.engine);
  } finally {
    opened.close();
    if (!wasOpen) opened.engine.free?.();
  }
}

const json = (engine: unknown) => (engine as { toJson(): string }).toJson();
const withAssets = (engine: unknown) =>
  (engine as { toJsonWithAssets(): string }).toJsonWithAssets();

/** The workbook as one file: its tabs in order, each tab's content, and the grids. */
export async function workbookFile(session: Session): Promise<WorkbookFile> {
  await session.flush().catch(() => undefined);
  const files = tabFiles(session);
  const sheets = files.some((t) => t.sheet)
    ? ((await withEngine(session, 'sheets', json)) ?? null)
    : null;
  const tabs: WorkbookFileTab[] = [];
  for (const t of files) {
    const shared = {
      id: t.id,
      name: t.name,
      ...(t.group && { group: t.group }),
      ...(t.color && { color: t.color }),
      ...(t.hidden && { hidden: true }),
    };
    if (t.sheet) tabs.push({ ...shared, kind: 'sheet', part: t.sheet });
    else if (canvasKind(t.kind))
      tabs.push({
        ...shared,
        kind: t.kind,
        canvas: (await withEngine(session, t.id, withAssets)) ?? '',
      });
    else if (slidesKind(t.kind))
      tabs.push({
        ...shared,
        kind: 'slides',
        slides: (await withEngine(session, t.id, withAssets)) ?? '',
      });
    else
      tabs.push({
        ...shared,
        kind: 'document',
        content: (await withEngine(session, t.id, json)) ?? '',
      });
  }
  return makeWorkbookFile({
    id: session.id,
    name: session.workbook.book.value.name,
    tabs,
    sheets,
    assets: session.assets,
  });
}

/** A copy of the workbook, "Copy of" its name, its links pointed at its own tabs. */
export async function copyWorkbook(session: Session, active: string): Promise<Created> {
  const file = await workbookFile(session);
  const created = await fromFile(session.backend, { ...file, name: 'Copy of ' + file.name });
  return { book: created.book, id: created.ids.get(active) ?? created.id };
}
