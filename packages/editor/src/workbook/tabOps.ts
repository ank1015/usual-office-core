// The workbook's tab structure, changed through its session (decision 0046): each function makes
// one change of the workbook's log (CHANGE-LOG-008), of its book and, for sheet tabs, of its
// grids, with the first content of the tabs it adds. The tabs are edited as a list; the book
// operations between the list before and after are the change.

import { load, type AssetStore } from '@usual-office/core';
import type { CanvasAsset, Content } from '@usual-office/core/backend';
import type { BookChange, Part, Tab } from '@usual-office/core/book';
import { Access, Sheets, type Chart, type Op as SheetOp } from '@usual-office/core/sheets';
import { bookOpsBetween } from '@usual-office/core/book';
import type { Session } from '@usual-office/session';

import {
  assetTabKind,
  availableName,
  bookKind,
  freeName,
  groupsOf,
  hasName,
  nextCanvasName,
  nextHtmlName,
  nextSlidesName,
  noteImport,
  tabFiles,
  type TabFile,
} from './files.ts';

/** A tab as a tab structure function puts it: a new one with its first content. */
export type NewTab = TabFile & { content?: string; assets?: CanvasAsset[] };
type Metadata = Partial<Pick<TabFile, 'name' | 'tab' | 'group' | 'color' | 'hidden'>>;
type GridHandle = Pick<Sheets, 'sheets' | 'apply' | 'toJson' | 'structureProtected'>;

function found<T>(file: T | undefined): T {
  if (file === undefined) throw new Error('There is no such tab.');
  return file;
}

// The editors that follow a session's tab structure changes: the sheet editor's undo. By
// session: each editor has its own.
const tabListeners = new WeakMap<Session, Set<(reverse: BookChange) => void>>();

/** Calls `listener` with the reverse of each tab structure change made here that moved or
 * changed sheets (the sheet editor's undo). Answers how to stop. */
export function onTabsChanged(session: Session, listener: (reverse: BookChange) => void) {
  let set = tabListeners.get(session);
  if (!set) tabListeners.set(session, (set = new Set()));
  set.add(listener);
  return () => set.delete(listener);
}

// The tab just added (SLIDES-TAB-003, for every tab kind): while nothing else has changed the
// workbook here since, one undo in it, with nothing of its own to undo, takes it away. By session.
const added = new WeakMap<Session, { tab: string; sheet?: string | undefined }>();

function noteAdded(session: Session, tab: { id: string; sheet?: string | undefined }) {
  added.set(session, { tab: tab.id, sheet: tab.sheet });
  const stop = session.on('change', ({ own }) => {
    if (!own) return;
    added.delete(session);
    stop();
  });
}

/** Whether `tab` (a tab's ID, or a sheet tab's grid sheet) is the one just added here. */
export function canUndoAdded(session: Session, tab: string | undefined): boolean {
  const last = added.get(session);
  return !!tab && !!last && (last.tab === tab || last.sheet === tab);
}

/** Takes the tab away when it is the one just added; whether it did. */
export async function undoAdded(session: Session, tab: string | undefined): Promise<boolean> {
  const last = added.get(session);
  if (!last || !canUndoAdded(session, tab)) return false;
  added.delete(session);
  await removeDocument(session, last.tab);
  return true;
}

async function noted<T extends { id: string; sheet?: string | undefined }>(
  session: Session,
  adding: Promise<T>,
): Promise<T> {
  const tab = await adding;
  noteAdded(session, tab);
  return tab;
}

/** A book tab of a tab as the editors list it (CHANGE-BOOK-001). */
function tabOf(doc: TabFile): Tab {
  return {
    id: doc.id,
    kind: bookKind(doc),
    name: doc.name,
    ...(doc.sheet && { part: doc.sheet }),
    ...(doc.group && { group: { id: doc.group.id, name: doc.group.name } }),
    ...(doc.color && { color: doc.color }),
    ...(doc.hidden && doc.sheet && { hidden: true }),
  };
}

/** A new tab of the workbook, with its first content. */
export function newTab(session: Session, name: string, content = ''): NewTab {
  return {
    id: crypto.randomUUID(),
    book: session.id,
    bookName: session.workbook.book.value.name,
    name,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    tab: 0,
    content,
  };
}

/** Applies the grids' reverses of a trial, as accepted. */
function takeBack(grids: Sheets, reverse: SheetOp[], last: string | undefined) {
  if (reverse.length) {
    const own = grids.swapAccess(Access.accepted());
    try {
      grids.apply(reverse);
    } finally {
      grids.swapAccess(own).free();
    }
  }
  grids.setLastChange(last);
}

function reorder(docs: NewTab[], put: (doc: NewTab, fields: Metadata) => void) {
  const order: NewTab[] = [];
  for (const doc of docs) {
    if (order.includes(doc)) continue;
    const id = doc.group?.id;
    if (id) order.push(...docs.filter((d) => d.group?.id === id));
    else order.push(doc);
  }
  order.forEach((doc, tab) => {
    if (doc.tab !== tab) put(doc, { tab });
  });
}

/**
 * Changes the workbook's tabs as one change of its log (CHANGE-LOG-008). `edit` is given the
 * tabs in order, `put` and `remove`, whether the grids are open (`snapshot`), and the grids:
 * the ones open, or new ones for a workbook without sheets.
 */
async function editWorkbook<T>(
  session: Session,
  edit: (
    docs: NewTab[],
    put: (doc: NewTab, fields?: Metadata) => void,
    remove: (doc: NewTab) => void,
    snapshot: boolean,
    grid: () => GridHandle,
  ) => T,
): Promise<T> {
  const value = session.workbook.book.value;
  const borrowed = value.tabs.some((t) => t.kind === 'sheet')
    ? await session.open<Sheets>('sheets')
    : undefined;
  try {
    return run(session, edit);
  } finally {
    borrowed?.close();
  }
}

function run<T>(session: Session, edit: Parameters<typeof editWorkbook<T>>[1]): T {
  const value = session.workbook.book.value;
  const docs: NewTab[] = tabFiles(session);
  const current = new Map(docs.map((d) => [d.id, d]));
  const removed = new Set<string>();
  const put = (doc: NewTab, fields: Metadata = {}) => {
    Object.assign(doc, fields);
    current.set(doc.id, doc);
    removed.delete(doc.id);
  };
  const remove = (doc: NewTab) => {
    removed.add(doc.id);
  };
  const open = session.workbook.engine('sheets');
  const live = open instanceof Sheets ? open : undefined;
  let scratch: Sheets | undefined;
  const ops: SheetOp[] = [];
  const reverse: SheetOp[] = [];
  const last = live?.lastChange();
  const handle = (grids: Sheets): GridHandle => ({
    sheets: () => grids.sheets(),
    toJson: () => grids.toJson(),
    structureProtected: () => grids.structureProtected(),
    apply: (input: SheetOp | SheetOp[]) => {
      const list = Array.isArray(input) ? input : [input];
      const applied = grids.apply(list);
      ops.push(...list);
      reverse.unshift(...applied.reverse);
      return applied;
    },
  });
  const grid = () => handle(live ?? (scratch ??= Sheets.create()));
  try {
    let result: T;
    let final: NewTab[];
    try {
      result = edit(docs, put, remove, !!live, grid);
      final = [...current.values()]
        .filter((d) => !removed.has(d.id))
        .toSorted((a, b) => a.tab - b.tab);
      const order = final.flatMap((d) => d.sheet ?? []);
      const before = value.tabs.filter((t) => t.kind === 'sheet');
      const moved = before.some((t) => {
        const at = final.findIndex((d) => d.id === t.id);
        return at >= 0 && (at !== value.tabs.indexOf(t) || final[at]?.group?.id !== t.group?.id);
      });
      if (live && (moved || order.length !== before.length) && live.structureProtected())
        throw new Error('The workbook structure is protected.');
      const grids = live ?? scratch;
      if (grids && order.length)
        order.forEach((id, to) => {
          if (grids.sheets()[to]?.id !== id) grid().apply({ type: 'moveSheet', sheet: id, to });
        });
    } finally {
      if (live) takeBack(live, reverse, last);
    }
    const tabs = final.map(tabOf);
    const bookOps = bookOpsBetween(value.tabs, tabs);
    const parts: Part[] = [];
    if (bookOps.length) parts.push({ kind: 'book', ops: bookOps });
    if (live && ops.length) parts.push({ kind: 'sheets', ops });
    if (!parts.length) return result;
    const adds = final.filter((d) => !value.tabs.some((t) => t.id === d.id));
    const created: Content[] = adds.flatMap((d) =>
      d.sheet ? [] : [{ of: d.id, json: d.content ?? '', ...(d.assets && { assets: d.assets }) }],
    );
    if (!live && scratch && tabs.some((t) => t.kind === 'sheet'))
      created.push({ of: 'sheets', json: scratch.toJson() });
    const note = created.length ? { created } : undefined;
    const change: BookChange = { ...session.envelope(), parts };
    const lastSheet = !!live && !tabs.some((t) => t.kind === 'sheet');
    const options = { undoable: false, ...(note && { note }) };
    const reverseChange = lastSheet
      ? session.without('sheets', () => session.edit(change, options))
      : session.edit(change, options);
    const sheetMoved = tabs.some((t) => {
      const was = value.tabs.findIndex((x) => x.id === t.id);
      return (
        t.kind === 'sheet' &&
        was >= 0 &&
        (was !== tabs.indexOf(t) || value.tabs[was]?.group?.id !== t.group?.id)
      );
    });
    if (live && !lastSheet && (ops.length || sheetMoved))
      for (const listener of tabListeners.get(session) ?? []) listener(reverseChange);
    for (const d of adds) if (d.importNote) noteImport(d.id, d.importNote);
    return result;
  } finally {
    scratch?.free();
  }
}

/** Renames the workbook. */
export function renameWorkbook(session: Session, name: string): void {
  if (session.workbook.book.value.name === name) return;
  session.edit(session.change().book({ type: 'renameBook', name }), { undoable: false });
}

/** Gives the workbook's store the bytes of pictures read with new content. */
function adoptAssets(session: Session, from: AssetStore | undefined) {
  if (!from) return;
  for (const [, bytes] of from.entries()) session.assets.put(bytes);
}

/** Each asset's bytes kept in the workbook's store, named as content names them. */
function storedAssets(session: Session, assets: ReadonlyMap<string, Uint8Array>) {
  return assets.size
    ? [...assets].map(([id, bytes]): CanvasAsset => ({ id, asset: session.assets.put(bytes) }))
    : undefined;
}

/** Adds a document tab after the last tab. */
export function addDocument(
  session: Session,
  content: string,
  name?: string,
  note?: string,
  assets?: AssetStore,
) {
  adoptAssets(session, assets);
  return noted(
    session,
    editWorkbook(session, (docs, put) => {
      const file = newTab(session, availableName(docs, name), content);
      if (note) file.importNote = note;
      put(file, { tab: docs.length });
      return file;
    }),
  );
}

/** Adds a canvas tab after the last tab (CANVAS-IO-001). */
export function addCanvas(session: Session, content: string) {
  return noted(
    session,
    editWorkbook(session, (docs, put) => {
      const file: NewTab = { ...newTab(session, nextCanvasName(docs), content), kind: 'canvas' };
      put(file, { tab: Math.max(...docs.map((d) => d.tab)) + 1 });
      return file;
    }),
  );
}

/** Adds an HTML tab (HTML-TAB-001, HTML-TAB-002): after the last tab, or after `place.after`. */
export function addHtmlTab(
  session: Session,
  content: string,
  assets: ReadonlyMap<string, Uint8Array> = new Map(),
  place?: { after: string; name: string },
) {
  const stored = storedAssets(session, assets);
  return noted(
    session,
    editWorkbook(session, (docs, put) => {
      const name = place ? freeName(docs, place.name) : nextHtmlName(docs);
      const made: NewTab = {
        ...newTab(session, name, content),
        kind: 'html',
        ...(stored && { assets: stored }),
      };
      const after = place ? docs.findIndex((d) => d.id === place.after) : -1;
      if (after === -1) {
        put(made, { tab: Math.max(...docs.map((d) => d.tab)) + 1 });
        return made;
      }
      const from = found(docs[after]);
      if (from.group) made.group = from.group;
      const order = docs.toSorted((x, y) => x.tab - y.tab);
      order.splice(order.indexOf(from) + 1, 0, made);
      reorder(order, put);
      return made;
    }),
  );
}

/** Adds a slides tab after the last tab (SLIDES-TAB-003, SLIDES-TAB-005). */
export function addSlides(
  session: Session,
  content: string,
  assets: ReadonlyMap<string, Uint8Array> = new Map(),
  name?: string,
  note?: string,
) {
  const stored = storedAssets(session, assets);
  return noted(
    session,
    editWorkbook(session, (docs, put) => {
      const file: NewTab = {
        ...newTab(session, name ? freeName(docs, name) : nextSlidesName(docs), content),
        kind: 'slides',
        ...(stored && { assets: stored }),
        ...(note && { importNote: note }),
      };
      put(file, { tab: Math.max(...docs.map((d) => d.tab)) + 1 });
      return file;
    }),
  );
}

/** A chart as `addChart` takes it: its place in the stack is the workbook's to give. */
function withoutZ<T extends { z?: number }>(object: T): Omit<T, 'z'> {
  const { z: _z, ...rest } = object;
  return rest;
}

/** Adds a sheet tab: blank, a pasted sheet, or one a chart moves to; before `before` if given. */
export async function addSheet(
  session: Session,
  pasted?: string,
  before?: string,
  move?: { chart: Chart; name: string },
) {
  await load({ engines: ['sheets'] });
  const adding = editWorkbook(session, (docs, put, _remove, snapshot, grid) => {
    let n = 1;
    while (hasName(docs, 'Sheet' + n)) n++;
    let name = move?.name ?? 'Sheet' + n;
    if (move && hasName(docs, name))
      throw new Error('That name is already taken. Try a different one.');
    const wb = grid();
    const sheet = snapshot ? crypto.randomUUID() : found(wb.sheets()[0]).id;
    if (pasted && snapshot) {
      wb.apply({ type: 'pasteSheet', id: sheet, snapshot: pasted });
      const pastedName = found(wb.sheets().find((s) => s.id === sheet)).name;
      if (!hasName(docs, pastedName)) name = pastedName;
      else wb.apply({ type: 'renameSheet', sheet, name });
    } else if (snapshot) wb.apply({ type: 'addSheet', id: sheet, name });
    else if (wb.sheets()[0]?.name !== name) wb.apply({ type: 'renameSheet', sheet, name });
    if (move) {
      wb.apply([
        { type: 'removeChart', chart: move.chart.id },
        { type: 'addChart', sheet, ...withoutZ(move.chart) },
      ]);
    }
    const tab: NewTab = {
      ...newTab(session, name),
      kind: 'sheet',
      sheet,
      tab: docs.length,
    };
    put(tab);
    const at = before === undefined ? -1 : docs.findIndex((doc) => doc.id === before);
    if (at >= 0) {
      docs.splice(at, 0, tab);
      reorder(docs, put);
    }
    return tab;
  });
  return pasted || move ? adding : noted(session, adding);
}

/** Shows hidden sheet tabs. */
export function showSheets(session: Session, ids: string[]) {
  return editWorkbook(session, (docs, put, _remove, _snapshot, grid) => {
    const toShow = docs.filter((tab) => tab.sheet && tab.hidden && ids.includes(tab.id));
    grid().apply(
      toShow.flatMap((tab) =>
        tab.sheet ? [{ type: 'showSheet' as const, sheet: tab.sheet }] : [],
      ),
    );
    for (const tab of toShow) put(tab, { hidden: false });
  });
}

/** Colours, hides or shows a sheet, and its tab with it. */
export function setSheetAppearance(
  session: Session,
  op: Extract<SheetOp, { type: 'setSheetColor' | 'hideSheet' | 'showSheet' }>,
) {
  return editWorkbook(session, (docs, put, _remove, _snapshot, grid) => {
    const tab = found(docs.find((d) => d.sheet === op.sheet));
    const wb = grid();
    wb.apply(op);
    const sheet = found(wb.sheets().find((s) => s.id === op.sheet));
    put(tab, { color: sheet.color, hidden: sheet.hidden });
  });
}

/** Renames a tab; a sheet tab's sheet with it. */
export function renameDocument(session: Session, id: string, name: string) {
  return editWorkbook(session, (docs, put, _remove, _snapshot, grid) => {
    const tab = found(docs.find((d) => d.id === id));
    if (!name.trim()) {
      if (tab.sheet) throw new Error('Sheet name cannot be blank.');
      return;
    }
    if (
      hasName(
        docs.filter((d) => d.id !== id),
        name,
      )
    )
      throw new Error(
        tab.sheet
          ? 'That name is already taken. Try a different one.'
          : 'There is already a document named ' + name + '.',
      );
    if (tab.sheet) {
      if (/[[\]:*?/\\]/.test(name)) {
        throw new Error(
          'A sheet name cannot contain any of the following characters: [ ] : * ? / \\',
        );
      }
      if (name.startsWith("'") || name.endsWith("'")) {
        throw new Error('A sheet name cannot begin or end with an apostrophe.');
      }
      grid().apply({ type: 'renameSheet', sheet: tab.sheet, name });
    }
    put(tab, { name });
  });
}

function checkGroupName(docs: TabFile[], name: string, except?: string) {
  if (!name.trim()) throw new Error('A group needs a name.');
  if (
    groupsOf(docs).some(
      (g) => g.id !== except && g.name.toLowerCase() === name.trim().toLowerCase(),
    )
  )
    throw new Error('There is already a group named ' + name.trim() + '.');
}

/** Puts tabs in a new group, where the first of them was. */
export function createGroup(session: Session, name: string, ids: string[]) {
  return editWorkbook(session, (docs, put) => {
    checkGroupName(docs, name);
    const members = docs.filter((d) => ids.includes(d.id));
    if (!members.length) throw new Error('Choose the documents to put in the group.');
    const group = { id: crypto.randomUUID(), name: name.trim() };
    for (const doc of members) put(doc, { group });
    const first = docs.indexOf(found(members[0]));
    const rest = docs.filter((d) => !members.includes(d));
    rest.splice(Math.min(first, rest.length), 0, ...members);
    reorder(rest, put);
    return group;
  });
}

export function setDocumentColor(session: Session, id: string, color: string | null | undefined) {
  return editWorkbook(session, (docs, put) => {
    const doc = found(docs.find((d) => d.id === id));
    if ((doc.color ?? null) !== (color ?? null)) put(doc, { color: color ?? null });
  });
}

/** Moves a tab into a group (to its end), or out of its group (`null`). */
export function moveToGroup(session: Session, id: string, group: string | null) {
  return editWorkbook(session, (docs, put) => {
    const doc = found(docs.find((d) => d.id === id));
    const target = group ? groupsOf(docs).find((g) => g.id === group) : null;
    if (group && !target) throw new Error('There is no such group.');
    const anchorGroup = target?.id ?? doc.group?.id;
    if (!anchorGroup || (target && doc.group?.id === target.id)) return;
    const last = docs.findLastIndex((d) => d !== doc && d.group?.id === anchorGroup);
    put(doc, { group: target ?? null });
    const rest = docs.filter((d) => d !== doc);
    const at = last < 0 ? rest.length : rest.indexOf(found(docs[last])) + 1;
    rest.splice(at, 0, doc);
    reorder(rest, put);
  });
}

export function renameGroup(session: Session, group: string, name: string) {
  return editWorkbook(session, (docs, put) => {
    checkGroupName(docs, name, group);
    for (const doc of docs)
      if (doc.group?.id === group) put(doc, { group: { id: group, name: name.trim() } });
  });
}

export function ungroup(session: Session, group: string) {
  return editWorkbook(session, (docs, put) => {
    for (const doc of docs) if (doc.group?.id === group) put(doc, { group: null });
  });
}

/** Moves a group's tabs before the tab `before`. */
export function moveGroup(session: Session, group: string, before: string) {
  return editWorkbook(session, (docs, put) => {
    const members = docs.filter((d) => d.group?.id === group);
    if (members.some((d) => d.id === before)) return;
    const rest = docs.filter((d) => d.group?.id !== group);
    const at = rest.findIndex((d) => d.id === before);
    const from = docs.indexOf(found(members[0]));
    const target = at < 0 ? rest.length : docs.indexOf(found(rest[at])) > from ? at + 1 : at;
    rest.splice(target, 0, ...members);
    reorder(rest, put);
  });
}

/** Moves a tab to a place among the tabs. */
export function moveDocument(session: Session, id: string, to: number) {
  return editWorkbook(session, (docs, put) => {
    const doc = found(docs.find((d) => d.id === id));
    docs.splice(docs.indexOf(doc), 1);
    docs.splice(Math.max(0, to), 0, doc);
    reorder(docs, put);
  });
}

/** Moves a tab before the tab `before`, or to the end. */
export function reorderSheet(session: Session, id: string, before?: string) {
  return editWorkbook(session, (docs, put) => {
    if (id === before) return;
    const from = docs.findIndex((doc) => doc.id === id);
    if (from < 0) return;
    const doc = found(docs.splice(from, 1)[0]);
    const at = before === undefined ? -1 : docs.findIndex((d) => d.id === before);
    docs.splice(at < 0 ? docs.length : at, 0, doc);
    reorder(docs, put);
  });
}

/** A tab's content now, as an engine open or opened for it gives it. */
async function contentOf(
  session: Session,
  id: string,
): Promise<{ content: string; assets?: CanvasAsset[] }> {
  const wasOpen = session.has(id);
  const opened = await session.open(id);
  if (!opened) throw new Error('There is no such tab.');
  try {
    const engine = opened.engine as {
      toJson(options?: { assetData?: boolean }): string;
      assets?(): { id: string }[];
      assetBytes?(id: string): Uint8Array | undefined;
    };
    if (!engine.assets || !engine.assetBytes) return { content: engine.toJson() };
    const bytes = new Map<string, Uint8Array>();
    for (const { id: asset } of engine.assets()) {
      const kept = engine.assetBytes(asset);
      if (kept) bytes.set(asset, kept);
    }
    const assets = storedAssets(session, bytes);
    return { content: engine.toJson({ assetData: false }), ...(assets && { assets }) };
  } finally {
    opened.close();
    if (!wasOpen) opened.engine.free?.();
  }
}

/** Adds a copy of a tab after it. */
export async function duplicateDocument(session: Session, id: string) {
  const original = tabFiles(session).find((d) => d.id === id);
  const latest = original && !original.sheet ? await contentOf(session, id) : undefined;
  return editWorkbook(session, (docs, put, _remove, _snapshot, grid) => {
    const from = found(docs.find((d) => d.id === id));
    const copy: NewTab = {
      ...from,
      ...newTab(session, availableName(docs, from.name), latest?.content ?? ''),
      ...(latest?.assets && { assets: latest.assets }),
      tab: -1,
    };
    if (from.sheet) {
      const wb = grid();
      copy.sheet = crypto.randomUUID();
      wb.apply({ type: 'duplicateSheet', sheet: from.sheet, id: copy.sheet });
      const base = found(wb.sheets().find((s) => s.id === copy.sheet)).name;
      let name = base;
      for (let n = 2; hasName(docs, name); n++) {
        const suffix = ' ' + n;
        name = [...base].slice(0, 31 - suffix.length).join('') + suffix;
      }
      if (name !== base) wb.apply({ type: 'renameSheet', sheet: copy.sheet, name });
      copy.name = name;
      copy.hidden = false;
    }
    docs.splice(docs.indexOf(from) + 1, 0, copy);
    reorder(docs, put);
    return copy;
  });
}

/** Removes a tab; a sheet tab's sheet with it. A workbook keeps at least one tab. */
export function removeDocument(session: Session, id: string) {
  return editWorkbook(session, (docs, put, remove, _snapshot, grid) => {
    if (docs.length === 1) throw new Error('A workbook needs at least one document.');
    const doc = found(docs.find((d) => d.id === id));
    if (doc.sheet && docs.some((d) => d.id !== id && d.sheet))
      grid().apply({ type: 'removeSheet', sheet: doc.sheet });
    remove(doc);
    const remaining = docs.filter((d) => d.id !== id);
    reorder(remaining, put);
    if (doc === docs.at(-1)) put(found(remaining[0]));
  });
}

/** Adds an `.xlsx`'s sheets to the workbook, renamed where a tab has the name. */
export async function importSheets(
  session: Session,
  content: string,
  note?: string,
  assets?: AssetStore,
) {
  await Promise.all([load({ engines: ['sheets'] }), load({ engines: ['io'] })]);
  using imported = Sheets.fromJson(content);
  const ids = new Set(imported.sheets().map((s) => s.id));
  adoptAssets(session, assets);
  return editWorkbook(session, (docs, put, _remove, snapshot, grid) => {
    const wb = grid();
    let merged: string;
    if (snapshot)
      merged = Sheets.appendImported(
        wb.toJson(),
        content,
        docs.map((d) => d.name),
      );
    else {
      for (const sheet of imported.sheets()) {
        if (!hasName(docs, sheet.name)) continue;
        for (let n = 2; ; n++) {
          const suffix = ' (' + n + ')';
          const candidate =
            Array.from(sheet.name)
              .slice(0, 31 - suffix.length)
              .join('') + suffix;
          if (
            !hasName(docs, candidate) &&
            !imported.sheets().some((s) => s.name.toLowerCase() === candidate.toLowerCase())
          ) {
            imported.apply({ type: 'renameSheet', sheet: sheet.id, name: candidate });
            break;
          }
        }
      }
      merged = imported.toJson();
    }
    wb.apply({ type: 'replaceWorkbook', file: merged });
    const tabs = wb
      .sheets()
      .filter((s) => ids.has(s.id))
      .map((sheet, i): NewTab => ({
        ...newTab(session, sheet.name),
        kind: 'sheet',
        sheet: sheet.id,
        hidden: sheet.hidden,
        color: sheet.color ?? null,
        tab: docs.length + i,
      }));
    const active = found(tabs.find((s) => !s.hidden));
    if (note) active.importNote = note;
    for (const tab of tabs) put(tab);
    return active;
  });
}

export { assetTabKind };
