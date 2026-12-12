import { lineBounds, piecesById } from '../dom.ts';
import { besideBlock } from './blocks.ts';
import { lengthOf, type DocIndex, type DocSelection, type Place } from '../model.ts';
import { addRow, cellCaret } from './commands.ts';
import type { Edit } from '../edits.ts';
import { selectionIn } from '../../shadow.ts';

function onEdgeLine(root: HTMLElement | null, place: Place, up: boolean) {
  const dom = root ? selectionIn(root) : null;
  if (!dom?.focusNode) return false;
  const holder = dom.focusNode instanceof Element ? dom.focusNode : dom.focusNode.parentElement;
  const piece = holder?.closest<HTMLElement>('p[data-p]');
  if (!piece || piece.dataset['p'] !== place.paragraph) return false;
  const range = new Range();
  range.setStart(dom.focusNode, dom.focusOffset);
  range.collapse(true);
  const rect = range.getClientRects()[0];
  if (!rect) return true;
  const bounds = lineBounds(
    piece,
    piece.offsetWidth ? piece.getBoundingClientRect().width / piece.offsetWidth : 1,
  );
  const middle = (rect.bottom + rect.top) / 2;
  return up ? middle <= (bounds[1] ?? middle) : middle >= (bounds.at(-2) ?? middle);
}

export function openCellMenu(root: HTMLElement | null, place: Place) {
  const piece = root && piecesById(root).get(place.paragraph)?.[0];
  if (!piece) return false;
  const rect = piece.getBoundingClientRect();
  piece.dispatchEvent(
    new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: rect.left,
      clientY: rect.bottom,
    }),
  );
  return true;
}

export function tableKey(
  index: DocIndex,
  at: DocSelection,
  e: KeyboardEvent,
  root: HTMLElement | null,
): Edit | Place | DocSelection | undefined {
  const { key } = e;
  if (key !== 'Tab' && !key.startsWith('Arrow')) return;
  const here = index.cells.get(at.focus.paragraph);

  const back = key === 'Tab' ? e.shiftKey : key === 'ArrowLeft' || key === 'ArrowUp';
  const vertical = key === 'ArrowUp' || key === 'ArrowDown';
  if (!here) {
    if (key === 'Tab' || index.container) return;
    const target = besideBlock(index, at.focus.paragraph, back);
    if (!target || !index.cells.has(target.paragraph)) return;
    const block = index.paragraph(at.focus.paragraph);
    if (
      !block ||
      (vertical ? !onEdgeLine(root, at.focus, back) : at.focus.at !== (back ? 0 : lengthOf(block)))
    )
      return;
    return target;
  }
  const { grid, position } = here;
  if (key !== 'Tab') {
    const paragraph = index.paragraph(at.focus.paragraph);
    const neighbor = besideBlock(index, at.focus.paragraph, back);
    if (
      neighbor &&
      index.cells.get(neighbor.paragraph)?.grid !== grid &&
      paragraph &&
      (vertical
        ? onEdgeLine(root, at.focus, back)
        : at.focus.at === (back ? 0 : lengthOf(paragraph)))
    )
      return neighbor;
    const edge = cellCaret(position.cell, !back).focus;
    if (at.focus.paragraph !== edge.paragraph) return;
    if (vertical ? !onEdgeLine(root, at.focus, back) : at.focus.at !== edge.at) return;
  }
  const target = vertical
    ? grid.at(back ? position.row - 1 : position.bottom, position.col)
    : grid.cells[grid.cells.indexOf(position) + (back ? -1 : 1)];
  if (target) {
    if (key === 'Tab')
      return { anchor: cellCaret(target.cell).focus, focus: cellCaret(target.cell, true).focus };
    const p = cellCaret(target.cell, key === 'ArrowLeft' || key === 'ArrowUp').focus;
    if (vertical) p.at = index.clamp({ ...p, at: at.focus.at }).at;
    return p;
  }
  if (key === 'Tab') return back ? at.focus : addRow(grid, grid.table.rows.length, 0);
  return besideBlock(index, grid.table.id, back) ?? at.focus;
}
