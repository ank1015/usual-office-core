// Shows the open column filter menu.

import { FilterMenu } from './FilterMenu.tsx';
import { useFilterPopup } from './sheetFilter.ts';
import './filter.css';

export function FilterPopups() {
  const popup = useFilterPopup();
  if (popup === undefined) return null;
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
