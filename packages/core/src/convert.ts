// Office files to workbooks and back, headless: `fromXlsx(bytes)` opens a workbook whose sheets
// are the file's, `toXlsx(workbook)` writes them again; the same for a .docx's one document tab
// and a .pptx's one deck. Needs `load({ engines: ['book', 'io', <the engine>] })`.

import { AssetStore } from './assets.ts';
import { Book } from './book.ts';
import { docFromDocx, Document } from './docs.ts';
import { CoreError } from './errors.ts';
import type { DocxLeftOut } from './io.ts';
import { Sheets } from './sheets.ts';
import { Deck } from './slides.ts';
import { Workbook } from './workbook.ts';

/** What a workbook made from a file is called and kept with. */
export type FromFileOptions = {
  /** The workbook's ID. Default: a new UUID. */
  id?: string;
  /** Its name, and its one tab's for a .docx or .pptx. Default: `Workbook`. */
  name?: string;
  /** Its IANA timezone, which the sheets' dates are in. Default: `UTC`. */
  timezone?: string;
  /** Where its pictures' bytes are kept. Default: a new store. */
  assets?: AssetStore;
};

function workbookOf(
  options: FromFileOptions,
  tabs: { id: string; kind: string; name: string; part?: string }[],
): Workbook {
  return new Workbook(
    Book.from({
      id: options.id ?? crypto.randomUUID(),
      name: options.name ?? 'Workbook',
      timezone: options.timezone ?? 'UTC',
      tabs,
    }),
  );
}

/** A workbook of an `.xlsx` file's sheets: a sheet tab each, backed by one `Sheets`. */
export function fromXlsx(bytes: Uint8Array, options: FromFileOptions = {}): Workbook {
  const assets = options.assets ?? new AssetStore();
  const sheets = Sheets.fromJson(Sheets.readXlsx(bytes, '', assets).content, { assets });
  const tabs = sheets.sheets().map((sheet) => ({
    id: crypto.randomUUID(),
    kind: 'sheet',
    name: sheet.name,
    part: sheet.id,
  }));
  const workbook = workbookOf(options, tabs);
  workbook.mount(undefined, sheets);
  return workbook;
}

/** A workbook's sheets as an `.xlsx` file, and the features the file could not keep. */
export function toXlsx(workbook: Workbook): { bytes: Uint8Array<ArrayBuffer>; leftOut: string[] } {
  const sheets = workbook.engine('sheets');
  if (!(sheets instanceof Sheets)) throw new CoreError('not_found', 'The workbook has no sheets.');
  return sheets.toXlsx();
}

/** A workbook of one document tab, read from a `.docx` file, and what the file had that the
 * document leaves out. */
export function fromDocx(
  bytes: Uint8Array,
  options: FromFileOptions = {},
): { workbook: Workbook; leftOut: DocxLeftOut } {
  const assets = options.assets ?? new AssetStore();
  const { doc, comments, leftOut } = docFromDocx(bytes, assets);
  const document = Document.fromDoc(doc, comments, { assets });
  const tab = crypto.randomUUID();
  const workbook = workbookOf(options, [
    { id: tab, kind: 'document', name: options.name ?? 'Document' },
  ]);
  workbook.mount(tab, document);
  return { workbook, leftOut };
}

/** A workbook's document tab as a `.docx` file: `tab`, or its first document tab. */
export function toDocx(workbook: Workbook, tab?: string): Uint8Array<ArrayBuffer> {
  const found = tabOf(workbook, 'document', tab);
  const document = workbook.engine(found.id);
  if (!(document instanceof Document))
    throw new CoreError('not_found', `The tab ${found.id} is not open.`);
  return document.docx(found.name);
}

/** A workbook of one slides tab, read from a `.pptx` file. */
export function fromPptx(bytes: Uint8Array, options: FromFileOptions = {}): Workbook {
  const assets = options.assets ?? new AssetStore();
  const deck = Deck.fromPptx(bytes, { assets });
  const tab = crypto.randomUUID();
  const workbook = workbookOf(options, [
    { id: tab, kind: 'slides', name: options.name ?? 'Presentation' },
  ]);
  workbook.mount(tab, deck);
  return workbook;
}

/** A workbook's slides tab as a `.pptx` file (or `.potx`, `.ppsx`): `tab`, or its first. */
export function toPptx(
  workbook: Workbook,
  tab?: string,
  options: { format?: 'pptx' | 'potx' | 'ppsx' } = {},
): Uint8Array<ArrayBuffer> {
  const found = tabOf(workbook, 'slides', tab);
  const deck = workbook.engine(found.id);
  if (!(deck instanceof Deck)) throw new CoreError('not_found', `The tab ${found.id} is not open.`);
  return deck.toPptx(options);
}

function tabOf(workbook: Workbook, kind: string, id: string | undefined) {
  const tabs = workbook.book.value.tabs;
  const found =
    id === undefined ? tabs.find((t) => t.kind === kind) : tabs.find((t) => t.id === id);
  if (found?.kind !== kind)
    throw new CoreError(
      'not_found',
      id ? `There is no ${kind} tab ${id}.` : `There is no ${kind} tab.`,
    );
  return found;
}
