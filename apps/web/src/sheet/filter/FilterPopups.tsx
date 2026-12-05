// Shows the filter's popup that is open: a column's filter menu, or the advanced sort dialog.

import { FilterMenu } from './FilterMenu.tsx';
import { useFilterPopup } from './sheetFilter.ts';
import { SortDialog } from './SortDialog.tsx';
import './filter.css';

export function FilterPopups() {
  const popup = useFilterPopup();
  if (popup === undefined) return null;
  if (popup.kind === 'sort') return <SortDialog range={popup.range} />;
  // Each opening reads the column afresh.
  return (
    <FilterMenu
      key={`${popup.column}:${popup.at.x}:${popup.at.y}`}
      column={popup.column}
      at={popup.at}
      tableRange={popup.range}
    />
  );
}
