import type { Paragraph, SheetInfo, Workbook } from '@usual-office/core';

export type CellValues = ReadonlyMap<string, string>;

const CELL = /^\$?[a-z]+\$?[1-9][0-9]*$/i;

export function cellAddressPart(address: string): string | undefined {
  const cell = address.slice(address.lastIndexOf('!') + 1).trim();
  return CELL.test(cell) ? cell.toUpperCase() : undefined;
}

export function cellSource(address: string, sheets: readonly SheetInfo[]) {
  const bang = address.lastIndexOf('!');
  if (bang <= 0) return undefined;
  const qualifier = address.slice(0, bang);
  const name =
    qualifier.startsWith("'") && qualifier.endsWith("'")
      ? qualifier.slice(1, -1).replaceAll("''", "'")
      : qualifier;
  // The engine checks IDs before names, so the picker follows the same rule.
  const sheet =
    sheets.find((s) => s.id === name) ??
    sheets.find((s) => s.name.toLowerCase() === name.toLowerCase());
  return sheet?.kind === 'sheet' ? sheet : undefined;
}

export function readCellValue(workbook: Workbook, sheet: string, ref: string): string | undefined {
  try {
    return workbook.docText(sheet, ref);
  } catch {
    // A source sheet may have been removed or renamed since the field was inserted.
    return undefined;
  }
}

/** Resolve repeated references once per workbook version, for drawing and printing. */
export function readCellValues(
  workbook: Workbook,
  sheet: string,
  paragraphs: readonly Paragraph[],
): CellValues {
  const values = new Map<string, string>();
  for (const paragraph of paragraphs) {
    for (const { object } of paragraph.runs ?? []) {
      if (object?.kind === 'cell' && !values.has(object.ref)) {
        values.set(object.ref, readCellValue(workbook, sheet, object.ref) ?? '#REF!');
      }
    }
  }
  return values;
}

/** Display changes also invalidate measured lines and their split offsets. */
export function cellLayoutKey(paragraph: Paragraph, values?: CellValues): string {
  if (!values?.size) return '';
  const fields = (paragraph.runs ?? []).flatMap(({ object }) =>
    object?.kind === 'cell' ? [values.get(object.ref) ?? ''] : [],
  );
  return fields.length === 0 ? '' : JSON.stringify(fields);
}
