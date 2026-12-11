// Office files to whole workbooks and back (`@usual-office/core/io`), each handle's `view()`, and
// links resolved headless (`@usual-office/core/links`).
import { describe, expect, test } from 'vitest';

import { bodyParagraphs, Document } from '../src/docs.ts';
import { fromDocx, fromPptx, fromXlsx, toDocx, toPptx, toXlsx } from '../src/io.ts';
import { resolveLink } from '../src/links.ts';
import { Sheets } from '../src/sheets.ts';
import { Canvas } from '../src/canvas.ts';
import { Deck } from '../src/slides.ts';
import { Book } from '../src/book.ts';
import { Workbook } from '../src/workbook.ts';

const author = { id: 'bot', kind: 'agent' as const, name: 'Bot' };

function sampleXlsx() {
  using grids = Sheets.create();
  const sheet = grids.sheets()[0]?.id ?? '';
  grids.apply([
    { type: 'setCell', sheet, row: 0, col: 1, input: '2' },
    { type: 'setCell', sheet, row: 1, col: 1, input: '3' },
  ]);
  return grids.toXlsx().bytes;
}

describe('fromXlsx and toXlsx', () => {
  test('a file becomes a workbook with a tab per sheet, is changed, and is written again', () => {
    using wb = fromXlsx(sampleXlsx(), { name: 'Q3' });
    expect(wb.book.value.name).toBe('Q3');
    const [tab] = wb.book.value.tabs;
    expect(tab).toMatchObject({ kind: 'sheet', name: 'Sheet1' });
    const sheet = tab?.part ?? '';
    wb.apply(
      wb
        .change({ author })
        .sheets([{ type: 'setCell', sheet, row: 0, col: 0, input: '=SUM(B:B)' }]),
    );
    const out = toXlsx(wb);
    using again = fromXlsx(out.bytes);
    const grids = again.engine<Sheets>('sheets');
    const part = again.book.value.tabs[0]?.part ?? '';
    expect(grids?.cell(part, 0, 0)?.value).toEqual({ type: 'number', value: 5 });
  });
});

describe('fromDocx and fromPptx', () => {
  test('a .docx is a workbook of one document tab, written back the same', () => {
    using doc = Document.create();
    doc.apply({ type: 'setDoc', paragraphs: [{ id: 'p1', style: 'Normal', runs: [] }] });
    doc.apply({ type: 'insertText', paragraph: 'p1', at: 0, text: 'Hello' });
    const { workbook } = fromDocx(doc.docx(), { name: 'Letter' });
    using wb = workbook;
    expect(wb.book.value.tabs.map((t) => [t.kind, t.name])).toEqual([['document', 'Letter']]);
    const { workbook: back } = fromDocx(toDocx(wb));
    using again = back;
    const tab = again.book.value.tabs[0]?.id ?? '';
    const blocks = again.engine<Document>(tab)?.view().blocks ?? [];
    expect(
      bodyParagraphs(blocks)[0]
        ?.runs?.map((r) => r.text)
        .join(''),
    ).toBe('Hello');
  });

  test('a .pptx is a workbook of one slides tab', () => {
    using deck = Deck.create();
    using wb = fromPptx(deck.toPptx());
    expect(wb.book.value.tabs.map((t) => t.kind)).toEqual(['slides']);
    using again = fromPptx(toPptx(wb));
    const tab = again.book.value.tabs[0]?.id ?? '';
    expect(again.engine<Deck>(tab)?.view().summary.slideCount).toBe(deck.summary().slideCount);
  });
});

describe('view()', () => {
  test('every handle reads what it holds now, unchanged by later edits', () => {
    using grids = Sheets.create();
    const before = grids.view();
    expect(before.sheets.map((s) => s.name)).toEqual(['Sheet1']);
    grids.apply({ type: 'addSheet', id: 's2', name: 'Two', at: 1 } as never);
    expect(before.sheets).toHaveLength(1);
    expect(grids.view().sheets.map((s) => s.name)).toEqual(['Sheet1', 'Two']);

    using canvas = Canvas.create();
    expect(canvas.view().pages.length).toBeGreaterThan(0);
    using deck = Deck.create();
    expect(deck.view().outline).toHaveLength(deck.view().summary.slideCount);
  });
});

describe('resolveLink', () => {
  test('a link to a sheet range gives its value; a missing tab or place says why', () => {
    using grids = Sheets.create();
    const sheet = grids.sheets()[0]?.id ?? '';
    grids.apply({ type: 'setCell', sheet, row: 0, col: 0, input: '42' });
    using wb = new Workbook(
      Book.from({
        id: 'wb',
        name: 'Book',
        timezone: 'UTC',
        tabs: [{ id: 't1', kind: 'sheet', name: 'Sheet1', part: sheet }],
      }),
    );
    wb.mount(undefined, grids);
    const ref = { file: 'wb', part: 't1', at: { range: 'A1' }, shown: 'Sheet1!A1' };
    expect(resolveLink(wb, ref, { file: 'wb' }).value).toMatchObject({ type: 'value' });
    expect(resolveLink(wb, ref, { file: 'other' })).toEqual({ error: 'missingFile' });
    expect(resolveLink(wb, { ...ref, part: 'gone' })).toEqual({ error: 'missingFile' });
    expect(resolveLink(wb, { ...ref, at: { anchor: 'nowhere' } })).toEqual({
      error: 'missingAddress',
    });
    wb.unmount('sheets');
  });
});
