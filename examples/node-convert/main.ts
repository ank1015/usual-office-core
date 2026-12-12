// Office files to one workbook file and back, in Node, with no app: the core's engines and its
// Office I/O, loaded with `load()`.
//
//   node main.ts [file.docx | file.xlsx]… [--out folder]
//
// Each .docx becomes a document tab and each .xlsx its sheets; they are written as one
// `book.uoffice`, which is then read back and each tab exported again as .docx or .xlsx. With no
// files given, it makes a small document and a small workbook to start from. Last, the first
// .xlsx is edited as a whole workbook (`fromXlsx`, a change, `toXlsx`), as an agent would.

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, extname, join } from 'node:path';

import { AssetStore, load } from '@usual-office/core';
import { Document } from '@usual-office/core/docs';
import {
  docToDocx,
  fromXlsx,
  makeWorkbookFile,
  readWorkbookFile,
  readXlsx,
  snapshotFromDocx,
  toXlsx,
  workbookToXlsx,
  writeWorkbookFile,
  type WorkbookFileTab,
} from '@usual-office/core/io';
import { Sheets } from '@usual-office/core/sheets';

await load({ engines: ['book', 'docs', 'sheets', 'io'] });

const args = process.argv.slice(2);
const at = args.indexOf('--out');
const out =
  (at >= 0 ? args.splice(at, 2)[1] : undefined) ?? mkdtempSync(join(tmpdir(), 'usual-office-'));
mkdirSync(out, { recursive: true });

// The workbook's assets: every tab's pictures, kept once by their SHA-256.
const assets = new AssetStore();
const inputs = args.length ? args.map((path) => ({ path, bytes: readFileSync(path) })) : sample();

// Office files in: a document tab per .docx, the sheets of every .xlsx in one grids engine.
const tabs: WorkbookFileTab[] = [];
let grids: Sheets | undefined;
for (const { path, bytes } of inputs) {
  const name = basename(path, extname(path));
  if (extname(path) === '.docx') {
    const { content } = snapshotFromDocx(bytes, assets);
    tabs.push({ kind: 'document', id: crypto.randomUUID(), name, content });
  } else if (extname(path) === '.xlsx') {
    const prefix = `${tabs.length}-`;
    const read = Sheets.fromJson(readXlsx(bytes, prefix, assets).content, { assets });
    if (grids) {
      // A second workbook's sheets join the first's.
      grids.free();
      throw new Error('Give at most one .xlsx: this example does not merge workbooks.');
    }
    grids = read;
    for (const sheet of grids.sheets()) {
      tabs.push({ kind: 'sheet', id: crypto.randomUUID(), name: sheet.name, part: sheet.id });
    }
  } else {
    throw new Error(`${path}: give .docx or .xlsx files.`);
  }
}

const file = makeWorkbookFile({
  id: crypto.randomUUID(),
  name: 'Converted',
  tabs,
  sheets: grids?.toJson() ?? null,
  assets,
});
grids?.free();
const bookPath = join(out, 'book.uoffice');
writeFileSync(bookPath, writeWorkbookFile(file));
console.log(`${bookPath}: ${tabs.length} tab(s)`);

// And back: the workbook file read as anyone would, each tab exported again.
const read = readWorkbookFile(readFileSync(bookPath));
const back = new AssetStore();
for (const [id, base64] of Object.entries(read.assets ?? {})) {
  if (back.put(Buffer.from(base64, 'base64')) !== id)
    throw new Error(`asset ${id} is not its bytes`);
}
for (const tab of read.tabs) {
  if (tab.kind !== 'document') continue;
  const docx = docToDocx(tab.content ?? '', [...back.entries()], tab.name);
  writeFileSync(join(out, `${tab.name}.docx`), docx);
  console.log(`${tab.name}.docx: ${docx.byteLength} bytes`);
}
if (read.sheets !== null) {
  const { bytes, leftOut } = workbookToXlsx(read.sheets, [...back.entries()]);
  writeFileSync(join(out, 'sheets.xlsx'), bytes);
  console.log(
    `sheets.xlsx: ${bytes.byteLength} bytes${leftOut.length ? `, left out: ${leftOut.join(', ')}` : ''}`,
  );
}

// An .xlsx edited headless: the file as a workbook, a total added under its first sheet's data,
// and the file written again.
const xlsx = inputs.find(({ path }) => extname(path) === '.xlsx');
if (xlsx) {
  using wb = fromXlsx(xlsx.bytes, { name: basename(xlsx.path, '.xlsx') });
  const sheet = wb.book.value.tabs.find((t) => t.kind === 'sheet')?.part ?? '';
  const bot = { id: 'node-convert', kind: 'agent' as const, name: 'node-convert' };
  wb.apply(
    wb
      .change({ author: bot })
      .sheets([{ type: 'setCell', sheet, row: 0, col: 3, input: '=COUNT(A:A)' }]),
  );
  const { bytes } = toXlsx(wb);
  writeFileSync(join(out, 'edited.xlsx'), bytes);
  console.log(`edited.xlsx: ${bytes.byteLength} bytes`);
}

/** A small document and workbook, made with the engines and exported, to start from. */
function sample(): { path: string; bytes: Uint8Array }[] {
  using doc = Document.create();
  doc.apply({ type: 'setDoc', paragraphs: [{ id: 'p1', style: 'Normal', runs: [] }] });
  doc.apply({ type: 'insertText', paragraph: 'p1', at: 0, text: 'Quarterly notes' });
  using sheets = Sheets.create();
  const sheet = sheets.sheets()[0]?.id ?? '';
  sheets.apply([
    { type: 'setCell', sheet, row: 0, col: 0, input: 'Sales' },
    { type: 'setCell', sheet, row: 1, col: 0, input: '120' },
    { type: 'setCell', sheet, row: 2, col: 0, input: '80' },
    { type: 'setCell', sheet, row: 3, col: 0, input: '=SUM(A2:A3)' },
  ]);
  return [
    { path: 'Notes.docx', bytes: docToDocx(doc.toJson()) },
    { path: 'Sales.xlsx', bytes: workbookToXlsx(sheets.toJson()).bytes },
  ];
}
