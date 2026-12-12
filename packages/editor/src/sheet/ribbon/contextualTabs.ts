// Like DocRibbon, append {name, Commands} descriptors for the current selection. Each
// descriptor supplies its own predicate; several tabs can belong to the same object.
import { useMemo, useLayoutEffect } from 'react';
import type { Sheets } from '@usual-office/core/sheets';
import { useSelectedChart } from '../chart/chartStore.ts';
import { useEditor } from '../editor.tsx';
import { useSheetTables } from '../table/tableActions.ts';
import { tableAt } from '../table/tableModel.ts';
import { useObjects } from './insert/objectStore.ts';
import { TableDesignRibbon } from './TableDesignRibbon.tsx';
import { setRibbonTab } from '../../editor/ribbon/commands.ts';
import { DrawingFormatRibbon } from './DrawingFormatRibbon.tsx';
import { PivotAnalyzeRibbon, PivotDesignRibbon } from './PivotRibbon.tsx';
import { ChartDesignRibbon, ChartFormatRibbon } from './ChartRibbon.tsx';
import type { RibbonTabSpec } from './WorkbookRibbon.tsx';
import { useEditorInstance } from '../../host.tsx';

function selectedDrawing(
  workbook: Sheets,
  sheet: string,
  id: string | undefined,
  _version: number,
) {
  return id ? workbook.drawings(sheet).find((item) => item.id === id) : undefined;
}

function useRibbonSelection() {
  const { workbook, sheet, version, selection } = useEditor();
  const { drawing: drawingId, pivot: pivotId } = useObjects();
  const drawing = useMemo(
    () => selectedDrawing(workbook, sheet, drawingId, version),
    [workbook, sheet, drawingId, version],
  );
  const pivot =
    pivotId && workbook.pivotTables(sheet).some((p) => p.id === pivotId) ? pivotId : undefined;
  const chartId = useSelectedChart();
  const chart =
    chartId && workbook.charts(sheet).some((c) => c.id === chartId) ? chartId : undefined;
  const table = tableAt(useSheetTables(), selection.active.row, selection.active.col);
  return { chart, drawing, pivot, table: chart || drawing || pivot ? undefined : table };
}

const contextual: (RibbonTabSpec & {
  when: (selection: ReturnType<typeof useRibbonSelection>) => boolean;
})[] = [
  { name: 'Chart Design', keyTip: 'JC', Commands: ChartDesignRibbon, when: ({ chart }) => !!chart },
  { name: 'Chart Format', keyTip: 'JA', Commands: ChartFormatRibbon, when: ({ chart }) => !!chart },
  {
    name: 'Shape Format',
    keyTip: 'JD',
    Commands: DrawingFormatRibbon,
    when: ({ drawing }) => drawing?.content.type === 'shape' || drawing?.content.type === 'textBox',
  },
  {
    name: 'Picture Format',
    keyTip: 'JP',
    Commands: DrawingFormatRibbon,
    when: ({ drawing }) => drawing?.content.type === 'picture',
  },
  {
    name: 'PivotTable Analyze',
    keyTip: 'JT',
    Commands: PivotAnalyzeRibbon,
    when: ({ pivot }) => !!pivot,
  },
  {
    name: 'PivotTable Design',
    keyTip: 'JY',
    Commands: PivotDesignRibbon,
    when: ({ pivot }) => !!pivot,
  },
  {
    name: 'Table Design',
    keyTip: 'JT',
    Commands: TableDesignRibbon,
    when: ({ table }) => table !== undefined,
  },
];

export function useContextualTabs() {
  const selected = useRibbonSelection();
  const tabs = contextual.filter((tab) => tab.when(selected));
  const object = selected.chart ?? selected.drawing?.id ?? selected.pivot;
  const first = object ? tabs[0]?.name : undefined;
  const editor = useEditorInstance();
  useLayoutEffect(() => {
    if (object && first) setRibbonTab({ tab: first }, editor);
  }, [object, first, editor]);
  return tabs;
}
