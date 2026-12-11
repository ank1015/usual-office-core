// Merge & Center and its menu, as Excel's (35): Merge & Center, Merge Across, Merge Cells,
// Unmerge Cells. A merge that would lose values asks first.

import type { MergeHow, Op, Range } from '@usual-office/core/sheets';

import type { Editor } from '../../editor.tsx';
import { contains, mergesIn, sameRange } from '../../gridSelection.ts';
import { Icon } from '../../../editor/ribbon/Icon.tsx';
import type { MenuEntry } from '../../../editor/ribbon/menu.tsx';
import { openDialog } from '../hosts.tsx';
import { RibbonDialog } from '../RibbonDialog.tsx';

type How = MergeHow | 'center';

/**
 * The merged cells merging the range would make: how many, and whether a merge is one of them.
 * Counted, not listed: merging whole columns across makes one per row, a million.
 */
function merged(range: Range, how: MergeHow) {
  const rows = range.endRow - range.startRow + 1;
  const cols = range.endCol - range.startCol + 1;
  if (how === 'all')
    return { count: rows === 1 && cols === 1 ? 0 : 1, has: (m: Range) => sameRange(m, range) };
  if (how === 'horizontally')
    return {
      count: cols > 1 ? rows : 0,
      has: (m: Range) =>
        m.startRow === m.endRow && m.startCol === range.startCol && m.endCol === range.endCol,
    };
  return {
    count: rows > 1 ? cols : 0,
    has: (m: Range) =>
      m.startCol === m.endCol && m.startRow === range.startRow && m.endRow === range.endRow,
  };
}

/** What each choice would do to the selection: those that change it are enabled. */
function choices(editor: Editor) {
  const { ranges, view } = editor;
  const range = ranges.length === 1 ? ranges[0] : undefined;
  const can = (how: MergeHow) => {
    if (range === undefined) return false;
    const made = merged(range, how);
    if (made.count === 0) return false;
    const now = view.merges.filter(
      (m) => contains(range, m.startRow, m.startCol) && contains(range, m.endRow, m.endCol),
    );
    // Merges do not overlap: as many as it would make, each one of them, are all of them.
    return !(made.count === now.length && now.every(made.has));
  };
  return {
    range,
    isMerge: range !== undefined && view.merges.some((m) => sameRange(m, range)),
    all: can('all'),
    across: can('horizontally'),
    unmerge: ranges.some((r) => mergesIn(view.merges, r).length > 0),
  };
}

const LOSS: Record<How, string> = {
  all: 'Merging cells only keeps the upper-left value and discards other values.',
  center: 'Merging cells only keeps the upper-left value and discards other values.',
  vertically: 'Merging cells vertically only keeps the topmost values.',
  horizontally: 'Merging cells across only keeps the leftmost values.',
};

/** Whether merging would remove inputs: those not in the top-left of a merged cell made. */
function losesValues(editor: Editor, range: Range, how: How) {
  return editor.view.cells.some(
    ({ row, col }) =>
      contains(range, row, col) &&
      !(how === 'all' || how === 'center'
        ? row === range.startRow && col === range.startCol
        : how === 'horizontally'
          ? col === range.startCol
          : row === range.startRow),
  );
}

function opOf(editor: Editor, range: Range, how: How): Op {
  return how === 'center'
    ? { type: 'mergeAndCenter', sheet: editor.sheet, range }
    : { type: 'merge', sheet: editor.sheet, range, how };
}

function merge(editor: Editor, how: How) {
  const { range } = choices(editor);
  if (range === undefined) return;
  const apply = () => {
    editor.apply(opOf(editor, range, how));
    editor.focusGrid();
  };
  if (!losesValues(editor, range, how)) {
    apply();
    return;
  }
  openDialog(editor, (close) => (
    <RibbonDialog
      title="Excel"
      className="x-merge-warning"
      action="OK"
      close={close}
      submit={() => {
        close();
        apply();
      }}
    >
      <div className="x-merge-message">
        <Icon icon="layout:info" />
        <div>
          <p>{LOSS[how]}</p>
          <a href="https://feedbackportal.microsoft.com/" target="_blank" rel="noopener noreferrer">
            Give Feedback to Microsoft
          </a>
        </div>
      </div>
    </RibbonDialog>
  ));
}

function unmerge(editor: Editor) {
  editor.apply(editor.ranges.map((range) => ({ type: 'unmerge', sheet: editor.sheet, range })));
  editor.focusGrid();
}

/** Merge & Center's main part: unmerges a merged cell, else merges and centres. */
export function mergeOrUnmerge(editor: Editor) {
  const c = choices(editor);
  if (c.isMerge) unmerge(editor);
  else if (c.all) merge(editor, 'center');
  else editor.focusGrid();
}

export function mergeEntries(editor: Editor): MenuEntry[] {
  const c = choices(editor);
  return [
    { type: 'heading', label: 'Merge & Unmerge Cells' },
    {
      label: 'Merge & Center',
      icon: 'merge-center',
      disabled: !c.all,
      run: () => merge(editor, 'center'),
    },
    {
      label: 'Merge Across',
      icon: 'merge-across',
      disabled: !c.across,
      run: () => merge(editor, 'horizontally'),
    },
    {
      label: 'Merge Cells',
      icon: 'merge-cells',
      disabled: !c.all,
      run: () => merge(editor, 'all'),
    },
    {
      label: 'Unmerge Cells',
      icon: 'unmerge-cells',
      disabled: !c.unmerge,
      run: () => unmerge(editor),
    },
  ];
}
