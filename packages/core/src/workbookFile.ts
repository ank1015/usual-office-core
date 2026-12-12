// The workbook file (`.uoffice`, DOCS-BOOK-010): a workbook, or some of its tabs, as one UTF-8
// JSON file. Reading and writing it is pure: the tabs' native files, the grids and the asset
// bytes go in and come out, and where they are kept is the caller's.

import { namedAssets, type AssetStore } from './assets.ts';
import { CoreError } from './errors.ts';

export const WORKBOOK_FILE_EXTENSION = 'uoffice';

/** A tab's kind in a workbook file. */
export type WorkbookFileTabKind = 'document' | 'sheet' | 'canvas' | 'html' | 'slides';

/** A tab of a workbook file, in tab order. */
export type WorkbookFileTab = {
  kind: WorkbookFileTabKind;
  id: string;
  name: string;
  group?: { id: string; name: string };
  color?: string;
  hidden?: boolean;
  /** A document's engine JSON. */
  content?: string;
  /** A sheet tab's sheet: its ID in the grids. */
  part?: string;
  /** A canvas or HTML tab's native file, with its assets' bytes (CANVAS-IO-011). */
  canvas?: string;
  /** A slides tab's native file, with its assets' bytes (SLIDES-TAB-002). */
  slides?: string;
};

/** A whole workbook, or some of its tabs, as one file (DOCS-BOOK-010). */
export type WorkbookFile = {
  format: 'usual-office-workbook';
  version: 1;
  /** The workbook's ID when it was written, as its links name it. */
  id: string;
  name: string;
  tabs: WorkbookFileTab[];
  /** The native grids JSON of its sheets, or null when it has none. */
  sheets: string | null;
  /** The bytes of every picture its documents and sheets name, as base64 by asset ID. */
  assets?: Record<string, string>;
};

const REFUSED = "This file isn't a Usual Office workbook.";

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let at = 0; at < bytes.length; at += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  }
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}

/** The asset IDs the documents' content and the grids of these tabs name. */
function namedBy(tabs: readonly WorkbookFileTab[], sheets: string | null): string[] {
  return namedAssets([...tabs.map((t) => t.content ?? ''), sheets ?? ''].join('\n'));
}

/**
 * A workbook file of these tabs, in this order, and grids. The bytes of the pictures the
 * documents and the grids name are taken from `assets`; a canvas's and a deck's native files
 * carry their own.
 */
export function makeWorkbookFile(workbook: {
  id: string;
  name: string;
  tabs: WorkbookFileTab[];
  sheets: string | null;
  assets?: AssetStore;
}): WorkbookFile {
  const { id, name, tabs, sheets, assets: store } = workbook;
  const assets: Record<string, string> = {};
  if (store) {
    for (const [asset, bytes] of store.entries(namedBy(tabs, sheets))) {
      assets[asset] = base64(bytes);
    }
  }
  return {
    format: 'usual-office-workbook',
    version: 1,
    id,
    name,
    tabs,
    sheets,
    ...(Object.keys(assets).length && { assets }),
  };
}

/** The workbook file as its UTF-8 JSON text. */
export function writeWorkbookFile(file: WorkbookFile): string {
  return JSON.stringify(file);
}

const isString = (value: unknown): value is string => typeof value === 'string';
const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function validTab(tab: unknown, sheets: unknown): tab is WorkbookFileTab {
  if (!isObject(tab) || !isString(tab['id']) || !isString(tab['name'])) return false;
  const group = tab['group'];
  if (group !== undefined && !(isObject(group) && isString(group['id']) && isString(group['name'])))
    return false;
  if (tab['color'] !== undefined && !isString(tab['color'])) return false;
  if (tab['hidden'] !== undefined && typeof tab['hidden'] !== 'boolean') return false;
  switch (tab['kind']) {
    case 'document':
      return isString(tab['content']);
    case 'sheet':
      return isString(tab['part']) && isString(sheets);
    case 'canvas':
    case 'html':
      return isString(tab['canvas']) && nativeFile(tab['canvas']);
    case 'slides':
      return isString(tab['slides']);
    default:
      return false;
  }
}

/** Whether the text is a JSON object, as every native file is. */
function nativeFile(json: string): boolean {
  try {
    return isObject(JSON.parse(json));
  } catch {
    return false;
  }
}

/**
 * Reads a workbook file from its bytes or text. Throws `CoreError` `invalid_file` when it is not
 * one: another format or version, or tabs that are not as DOCS-BOOK-010 says. The tabs' native
 * files are checked by their engines when they are opened.
 */
export function readWorkbookFile(input: string | Uint8Array): WorkbookFile {
  const text = isString(input) ? input : new TextDecoder().decode(input);
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    throw new CoreError('invalid_file', REFUSED);
  }
  if (
    !isObject(file) ||
    file['format'] !== 'usual-office-workbook' ||
    file['version'] !== 1 ||
    !isString(file['id']) ||
    !isString(file['name']) ||
    !Array.isArray(file['tabs']) ||
    file['tabs'].length === 0 ||
    !(file['sheets'] === null || isString(file['sheets'])) ||
    !(
      file['assets'] === undefined ||
      (isObject(file['assets']) && Object.values(file['assets']).every(isString))
    ) ||
    !file['tabs'].every((tab) => validTab(tab, file['sheets']))
  ) {
    throw new CoreError('invalid_file', REFUSED);
  }
  return file as WorkbookFile;
}

/**
 * Keeps the bytes of the pictures a workbook file carries in `store`, and returns their IDs.
 * Throws `CoreError` `invalid_file` when a picture's bytes are not those its ID names.
 */
export function workbookFileAssets(file: WorkbookFile, store: AssetStore): string[] {
  const ids: string[] = [];
  for (const [asset, text] of Object.entries(file.assets ?? {})) {
    let bytes: Uint8Array;
    try {
      bytes = fromBase64(text);
    } catch {
      throw new CoreError('invalid_file', 'A picture in the file is not its bytes.');
    }
    const had = store.has(asset);
    const put = store.put(bytes);
    if (put !== asset) {
      if (!had) store.delete(put);
      throw new CoreError('invalid_file', 'A picture in the file is not its bytes.');
    }
    ids.push(asset);
  }
  return ids;
}

/**
 * Only these tabs of a workbook file, in its order, under this name (DOCS-BOOK-009). The grids
 * keep only the chosen sheets: `keepSheets` gives the grids JSON with only those sheets (the
 * app saves a formula reading one left out as its value first). Without it, leaving a sheet out
 * is refused. Only the pictures the chosen tabs name are kept.
 */
export function chooseWorkbookTabs(
  file: WorkbookFile,
  ids: ReadonlySet<string>,
  options: {
    name?: string;
    keepSheets?: (sheets: string, keep: ReadonlySet<string>) => string;
  } = {},
): WorkbookFile {
  const tabs = file.tabs.filter((t) => ids.has(t.id));
  const keep = new Set(tabs.flatMap((t) => (t.part === undefined ? [] : [t.part])));
  const all = file.tabs.flatMap((t) => (t.part === undefined ? [] : [t.part]));
  let sheets: string | null = null;
  if (keep.size && file.sheets !== null) {
    if (all.every((sheet) => keep.has(sheet))) sheets = file.sheets;
    else if (options.keepSheets) sheets = options.keepSheets(file.sheets, keep);
    else
      throw new CoreError(
        'invalid_value',
        'Leaving some of the sheets out needs keepSheets, which removes them from the grids.',
      );
  }
  const named = new Set(namedBy(tabs, sheets));
  const assets = Object.fromEntries(
    Object.entries(file.assets ?? {}).filter(([asset]) => named.has(asset)),
  );
  const { assets: _all, ...rest } = file;
  return {
    ...rest,
    name: options.name ?? file.name,
    tabs,
    sheets,
    ...(Object.keys(assets).length && { assets }),
  };
}
