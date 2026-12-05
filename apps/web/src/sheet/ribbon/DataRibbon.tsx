import { useSyncExternalStore } from 'react';

import { useEditor } from '../editor.tsx';
import { sheetFilter, toggleFilter } from '../filter/sheetFilter.ts';
import { Button, Group, MenuButton, openPane, RibbonTab } from './controls.tsx';
import { flashFill, openRemoveDuplicates } from './data/duplicates.tsx';
import { autoOutline, clearOutline, groupLines, ungroupLines } from './data/outline.tsx';
import { openCustomSort, quickSort } from './data/sort.tsx';
import { openTextToColumns } from './data/textToColumns.tsx';
import { openDataValidation } from './data/validation.tsx';
import './data/data.css';

// Below this window width the first groups' labels go, as Excel's simplified ribbon drops labels
// before moving controls into ⋯: the Data Tools group then still fits a 1280-pixel window.
const WIDE = '(min-width: 1750px)';

function useWide() {
  return useSyncExternalStore(
    (listener) => {
      const query = matchMedia(WIDE);
      query.addEventListener('change', listener);
      return () => query.removeEventListener('change', listener);
    },
    () => matchMedia(WIDE).matches,
  );
}

export function DataRibbon() {
  const wide = useWide();
  const editor = useEditor();
  const { sheet } = editor;
  const { filter } = sheetFilter(editor);
  const groups = editor.workbook.outlineGroups(sheet);
  const filtering = filter !== null;
  const hasCriteria = filtering && filter.criteria.length > 0;
  const filterLabel = filtering ? 'Remove Filter' : 'Create Filter';
  const filterOn = () => {
    toggleFilter(editor);
    editor.focusGrid();
  };
  return (
    <RibbonTab label="Data tools">
      <Group
        name="Data"
        more={<Button label="Workbook Links" icon="data:workbook-links" disabled />}
      >
        <Button label="Refresh All" icon="data:refresh-all" text={wide} disabled />
        <Button
          label="Queries & Connections"
          icon="data:queries-connections"
          text={wide}
          onClick={() =>
            openPane({
              id: 'queries-and-connections',
              title: 'Queries & Connections',
              render: () => (
                <p className="x-connections-empty">No queries or connections in this workbook.</p>
              ),
            })
          }
        />
      </Group>
      <Group
        name="Convert to Data Type"
        more={
          <MenuButton
            label="Convert to Data Type"
            icon="data:data-type"
            disabled
            menu={() => [
              { label: 'Stocks', disabled: true },
              { label: 'Currencies', disabled: true },
              { label: 'Geography', disabled: true },
            ]}
          />
        }
      />
      <Group name="Sort">
        <Button
          label="Sort Ascending"
          icon="sort-ascending"
          text={wide}
          onClick={() => quickSort(editor, true)}
        />
        <Button
          label="Sort Descending"
          icon="sort-descending"
          text={wide}
          onClick={() => quickSort(editor, false)}
        />
        <Button
          label="Custom Sort"
          icon="custom-sort"
          text={wide}
          onClick={() => openCustomSort(editor)}
        />
      </Group>
      <Group name="Filter">
        <Button
          label={filterLabel}
          icon="filter"
          text
          shortcut="mod+shift+l"
          keywords={['Filter']}
          pressed={filtering}
          onClick={filterOn}
        />
        <Button
          label="Clear"
          icon="clear-filter"
          text
          disabled={!hasCriteria}
          onClick={() => {
            editor.apply({ type: 'clearFilterCriteria', sheet });
            editor.focusGrid();
          }}
        />
        <Button
          label="Reapply"
          icon="reapply-filter"
          text
          disabled={!filtering}
          onClick={() => {
            editor.apply({ type: 'reapplyFilter', sheet });
            editor.focusGrid();
          }}
        />
      </Group>
      <Group name="Data Tools">
        <Button
          label="Split Text to Columns"
          icon="data:text-to-columns"
          text
          onClick={() => openTextToColumns(editor)}
        />
        <Button
          label="Flash Fill"
          icon="data:flash-fill"
          text
          shortcut="mod+e"
          onClick={() => flashFill(editor)}
        />
        <Button
          label="Remove Duplicates"
          icon="data:remove-duplicates"
          text
          onClick={() => openRemoveDuplicates(editor)}
        />
        <Button
          label="Data Validation"
          icon="data:data-validation"
          text
          onClick={() => openDataValidation(editor)}
        />
      </Group>
      <Group name="Outline">
        <MenuButton
          label="Group"
          icon="data:group"
          text
          menu={() => [
            { label: 'Group Rows', icon: 'data:group', run: () => groupLines(editor, 'rows') },
            {
              label: 'Group Columns',
              icon: 'data:group',
              run: () => groupLines(editor, 'columns'),
            },
            { type: 'divider' },
            { label: 'Auto Outline', icon: 'data:auto-outline', run: () => autoOutline(editor) },
          ]}
        />
        <MenuButton
          label="Ungroup"
          icon="data:ungroup"
          text
          disabled={!groups.length}
          menu={() => [
            {
              label: 'Ungroup Rows',
              icon: 'data:ungroup',
              disabled: !groups.some((g) => g.axis === 'rows'),
              run: () => ungroupLines(editor, 'rows'),
            },
            {
              label: 'Ungroup Columns',
              icon: 'data:ungroup',
              disabled: !groups.some((g) => g.axis === 'columns'),
              run: () => ungroupLines(editor, 'columns'),
            },
            { type: 'divider' },
            { label: 'Clear Outline', icon: 'data:clear-outline', run: () => clearOutline(editor) },
          ]}
        />
      </Group>
    </RibbonTab>
  );
}
