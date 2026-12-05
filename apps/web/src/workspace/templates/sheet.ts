import { fromA1, type FormatPatch, type NumberFormat, type Workbook } from '@usual-office/core';

export function area(first: string, last = first) {
  const start = fromA1(first);
  const end = fromA1(last);
  return { startRow: start.row, startCol: start.col, endRow: end.row, endCol: end.col };
}

type Row = readonly (string | number | null)[];

export const header: FormatPatch = {
  bold: true,
  fillColor: '#e5eee8',
  textColor: '#254c37',
  verticalAlign: 'middle',
};

export function sheetLayout(book: Workbook, sheet: string, widths: number[]) {
  widths.forEach((width, col) => {
    book.apply({ type: 'setColumnWidth', sheet, start: col, end: col, width });
  });
  function format(first: string, last: string, patch: FormatPatch) {
    book.apply({ type: 'setFormat', sheet, range: area(first, last), format: patch });
  }
  function write(first: string, rows: readonly Row[]) {
    const start = fromA1(first);
    rows.forEach((values, r) =>
      values.forEach((input, c) => {
        if (input !== null)
          book.apply({
            type: 'setCell',
            sheet,
            row: start.row + r,
            col: start.col + c,
            input: String(input),
          });
      }),
    );
  }
  function height(first: number, last: number, pixels: number) {
    book.apply({ type: 'setRowHeight', sheet, start: first - 1, end: last - 1, height: pixels });
  }
  function band(first: string, last: string, text: string, style: FormatPatch) {
    book.apply({ type: 'merge', sheet, range: area(first, last), how: 'all' });
    write(first, [[text]]);
    format(first, last, style);
  }
  return {
    write,
    format,
    height,
    band,
    title(lastCol: string, title: string, subtitle: string) {
      band('A1', lastCol + '1', title, {
        bold: true,
        fontSize: 18,
        textColor: '#20392b',
        verticalAlign: 'middle',
      });
      height(1, 1, 42);
      band('A2', lastCol + '2', subtitle, { textColor: '#53655a', verticalAlign: 'middle' });
      height(2, 2, 28);
    },
    number(first: string, last: string, kind: NumberFormat['kind'], pattern?: string) {
      format(first, last, { numberFormat: pattern ? { kind, pattern } : { kind } });
    },
    table(name: string, first: string, last: string, headerEnd: string) {
      book.apply({
        type: 'addStyledTable',
        sheet,
        id: name.toLowerCase(),
        name,
        range: area(first, last),
        hasHeader: true,
        style: { preset: { family: 'light', index: 9 } },
      });
      format(first, headerEnd, header);
      const top = fromA1(first).row + 1;
      height(top, top, 30);
      height(top + 1, fromA1(last).row + 1, 26);
    },
  };
}

export function date(year: number, month: number, day: number) {
  return (Date.UTC(year, month - 1, day) - Date.UTC(1899, 11, 30)) / 86400000;
}
