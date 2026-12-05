// Data, as Excel for the web's simplified ribbon has it (spec/reference/excel, 15, 16, 22, 53,
// 54, 65): Refresh All · Queries & Connections (no external data here: shown disabled) | Sort
// Ascending · Sort Descending · Custom Sort | Filter | Data Validation · Split Text to Columns
// · Flash Fill · Remove Duplicates | ⋯: Workbook Links, Convert to Data Type (disabled), Group
// (Auto Outline) and Ungroup (Clear Outline).

import { useSyncExternalStore } from 'react';

import { useEditor } from '../editor.tsx';
import { sheetFilter, toggleFilter } from '../filter/sheetFilter.ts';
import { Button, Group, MenuButton, RibbonTab, SplitButton } from './controls.tsx';
import { flashFill, openRemoveDuplicates } from './data/duplicates.tsx';
import { autoOutline, clearOutline, groupLines, ungroupLines } from './data/outline.tsx';
import { openCustomSort, quickSort } from './data/sort.tsx';
import { openTextToColumns } from './data/textToColumns.tsx';
import { openDataValidation } from './data/validation.tsx';
import './data/data.css';

// Below this window width the first groups' labels go, as Excel's simplified ribbon drops labels
// before moving controls into ⋯: the Data Tools group then still fits a 1280-pixel window.
const WIDE = '(min-width: 1500px)';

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
  const outlined = editor.workbook.outlineGroups(sheet).length > 0;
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
        <SplitButton
          label="Refresh All"
          icon="data:refresh-all"
          text={wide}
          disabled
          arrowDisabled
          menu={() => [
            { label: 'Refresh All', icon: 'data:refresh-all', disabled: true },
            { label: 'Refresh', icon: 'data:refresh-all', disabled: true },
          ]}
        />
        <Button
          label="Queries & Connections"
          icon="data:queries-connections"
          text={wide}
          disabled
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
        <SplitButton
          label="Filter"
          icon="filter"
          text
          shortcut="mod+shift+l"
          pressed={filter !== null}
          onClick={filterOn}
          menu={() => [
            {
              label: 'Filter',
              icon: 'filter',
              shortcut: 'mod+shift+l',
              checked: filter !== null,
              run: filterOn,
            },
            {
              label: 'Clear',
              icon: 'clear-filter',
              disabled: filter === null || filter.criteria.length === 0,
              run: () => {
                editor.apply({ type: 'clearFilterCriteria', sheet });
                editor.focusGrid();
              },
            },
            {
              label: 'Reapply',
              icon: 'reapply-filter',
              disabled: filter === null,
              run: () => {
                editor.apply({ type: 'reapplyFilter', sheet });
                editor.focusGrid();
              },
            },
          ]}
        />
      </Group>
      <Group name="Data Tools">
        <Button
          label="Data Validation"
          icon="data:data-validation"
          text
          onClick={() => openDataValidation(editor)}
        />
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
      </Group>
      <Group
        name="Outline"
        more={
          <>
            <SplitButton
              label="Group"
              icon="data:group"
              onClick={() => groupLines(editor)}
              menu={() => [
                { label: 'Group', icon: 'data:group', run: () => groupLines(editor) },
                {
                  label: 'Auto Outline',
                  icon: 'data:auto-outline',
                  run: () => autoOutline(editor),
                },
              ]}
            />
            <SplitButton
              label="Ungroup"
              icon="data:ungroup"
              disabled={!outlined}
              onClick={() => ungroupLines(editor)}
              menu={() => [
                {
                  label: 'Ungroup',
                  icon: 'data:ungroup',
                  disabled: !outlined,
                  run: () => ungroupLines(editor),
                },
                {
                  label: 'Clear Outline',
                  icon: 'data:clear-outline',
                  disabled: !outlined,
                  run: () => clearOutline(editor),
                },
              ]}
            />
          </>
        }
      />
    </RibbonTab>
  );
}
