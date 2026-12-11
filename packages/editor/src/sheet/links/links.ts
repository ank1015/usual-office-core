// The open sheet's links, and opening one. Insert › Link's dialog (`InsertLink.tsx`) makes them.

import { type Op, type Range, type Sheets } from '@usual-office/core/sheets';
import { cellKey, type Editor, useEditor } from '../editor.tsx';
import { contains, type Selection, sameRange } from '../gridSelection.ts';
import { hrefOf, resolvePlace, typedLink } from './linkUrl.ts';
import { hostIn } from '../scope.ts';
import { openLink } from '../../host.tsx';

type Cell = { sheet: string; row: number; col: number };

const EMPTY_LINKS = new Map<string, string>();
// Shared by every editor on the page: kept by workbook and versions, read again for another.
// The links of one sheet as of one change, kept for the panes that draw it.
let cache:
  { workbook: Sheets; sheet: string; version: number; links: Map<string, string> } | undefined;

/** A sheet's links, by `row:col`. */
export function linksOf(
  editor: Pick<Editor, 'workbook' | 'sheet' | 'version'> & { parts?: Editor['parts'] },
  sheet?: string,
) {
  const { workbook, version, parts } = editor;
  const linksVersion = parts?.links ?? version;
  const of = sheet ?? editor.sheet;
  if (cache?.workbook !== workbook || cache.sheet !== of || cache.version !== linksVersion) {
    const read = workbook.links(of);
    const links =
      read.length === 0 ? EMPTY_LINKS : new Map(read.map((l) => [cellKey(l.row, l.col), l.url]));
    cache = { workbook, sheet: of, version: linksVersion, links };
  }
  return cache.links;
}

/** The open sheet's links, by `row:col`, read again only when links change. */
export function useLinks() {
  return linksOf(useEditor());
}

/** Whether the selection is one cell: a cell, or a merged cell. */
export function isOneCell(selection: Selection, merges: Range[]) {
  const { prior, last } = selection;
  if (prior.length > 0) return false;
  if (last.startRow === last.endRow && last.startCol === last.endCol) return true;
  return merges.some((merge) => sameRange(merge, last));
}

/**
 * Clear formatting takes off the links of the cells in the ranges, as in Sheets, but for a
 * cell whose text is its own address: Sheets shows such a cell as a link whatever its format.
 */
export function clearedLinks(editor: Editor, ranges: Range[], includeTyped = false): Op[] {
  const { sheet } = editor;
  const inputs = includeTyped
    ? undefined
    : new Map(editor.view.cells.map((c) => [cellKey(c.row, c.col), c.input]));
  return editor.workbook.links(sheet, true).flatMap(({ row, col, url }) => {
    if (!ranges.some((range) => contains(range, row, col))) return [];
    if (inputs !== undefined && typedLink(inputs.get(cellKey(row, col)) ?? '') === url) return [];
    return [{ type: 'setLink', sheet, row, col, url: null }];
  });
}

/** Goes to the place in the workbook a link names: its sheet, and its range selected. */
function goToPlace(editor: Editor, url: string) {
  const found = resolvePlace(editor.workbook, editor.sheets, editor.sheet, url);
  if (found === undefined) return;
  const range = found.range ?? { startRow: 0, startCol: 0, endRow: 0, endCol: 0 };
  const active = { row: range.startRow, col: range.startCol };
  const select = () => {
    // Scrolled to its first cell, then the whole range selected.
    editor.goToCell.current?.(active);
    editor.setSelection({ active, prior: [], last: range });
  };
  if (found.sheet.id === editor.sheet) {
    select();
    editor.focusGrid();
    return;
  }
  editor.openSheet(found.sheet.id);
  editor.setSelection({ active, prior: [], last: range });
  // The sheet's grid is made afresh: it scrolls once it is there.
  requestAnimationFrame(select);
}

/** Opens a link: a place in the workbook here, anything else in a new tab. */
export function followLink(editor: Editor, url: string) {
  if (url.startsWith('#')) goToPlace(editor, url);
  else openLink(hostIn(editor), hrefOf(url));
}

export type { Cell };
