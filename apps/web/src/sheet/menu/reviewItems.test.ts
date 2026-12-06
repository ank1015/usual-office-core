import { type CellNote, type Range } from '@usual-office/core/sheets';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Editor } from '../editor.tsx';
import type { MenuEntry } from './entries.ts';
import { changesItem, reviewItems } from './reviewItems.ts';

const showChanges = vi.hoisted(() => vi.fn());
vi.mock('../history/request.ts', () => ({ showChanges }));

const range = (startRow: number, startCol: number, endRow: number, endCol: number): Range => ({
  startRow,
  startCol,
  endRow,
  endCol,
});

/** An editor of one sheet with these notes, the selection `last` with its active cell at its start. */
function editorWith(notes: CellNote[], last: Range): Editor {
  const workbook = { notes: () => notes, comments: () => [] };
  return {
    workbook,
    sheet: 'sheet-1',
    sheets: [{ id: 'sheet-1' }],
    version: Math.random(),
    selection: { active: { row: last.startRow, col: last.startCol }, prior: [], last },
    ranges: [last],
    focusGrid: () => {},
  } as unknown as Editor;
}

const labels = (entries: MenuEntry[]) => entries.map((e) => (e === 'divider' ? '-' : e.label));

function run(entries: MenuEntry[], label: string) {
  const entry = entries.find((e) => e !== 'divider' && e.label === label);
  if (entry === undefined || entry === 'divider') throw new Error(`No ${label}`);
  entry.run?.();
}

describe('the grid menu’s notes and Show Changes', () => {
  beforeEach(() => showChanges.mockClear());

  it('offers New Comment and New Note without annotations', () => {
    expect(labels(reviewItems(editorWith([], range(1, 1, 1, 1))))).toEqual([
      'New Comment',
      'New Note',
    ]);
  });

  it('offers note-specific actions in a submenu without New Comment', () => {
    const notes = [{ row: 1, col: 1, text: 'Hi' }];
    const [entry] = reviewItems(editorWith(notes, range(1, 1, 1, 1)));
    expect(entry !== undefined && entry !== 'divider' && labels(entry.submenu ?? [])).toEqual([
      'Edit Note',
      'Delete Note',
      'Show/Hide Note',
      'Convert Note',
    ]);
  });

  it('Show Changes asks for the selection’s changes', () => {
    run([changesItem(editorWith([], range(1, 0, 29, 3)))], 'Show Changes');
    expect(showChanges).toHaveBeenCalledWith({ scope: 'range', sheet: 'sheet-1', range: 'A2:D30' });
    run([changesItem(editorWith([], range(1, 1, 1, 1)))], 'Show Changes');
    expect(showChanges).toHaveBeenLastCalledWith({ scope: 'range', sheet: 'sheet-1', range: 'B2' });
  });
});
