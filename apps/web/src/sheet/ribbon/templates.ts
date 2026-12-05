// File › New's templates, as Excel's: a new workbook made with what a budget or a to-do list
// starts with. Made as any workbook is changed, by operations applied by the engine.

import { type Op, Workbook } from '@usual-office/core';

export type Template = {
  name: string;
  label: string;
  icon: string;
  build: (sheet: string) => Op[];
};

const row = (sheet: string, r: number, values: string[]): Op[] =>
  values.map((input, col) => ({ type: 'setCell', sheet, row: r, col, input }));

const range = (startRow: number, startCol: number, endRow: number, endCol: number) => ({
  startRow,
  startCol,
  endRow,
  endCol,
});

const HEADER_FILL = '#caead8';

function budget(sheet: string): Op[] {
  const items: [string, string, string][] = [
    ['Rent', '1200', '1200'],
    ['Groceries', '400', '365'],
    ['Utilities', '150', '162'],
    ['Transport', '120', '98'],
    ['Entertainment', '100', '130'],
    ['Savings', '300', '300'],
  ];
  const last = 3 + items.length;
  return [
    { type: 'renameSheet', sheet, name: 'Budget' },
    { type: 'setCell', sheet, row: 0, col: 0, input: 'Monthly budget' },
    { type: 'setFormat', sheet, range: range(0, 0, 0, 0), format: { bold: true, fontSize: 16 } },
    ...row(sheet, 2, ['Category', 'Budgeted', 'Actual', 'Difference']),
    {
      type: 'setFormat',
      sheet,
      range: range(2, 0, 2, 3),
      format: { bold: true, fillColor: HEADER_FILL },
    },
    ...items.flatMap(([name, planned, spent], i) =>
      row(sheet, 3 + i, [name, planned, spent, `=B${4 + i}-C${4 + i}`]),
    ),
    ...row(sheet, last, [
      'Total',
      `=SUM(B4:B${last})`,
      `=SUM(C4:C${last})`,
      `=B${last + 1}-C${last + 1}`,
    ]),
    { type: 'setFormat', sheet, range: range(last, 0, last, 3), format: { bold: true } },
    { type: 'setColumnWidth', sheet, start: 0, end: 0, width: 140 },
    { type: 'setColumnWidth', sheet, start: 1, end: 3, width: 90 },
  ];
}

function todo(sheet: string): Op[] {
  const tasks = ['Plan the week', 'Pay the bills', 'Call the bank', 'Book a dentist appointment'];
  return [
    { type: 'renameSheet', sheet, name: 'To-do list' },
    { type: 'setCell', sheet, row: 0, col: 0, input: 'To-do list' },
    { type: 'setFormat', sheet, range: range(0, 0, 0, 0), format: { bold: true, fontSize: 16 } },
    ...row(sheet, 2, ['Done', 'Task', 'Due', 'Notes']),
    {
      type: 'setFormat',
      sheet,
      range: range(2, 0, 2, 3),
      format: { bold: true, fillColor: HEADER_FILL },
    },
    ...tasks.flatMap((task, i) => row(sheet, 3 + i, ['FALSE', task])),
    {
      type: 'setCheckboxes',
      sheet,
      ranges: [range(3, 0, 2 + tasks.length, 0)],
      enabled: true,
    },
    { type: 'setColumnWidth', sheet, start: 1, end: 1, width: 220 },
    { type: 'setColumnWidth', sheet, start: 3, end: 3, width: 220 },
  ];
}

export const TEMPLATES: Template[] = [
  { name: 'Monthly budget', label: 'Budget', icon: 'file:budget', build: budget },
  { name: 'To-do list', label: 'To-do list', icon: 'file:todo', build: todo },
];

/** A template's workbook file. */
export function templateFile(template: Template): string {
  using workbook = Workbook.create();
  const sheet = workbook.sheets()[0]?.id ?? '';
  for (const op of template.build(sheet)) workbook.apply(op);
  return workbook.toJson();
}
