// Like DocRibbon, append {name, Commands} descriptors for the current selection. Each
// descriptor supplies its own predicate; several tabs can belong to the same object.
import { useSelectedChart } from '../chart/chartStore.ts';
import { useEditor } from '../editor.tsx';
import { useSheetTables } from '../table/tableActions.ts';
import { tableAt } from '../table/tableModel.ts';
import { useObjects } from './insert/objectStore.ts';
import { TableDesignRibbon } from './TableDesignRibbon.tsx';
import type { RibbonTabSpec } from './WorkbookRibbon.tsx';

function useRibbonSelection() {
  const { selection } = useEditor();
  const { drawing, pivot } = useObjects();
  const chart = useSelectedChart();
  const table = tableAt(useSheetTables(), selection.active.row, selection.active.col);
  return { chart, drawing, pivot, table: chart || drawing || pivot ? undefined : table };
}

const contextual: (RibbonTabSpec & {
  when: (selection: ReturnType<typeof useRibbonSelection>) => boolean;
})[] = [
  { name: 'Table Design', Commands: TableDesignRibbon, when: ({ table }) => table !== undefined },
];

export function useContextualTabs() {
  const selected = useRibbonSelection();
  return contextual.filter((tab) => tab.when(selected));
}
