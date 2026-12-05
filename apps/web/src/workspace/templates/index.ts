import { Workbook, type SheetKind } from '@usual-office/core';
import { meetingNotes, weeklyNotes } from './documents.ts';
import { dashboard, dashboards } from './pages.ts';
import { budget, habits, invoice, okrs, sales, tasks, week } from './sheets.ts';

export type Template = {
  /** Stable id, e.g. 'budget'. */
  id: string;
  /** The button's and the new workbook's name. */
  name: string;
  /** The engine's file JSON, in tab order. */
  build(): string;
};

type Tab = [id: string, name: string, kind: SheetKind, fill: (book: Workbook) => void];

function template(templateId: string, templateName: string, tabs: Tab[]): Template {
  return {
    id: templateId,
    name: templateName,
    build() {
      using book = Workbook.create();
      const [initial] = book.sheets();
      for (const [id, name, kind] of tabs) book.apply({ type: 'addTab', id, name, kind });
      if (initial) book.apply({ type: 'removeSheet', sheet: initial.id });
      for (const [, , , fill] of tabs) fill(book);
      return book.toJson();
    },
  };
}

export const TEMPLATES: readonly Template[] = [
  template('budget', 'Budget', [
    ['overview', 'Overview', 'html', (book) => dashboard(book, 'overview', dashboards.spending)],
    ['budget', 'Budget', 'sheet', budget],
  ]),
  template('invoice', 'Invoice', [['invoice', 'Invoice', 'sheet', invoice]]),
  template('project-tracker', 'Project tracker', [
    ['tasks', 'Tasks', 'sheet', tasks],
    ['overview', 'Overview', 'html', (book) => dashboard(book, 'overview', dashboards.project)],
  ]),
  template('meeting-notes', 'Meeting notes', [['notes', 'Notes', 'doc', meetingNotes]]),
  template('sales-dashboard', 'Sales dashboard', [
    ['dashboard', 'Dashboard', 'html', (book) => dashboard(book, 'dashboard', dashboards.revenue)],
    ['sales', 'Sales', 'sheet', sales],
  ]),
  template('team-okrs', 'Team OKRs', [
    ['okrs', 'OKRs', 'sheet', okrs],
    ['summary', 'Summary', 'html', (book) => dashboard(book, 'summary', dashboards.objectives)],
  ]),
  template('weekly-planner', 'Weekly planner', [
    ['week', 'Week', 'sheet', week],
    ['notes', 'Notes', 'doc', weeklyNotes],
  ]),
  template('habit-tracker', 'Habit tracker', [['habits', 'Habits', 'sheet', habits]]),
];
