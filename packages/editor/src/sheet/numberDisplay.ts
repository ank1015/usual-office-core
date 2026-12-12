import {
  formattedEntryDisplay,
  type CellFormat,
  type CellView,
  type Op,
} from '@usual-office/core/sheets';

import { DEFAULT_FONT_SIZE, GRID_FALLBACK_FONT, TEXT_PADDING, textWidth } from './cellStyle.ts';
import { DEFAULT_COLUMN_WIDTH } from './gridGeometry.ts';
import type { SheetView } from './editor.tsx';
import { contains, mergeAt } from './gridSelection.ts';
import { columnAt } from './sheetData.ts';

function numberLook(format: CellFormat | undefined) {
  const f = format ?? {};
  const indent = f.horizontalAlign === 'center' ? 0 : (f.indent ?? 0) * 8;
  return {
    font: f.baseline ? { ...f, fontSize: (f.fontSize ?? DEFAULT_FONT_SIZE) * 0.72 } : f,
    inset: 2 * TEXT_PADDING + 1 + indent,
    indent,
  };
}

/** The number Excel can show at this width. Its underlying display and formula bar are unchanged. */
export function fitNumber(
  cell: CellView | undefined,
  format: CellFormat | undefined,
  width: number,
): string | undefined {
  if (cell?.value.type !== 'number' || !cell.display) return cell?.display;
  if (format?.rotation === 'vertical') return cell.display;
  const { font, inset, indent } = numberLook(format);
  const turn = ((Math.abs(format?.rotation ?? 0) % 180) * Math.PI) / 180;
  const room = (width - inset) / Math.max(0.0001, Math.abs(Math.cos(turn)));
  const fits = (text: string) => textWidth(text, font) <= room;
  const hashes = /^#+$/.test(cell.display);
  if (!hashes && fits(cell.display)) return cell.display;

  if (!cell.formattedNumber && !hashes) {
    const value = cell.value.value;
    const [, fraction = ''] = cell.display.split('.');
    if (!/[eE]/.test(cell.display) && fraction.length > 0) {
      for (let places = fraction.length - 1; places >= 0; places--) {
        const fixed = value.toFixed(places);
        if (Number(fixed) === 0 && value !== 0) break;
        const text = places === 0 ? fixed : fixed.replace(/\.?0+$/, '');
        if (fits(text)) return text;
      }
    }
    for (let places = 5; places >= 0; places--) {
      const [mantissa = '', exponent = '0'] = value.toExponential(places).split('e');
      const exp = Number(exponent);
      const base = places === 0 ? mantissa : mantissa.replace(/\.?0+$/, '');
      const text = `${base}E${exp < 0 ? '-' : '+'}${String(Math.abs(exp)).padStart(2, '0')}`;
      if (fits(text)) return text;
    }
  }
  // Excel fills the cell with signs up to a couple of pixels from its edges.
  const hash = textWidth('#', font);
  const hashRoom = (width - indent - 3) / Math.max(0.0001, Math.abs(Math.cos(turn)));
  return '#'.repeat(Math.max(1, Math.min(2000, Math.floor(hashRoom / hash))));
}

/** A typed formatted number can grow an untouched column in the same undo step as the entry. */
export function widenNumberEntry(
  view: Pick<SheetView, 'layout' | 'merges' | 'formats'>,
  entry: Extract<Op, { type: 'setCell' }>,
  ops: Op[],
): Op | undefined {
  const { sheet, row, col, input } = entry;
  if (input === '' || input.startsWith('=') || input.startsWith("'")) return;
  const layout = columnAt(view.layout, col);
  if (layout?.hidden || (layout?.width !== undefined && !layout.automatic)) return;
  if (mergeAt(view.merges, row, col)) return;
  const format = view.formats.at(row, col);
  if (format?.rotation) return;
  const inherited = ops.findLast(
    (op) =>
      op.type === 'setFormat' &&
      op.sheet === sheet &&
      contains(op.range, row, col) &&
      op.format.numberFormat !== undefined,
  );
  const numberFormat =
    inherited?.type === 'setFormat'
      ? (inherited.format.numberFormat ?? undefined)
      : format?.numberFormat;
  const display = formattedEntryDisplay(input, numberFormat, new Date().getFullYear());
  if (!display || /^#+$/.test(display)) return;
  const { font, inset } = numberLook(format);
  // The saved width must also fit while the bundled cell font loads on reopening.
  const measure = Math.max(textWidth(display, font), textWidth(display, font, GRID_FALLBACK_FONT));
  const width = Math.min(2000, Math.ceil(measure + inset + 2));
  if (width > (layout?.width ?? DEFAULT_COLUMN_WIDTH)) {
    return { type: 'setColumnWidth', sheet, start: col, end: col, width, automatic: true };
  }
}
