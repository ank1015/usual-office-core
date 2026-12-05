// The toolbar's Create a filter: pressed while the sheet has a filter, which pressing removes.

import { useEditor } from '../editor.tsx';
import { Tool } from '../toolbar/tools.tsx';
import { toggleFilter, useSheetFilter } from './sheetFilter.ts';
import './filter.css';

export function FilterTool() {
  const editor = useEditor();
  const { filter } = useSheetFilter();
  return (
    <Tool
      label="Create a filter"
      icon="filter"
      className="filter-tool"
      pressed={filter !== null}
      onClick={() => {
        toggleFilter(editor);
        editor.focusGrid();
      }}
    />
  );
}
