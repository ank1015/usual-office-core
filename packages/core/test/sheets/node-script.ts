import { Document, loadCoreNode } from '@usual-office/core/node';
import { Workbook, workbookFileVersion } from '@usual-office/core/sheets';

loadCoreNode();
using doc = Document.create();
const documentSnapshot = doc.toJson();
using book = Workbook.create();
book.apply([
  { type: 'setCell', sheet: 'sheet-1', row: 0, col: 0, input: '40' },
  { type: 'setCell', sheet: 'sheet-1', row: 0, col: 1, input: '=A1+2' },
]);
process.stdout.write(
  JSON.stringify({
    documentIntact: doc.toJson() === documentSnapshot,
    display: book.cells('sheet-1')[1]?.display,
    version: workbookFileVersion(),
  }),
);
