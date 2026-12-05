// Reading a PivotTable and its report from the engine. Workbook reads depend on its edit
// version because apply mutates it in place: each read takes it, for `useMemo`.

import {
  CoreError,
  type PivotData,
  type PivotTable,
  type Workbook,
} from '@usual-office/core/sheets';

export function readPivot(
  workbook: Workbook,
  sheet: string,
  id: string,
  _version: number,
): PivotTable | undefined {
  return workbook.pivotTables(sheet).find((p) => p.id === id);
}

/** The report, or why the engine cannot make it (its source is too big). */
export function readPivotData(
  workbook: Workbook,
  sheet: string,
  id: string,
  _version: number,
): { data: PivotData } | { error: string } {
  try {
    return { data: workbook.pivotData(sheet, id) };
  } catch (error) {
    if (error instanceof CoreError) return { error: error.message };
    throw error;
  }
}
