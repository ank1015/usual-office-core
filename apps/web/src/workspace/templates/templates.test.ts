import { Workbook } from '@usual-office/core';
import { describe, expect, test } from 'vitest';
import { TEMPLATES } from './index.ts';

const expected = [
  ['budget', 'Budget', 'Overview', 'html'],
  ['invoice', 'Invoice', 'Invoice', 'sheet'],
  ['project-tracker', 'Project tracker', 'Tasks', 'sheet'],
  ['meeting-notes', 'Meeting notes', 'Notes', 'doc'],
  ['sales-dashboard', 'Sales dashboard', 'Dashboard', 'html'],
  ['team-okrs', 'Team OKRs', 'OKRs', 'sheet'],
  ['weekly-planner', 'Weekly planner', 'Week', 'sheet'],
  ['habit-tracker', 'Habit tracker', 'Habits', 'sheet'],
] as const;

function open(id: string) {
  const template = TEMPLATES.find((item) => item.id === id);
  if (!template) throw new Error('Missing template ' + id);
  return Workbook.fromJson(template.build());
}

describe('New workbook templates', () => {
  test('the dialog has the eight distinct templates in order', () => {
    expect(TEMPLATES.map(({ id, name }) => [id, name])).toEqual(
      expected.map(([id, name]) => [id, name]),
    );
  });
  test.each(expected)(
    '%s reopens with its first tab selected by order and usable content',
    (id, _name, first, kind) => {
      using book = open(id);
      const tabs = book.sheets();
      expect(tabs[0]).toMatchObject({ name: first, kind });
      expect(tabs.every((tab) => !tab.hidden)).toBe(true);
      expect(new Set(tabs.map((tab) => tab.name)).size).toBe(tabs.length);
      expect(book.allowedDomains()).toEqual([]);
      for (const tab of tabs) {
        if (tab.kind === 'sheet') {
          const cells = book.cells(tab.id);
          expect(cells.length).toBeGreaterThan(0);
          expect(cells.filter((cell) => cell.value.type === 'error')).toEqual([]);
        } else if (tab.kind === 'html') {
          expect(book.page(tab.id).html).toContain('workbook.onChange(render)');
        } else {
          expect(book.doc(tab.id).blocks.length).toBeGreaterThan(1);
        }
      }
    },
  );
  test.each([
    ['budget', 'budget', 'D12', 344.5],
    ['invoice', 'invoice', 'D20', 1643.25],
    ['sales-dashboard', 'sales', 'C14', 130575],
    ['team-okrs', 'okrs', 'F5', 0.75],
    ['habit-tracker', 'habits', 'I5', 5 / 7],
  ] as const)('%s calculates its sample data', (id, sheet, address, result) => {
    using book = open(id);
    expect(book.readRange(sheet, address).rows[0]?.[0]?.value).toEqual({
      type: 'number',
      value: result,
    });
  });
  test('checking a day updates the weekly rate', () => {
    using book = open('habit-tracker');
    book.apply({
      type: 'toggleCheckboxes',
      sheet: 'habits',
      ranges: [{ startRow: 4, endRow: 4, startCol: 3, endCol: 3 }],
    });
    expect(book.readRange('habits', 'I5').rows[0]?.[0]?.value).toEqual({
      type: 'number',
      value: 6 / 7,
    });
  });
  test('meeting notes include an editable action table', () => {
    using book = open('meeting-notes');
    expect(book.doc('notes').blocks.find((block) => block.kind === 'table')?.rows).toHaveLength(4);
  });
});
