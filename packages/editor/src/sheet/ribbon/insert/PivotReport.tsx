// A PivotTable's report over the cells at its anchor, drawn as Excel's are (compact form, the
// default style "Light 16": a blue header row, bold outer items and totals). Each report column
// is the sheet's column under it, as wide: a change to the report widens the sheet's columns to
// fit it, as Excel's autofit does (`pivot/fit.ts`). A click in
// it selects the report and opens the PivotTable Fields pane; Row Labels' ⌄ sorts, a report
// filter's ⌄ chooses its values; the right-click menu sorts, shows the field list or deletes it.

import { type PivotTable, type Value, type Sheets } from '@usual-office/core/sheets';
import { type CSSProperties, type ReactNode, useMemo, useState, useEffect } from 'react';

import { selectedChart } from '../../chart/chartStore.ts';
import { rangesTouchedSince, useEditor, workbookEpoch } from '../../editor.tsx';
import type { GridAxis } from '../../gridGeometry.ts';
import { selectCell } from '../../gridSelection.ts';
import { Icon } from '../../../editor/ribbon/Icon.tsx';
import { RibbonField } from '../../../editor/ribbon/controls.tsx';
import { Select } from '../Select.tsx';
import {
  Dropdown,
  type MenuEntry,
  MenuEntries,
  useDropdown,
} from '../../../editor/ribbon/menu.tsx';
import { OBJECT_UI } from './DrawingFrame.tsx';
import { type Point } from './geometry.ts';
import { objects, selectPivot, useObjects } from './objectStore.ts';
import { Apart, ObjectMenu, useObjectMenu } from './ObjectMenu.tsx';
import { pivotStyle } from './pivot/styles.ts';
import { readPivotData } from './pivot/data.ts';
import { display } from '../../clipboard.ts';
import { pivotOps, reportLayout } from './pivot/fit.ts';
import { valueFilterEntries, withValueFilter } from './pivot/ValueFilters.tsx';
import { labelText, type ReportCell } from './pivot/layout.ts';
import {
  fieldText,
  fieldValues,
  measureName,
  pivotName,
  readKinds,
  sourceOf,
} from './pivot/model.ts';
import { labelFilterEntries, labelSelection } from './pivot/LabelFilters.tsx';
import { showDetails } from './pivot/ShowDetails.ts';
import { openPivotFields, PIVOT_PANE } from './pivot/pivotFields.ts';
import { closePane, openDialog, usePaneId } from '../hosts.tsx';
import { RibbonDialog } from '../RibbonDialog.tsx';
import { useSheetScope } from '../../scope.ts';

const sameValue = (a: Value, b: Value) => JSON.stringify(a) === JSON.stringify(b);

export function createPivotDataReader() {
  let prev:
    | {
        workbook: Sheets;
        sheet: string;
        id: string;
        pivotsVersion: number;
        tablesVersion: number;
        cellsVersion: number;
        formatsVersion: number;
        epoch: number;
        dataVersion: number;
        result: ReturnType<typeof readPivotData>;
      }
    | undefined;
  return (
    workbook: Sheets,
    sheet: string,
    id: string,
    pivotSource: ReturnType<typeof sourceOf>,
    pivotsVersion: number,
    tablesVersion: number,
    cellsVersion: number,
    formatsVersion: number,
  ) => {
    const epoch = workbookEpoch(workbook);
    if (
      prev &&
      prev.workbook === workbook &&
      prev.sheet === sheet &&
      prev.id === id &&
      prev.pivotsVersion === pivotsVersion &&
      prev.tablesVersion === tablesVersion
    ) {
      if (
        (prev.cellsVersion === cellsVersion && prev.formatsVersion === formatsVersion) ||
        (pivotSource !== undefined &&
          !rangesTouchedSince(workbook, sheet, prev.epoch, epoch, prev.cellsVersion, cellsVersion, [
            { sheet: pivotSource.sheet, range: pivotSource.range },
          ]))
      ) {
        prev.cellsVersion = cellsVersion;
        prev.formatsVersion = formatsVersion;
        prev.epoch = epoch;
        return { result: prev.result, dataVersion: prev.dataVersion };
      }
    }
    const nextVersion = (prev?.dataVersion ?? 0) + 1;
    const nextResult = readPivotData(workbook, sheet, id, nextVersion);
    prev = {
      workbook,
      sheet,
      id,
      pivotsVersion,
      tablesVersion,
      cellsVersion,
      formatsVersion,
      epoch,
      dataVersion: nextVersion,
      result: nextResult,
    };
    return { result: nextResult, dataVersion: nextVersion };
  };
}

export function PivotReport({
  pivot,
  rows,
  cols,
  origin,
}: {
  pivot: PivotTable;
  rows: GridAxis;
  cols: GridAxis;
  origin: Point;
}) {
  const editor = useEditor();
  const { workbook, sheet, parts } = editor;
  const pivotsVersion = parts.pivots;
  const cellsVersion = parts.cells;
  const formatsVersion = parts.formats;
  const tablesVersion = parts.tables;
  const reportSelected = useObjects().pivot === pivot.id;
  const paneOpen = usePaneId() === PIVOT_PANE;
  const menu = useObjectMenu();
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const pivotSource = sourceOf(editor, pivot);
  const [readPivot] = useState(createPivotDataReader);
  const { result, dataVersion } = useMemo(
    () =>
      readPivot(
        workbook,
        sheet,
        pivot.id,
        pivotSource,
        pivotsVersion,
        tablesVersion,
        cellsVersion,
        formatsVersion,
      ),
    [
      readPivot,
      workbook,
      sheet,
      pivot.id,
      pivotSource,
      pivotsVersion,
      tablesVersion,
      cellsVersion,
      formatsVersion,
    ],
  );
  const reportName = pivotName(workbook.pivotTables(sheet), pivot.id);
  const left = origin.x + cols.offset(pivot.anchor.col);
  const top = origin.y + rows.offset(pivot.anchor.row);

  function select(row: number, col: number, detail?: ReportCell['detail']) {
    selectPivot(editor, pivot.id, detail);
    const at = {
      row: Math.min(pivot.anchor.row + row, rows.count - 1),
      col: Math.min(pivot.anchor.col + col, cols.count - 1),
    };
    editor.setSelection(selectCell(editor.view.merges, at));
    if (!reportSelected || paneOpen) openPivotFields(editor, pivot.id);
  }

  const update = (next: PivotTable) => editor.apply(pivotOps(workbook, sheet, next));
  const remove = () => {
    selectPivot(editor, undefined);
    if (paneOpen) closePane(editor);
    editor.apply({ type: 'removePivotTable', sheet, id: pivot.id });
    editor.focusGrid();
  };
  const sortEntries = (name = 'Row Labels', fields: string[] = []): MenuEntry[] => {
    const sort = pivot.sort;
    const byLabel = sort === undefined || sort.measure === undefined;
    return [
      {
        label: 'Sort Ascending',
        icon: 'sort-ascending',
        checked: byLabel && sort?.descending !== true,
        run: () => update({ ...pivot, sort: { descending: false } }),
      },
      {
        label: 'Sort Descending',
        icon: 'sort-descending',
        checked: byLabel && sort?.descending === true,
        run: () => update({ ...pivot, sort: { descending: true } }),
      },
      {
        label: 'Sort By Value...',
        disabled: pivot.measures.length === 0 || fields.length === 0,
        run: () =>
          openDialog(editor, (close) => (
            <SortByValue name={name} fields={fields} pivot={pivot} close={close} update={update} />
          )),
      },
    ];
  };
  const contextEntries = (): MenuEntry[] => [
    {
      label: 'Sort',
      icon: 'sort-filter',
      disabled: pivot.rows.length === 0,
      submenu: () =>
        sortEntries(
          'error' in result ? 'Row Labels' : result.data.fields[pivot.rows[0] ?? -1],
          'error' in result ? [] : result.data.fields,
        ),
    },
    {
      label: 'Show Field List',
      icon: 'insert:pivot-table',
      run: () => openPivotFields(editor, pivot.id),
    },
    { type: 'divider' },
    { label: 'Delete PivotTable', icon: 'insert:delete', run: remove },
  ];

  const frame = (children: ReactNode, style: CSSProperties) => (
    <section
      className="insert-pivot"
      aria-label={reportName}
      data-selected={reportSelected || undefined}
      {...{ [OBJECT_UI]: '' }}
      style={{ left, top, ...style }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        selectPivot(editor, pivot.id);
        menu.open(e.clientX, e.clientY);
      }}
    >
      {children}
      <ObjectMenu menu={menu} label={`${reportName} menu`} entries={contextEntries} />
    </section>
  );

  if ('error' in result)
    return frame(
      <p className="insert-pivot-error" role="alert" onPointerDown={() => select(0, 0)}>
        {result.error}
      </p>,
      {},
    );
  const data = result.data;
  const kinds = readKinds(workbook, pivotSource, dataVersion);
  const rowEntries = (axis: 'rows' | 'columns'): MenuEntry[] => {
    const fields = pivot[axis];
    const [firstField] = fields;
    if (firstField === undefined) return [];
    const add = (field: number): MenuEntry[] => {
      const name = data.fields[field] ?? '';
      const date = kinds(field) === 'date';
      const values = fieldValues(editor, pivot, field);
      const filtered = [...(pivot.labelFilters ?? []), ...(pivot.valueFilters ?? [])].some(
        (filter) => filter.field === field,
      );
      return [
        {
          label: `Clear Filter From "${name}"`,
          icon: 'clear-filter',
          disabled: !filtered,
          run: () => update(labelSelection(withValueFilter(pivot, field, undefined), field)),
        },
        {
          label: date ? 'Date Filters' : 'Label Filters',
          icon: 'filter',
          submenu: () =>
            labelFilterEntries(
              editor,
              name,
              date,
              values,
              pivot.labelFilters?.some((filter) => filter.field === field) ?? false,
              (selected) => update(labelSelection(pivot, field, selected)),
            ),
        },
        {
          label: 'Value Filters',
          icon: 'filter',
          submenu: () => valueFilterEntries(editor, pivot, field, data.fields, update),
        },
      ];
    };
    return [
      ...(axis === 'rows' ? sortEntries(data.fields[firstField], data.fields) : []),
      ...(axis === 'rows' ? [{ type: 'divider' } as const] : []),
      ...(fields.length === 1
        ? add(firstField)
        : fields.map((field) => ({
            label: data.fields[field] ?? '',
            submenu: () => add(field),
          }))),
    ];
  };
  const isCollapsed = (path: Value[]) => collapsed.includes(JSON.stringify(path));
  const layout = reportLayout(
    pivot,
    data,
    (value, field) => fieldText(value, kinds(field) === 'date'),
    isCollapsed,
  );
  const toggle = (path: Value[]) => {
    const key = JSON.stringify(path);
    setCollapsed((current) =>
      current.includes(key) ? current.filter((item) => item !== key) : [...current, key],
    );
  };
  const chooser = (axis: 'rows' | 'columns') => {
    const [field] = pivot[axis];
    if (field === undefined) return;
    const label = data.fields[field] ?? '';
    const date = kinds(field) === 'date';
    const selected = pivot.labelFilters?.find((filter) => filter.field === field)?.selected ?? [];
    return {
      values: fieldValues(editor, pivot, field),
      selected,
      label,
      display: (value: Value) => fieldText(value, date),
      hasLabelFilter: pivot.labelFilters?.some((filter) => filter.field === field) === true,
      filtered:
        pivot.labelFilters?.some((filter) => filter.field === field) === true ||
        pivot.valueFilters?.some((filter) => filter.field === field) === true,
      apply: (items: Value[]) =>
        update(labelSelection(pivot, field, items.length ? items : undefined)),
    };
  };
  const rowHeight = (i: number) => Math.max(20, rows.size(pivot.anchor.row + i) || 20);

  if (layout.placeholder) {
    // Excel's empty report: a box three columns wide and eighteen rows tall, saying what to do.
    const width = [0, 1, 2].reduce((sum, i) => sum + (cols.size(pivot.anchor.col + i) || 64), 0);
    return frame(
      <>
        <ReportRows
          cells={layout.filters}
          widths={[width / 2, width / 2]}
          rowHeight={rowHeight}
          pivot={pivot}
          data={data.fields}
          update={update}
          select={select}
          entries={rowEntries}
        />
        <div
          className="insert-pivot-placeholder"
          style={{ width, height: 18 * 20 }}
          onPointerDown={(e) => {
            e.stopPropagation();
            select(0, 0);
          }}
        >
          <strong>{reportName}</strong>
          <span>To build a report, choose fields from the PivotTable Field List</span>
        </div>
      </>,
      {},
    );
  }

  // The sheet's columns, hidden ones and all: the report's cells sit in them.
  const widths = Array.from({ length: layout.columns }, (_, c) => cols.size(pivot.anchor.col + c));
  return frame(
    <ReportRows
      cells={layout.rows}
      widths={widths}
      rowHeight={rowHeight}
      pivot={pivot}
      data={data.fields}
      update={update}
      select={select}
      entries={rowEntries}
      chooser={chooser}
      collapsed={isCollapsed}
      toggle={toggle}
      detail={(place) => showDetails(editor, pivot, data, place)}
    />,
    { width: widths.reduce((a, b) => a + b, 0) },
  );
}

type HeaderChoices = {
  values: Value[];
  selected: Value[];
  label: string;
  display: (value: Value) => string;
  filtered: boolean;
  hasLabelFilter: boolean;
  apply: (values: Value[]) => void;
};

function ReportRows({
  cells,
  widths,
  rowHeight,
  pivot,
  data: fields,
  update,
  select,
  entries,
  chooser,
  collapsed,
  toggle,
  detail,
}: {
  cells: ReportCell[][];
  widths: number[];
  rowHeight: (i: number) => number;
  pivot: PivotTable;
  data: string[];
  update: (next: PivotTable) => boolean;
  select: (row: number, col: number, detail?: ReportCell['detail']) => void;
  entries: (axis: 'rows' | 'columns') => MenuEntry[];
  chooser?: (axis: 'rows' | 'columns') => HeaderChoices | undefined;
  collapsed?: (path: Value[]) => boolean;
  toggle?: (path: Value[]) => void;
  detail?: (place: NonNullable<ReportCell['detail']>) => void;
}) {
  const scope = useSheetScope();
  const { selection } = useEditor();
  const activeRow = selection.active.row - pivot.anchor.row;
  const activeCol = selection.active.col - pivot.anchor.col;
  const empty = pivot.rows.length + pivot.columns.length + pivot.measures.length === 0;
  const inside =
    activeRow >= 0 &&
    activeCol >= 0 &&
    activeRow < (empty ? cells.length + 18 : cells.length) &&
    activeCol < (empty ? 3 : widths.length);
  const activeCell = cells[activeRow]?.[activeCol];
  const selectedDetail = activeCell?.number ? activeCell.detail : undefined;
  // A keyboard move, a Name box jump and a click use the same report coordinates.
  // Store a stable detail for this cell even as filtering changes the rows under it.
  useEffect(() => {
    if (objects(scope).drawing || selectedChart(scope)) return;
    if (inside) {
      if (
        objects(scope).pivot !== pivot.id ||
        JSON.stringify(objects(scope).detail) !== JSON.stringify(selectedDetail)
      )
        selectPivot(scope, pivot.id, selectedDetail);
    } else if (objects(scope).pivot === pivot.id) selectPivot(scope, undefined);
  }, [pivot.id, inside, selectedDetail, scope]);
  return (
    <div
      className="insert-pivot-rows"
      data-row-headers={pivot.design?.rowHeaders !== false}
      data-column-headers={pivot.design?.columnHeaders !== false}
      data-banded-rows={pivot.design?.bandedRows || undefined}
      data-banded-columns={pivot.design?.bandedColumns || undefined}
      style={pivotStyle(pivot.design?.style)}
      role="table"
      aria-label="Report"
    >
      {cells.map((row, r) => (
        <div
          key={r}
          role="row"
          className="insert-pivot-row"
          data-kind={row[0]?.kind}
          style={{ height: rowHeight(r) }}
        >
          {widths.map((width, c) => {
            const cell = row[c];
            return (
              <div
                key={c}
                role={cell?.kind === 'header' ? 'columnheader' : 'cell'}
                aria-label={cell?.group ? cell.text : undefined}
                className="insert-pivot-cell"
                data-kind={cell?.kind}
                data-strong={cell?.strong || undefined}
                data-number={cell?.number || undefined}
                style={{
                  width,
                  paddingInlineStart: 4 + (cell?.depth ?? 0) * (pivot.design?.indent ?? 1) * 10,
                }}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.stopPropagation();
                  select(r, c, cell?.number ? cell.detail : undefined);
                }}
                onDoubleClick={() => {
                  if (cell?.detail && cell.number) detail?.(cell.detail);
                }}
              >
                {cell?.group && pivot.design?.expandButtons !== false ? (
                  <button
                    type="button"
                    className="pivot-expand-item"
                    aria-label={`${collapsed?.(cell.group) ? 'Expand' : 'Collapse'} ${cell.text}`}
                    aria-expanded={!collapsed?.(cell.group)}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={() => {
                      if (cell.group) toggle?.(cell.group);
                    }}
                  />
                ) : null}
                <span>{cell?.text ?? ''}</span>
                {cell?.menu?.type === 'rows' || cell?.menu?.type === 'columns' ? (
                  <ReportMenuButton
                    label={cell.menu.type === 'rows' ? 'Row Labels' : 'Column Labels'}
                    entries={() => entries(cell.menu?.type === 'columns' ? 'columns' : 'rows')}
                    choices={chooser?.(cell.menu.type)}
                    descending={cell.menu.type === 'rows' ? pivot.sort?.descending : undefined}
                  />
                ) : cell?.menu?.type === 'filter' ? (
                  <FilterButton
                    pivot={pivot}
                    index={cell.menu.index}
                    fields={fields}
                    update={update}
                  />
                ) : null}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function SortByValue({
  name,
  fields,
  pivot,
  close,
  update,
}: {
  name: string;
  fields: string[];
  pivot: PivotTable;
  close: () => void;
  update: (next: PivotTable) => boolean;
}) {
  const [measure, setMeasure] = useState(pivot.sort?.measure ?? 0);
  const [descending, setDescending] = useState(pivot.sort?.descending ?? false);
  return (
    <RibbonDialog
      title={`Sort By Value (${name})`}
      close={close}
      action="OK"
      className="pivot-value-filter"
      submit={() => {
        if (update({ ...pivot, sort: { measure, descending } })) close();
      }}
    >
      <RibbonField label="Select value">
        <Select value={measure} onChange={(event) => setMeasure(Number(event.target.value))}>
          {pivot.measures.map((item, i) => (
            <option key={i} value={i}>
              {measureName(item, fields)}
            </option>
          ))}
        </Select>
      </RibbonField>
      <div className="insert-radios">
        <label>
          <input
            type="radio"
            name="sort-direction"
            checked={!descending}
            onChange={() => setDescending(false)}
          />
          Smallest to Largest
        </label>
        <label>
          <input
            type="radio"
            name="sort-direction"
            checked={descending}
            onChange={() => setDescending(true)}
          />
          Largest to Smallest
        </label>
      </div>
    </RibbonDialog>
  );
}

function ReportMenuButton({
  label,
  entries,
  choices,
  descending,
}: {
  label: string;
  entries: () => MenuEntry[];
  choices: HeaderChoices | undefined;
  descending: boolean | undefined;
}) {
  const state = useDropdown();
  return (
    <>
      <button
        type="button"
        className="insert-pivot-menu"
        aria-label={`${label} filter and sort`}
        aria-haspopup="menu"
        aria-expanded={state.open}
        onPointerDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onClick={(e) => state.toggle(e.currentTarget)}
      >
        <Icon
          icon={
            choices?.filtered
              ? 'filter'
              : descending === undefined
                ? 'chevron-down'
                : descending
                  ? 'sort-descending'
                  : 'sort-ascending'
          }
          size={12}
        />
      </button>
      <Apart>
        <Dropdown state={state} label={label} className="pivot-header-menu">
          {() => (
            <>
              <MenuEntries entries={entries()} />
              {choices ? (
                <FilterChoices
                  values={choices.values}
                  selected={choices.selected}
                  displayValue={choices.display}
                  emptyMeansAll={!choices.hasLabelFilter || choices.selected.length > 0}
                  allLabel="Select All"
                  applyLabel="Apply"
                  onDone={(values) => {
                    state.close();
                    if (values !== undefined) choices.apply(values);
                  }}
                />
              ) : null}
            </>
          )}
        </Dropdown>
      </Apart>
    </>
  );
}

/** A report filter's ⌄: its field's values, each checked or not, and OK. */
function FilterButton({
  pivot,
  index,
  fields,
  update,
}: {
  pivot: PivotTable;
  index: number;
  fields: string[];
  update: (next: PivotTable) => boolean;
}) {
  const editor = useEditor();
  const state = useDropdown();
  const filter = pivot.filters[index];
  const label = fields[filter?.field ?? 0] ?? '';
  return (
    <>
      <button
        type="button"
        className="insert-pivot-menu"
        aria-label={`${label} filter`}
        aria-haspopup="dialog"
        aria-expanded={state.open}
        onPointerDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onClick={(e) => state.toggle(e.currentTarget)}
      >
        <Icon icon="filter" size={14} />
      </button>
      <Apart>
        <Dropdown
          state={state}
          label={`${label} filter`}
          role="dialog"
          className="insert-filter-menu"
        >
          {() =>
            filter === undefined ? null : (
              <FilterChoices
                values={fieldValues(editor, pivot, filter.field)}
                selected={filter.selected}
                onDone={(selected) => {
                  state.close();
                  if (selected !== undefined)
                    update({
                      ...pivot,
                      filters: pivot.filters.map((f, i) => (i === index ? { ...f, selected } : f)),
                    });
                }}
              />
            )
          }
        </Dropdown>
      </Apart>
    </>
  );
}

function FilterChoices({
  values,
  selected,
  onDone,
  displayValue = (value) => labelText(value, display),
  emptyMeansAll = true,
  allLabel = '(All)',
  applyLabel = 'OK',
}: {
  values: Value[];
  selected: Value[];
  displayValue?: (value: Value) => string;
  emptyMeansAll?: boolean;
  allLabel?: string;
  applyLabel?: string;
  onDone: (selected: Value[] | undefined) => void;
}) {
  const [chosen, setChosen] = useState<Value[]>(
    selected.length === 0 && emptyMeansAll ? values : selected,
  );
  const [query, setQuery] = useState('');
  const shown = values.filter((value) =>
    displayValue(value).toLowerCase().includes(query.toLowerCase()),
  );
  const all = chosen.length === values.length;
  const allShown =
    shown.length > 0 && shown.every((value) => chosen.some((item) => sameValue(item, value)));
  const has = (v: Value) => chosen.some((c) => sameValue(c, v));
  return (
    <div className="insert-filter-choices">
      {allLabel === 'Select All' ? (
        <input
          type="search"
          placeholder="Search"
          aria-label="Search filter items"
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
      ) : null}
      <label className="insert-check">
        <input
          type="checkbox"
          data-focusable=""
          checked={allShown}
          onChange={(event) =>
            setChosen(
              event.target.checked
                ? [
                    ...chosen.filter((item) => !shown.some((value) => sameValue(item, value))),
                    ...shown,
                  ]
                : chosen.filter((item) => !shown.some((value) => sameValue(item, value))),
            )
          }
        />
        {allLabel}
      </label>
      <div className="insert-filter-list">
        {shown.map((value, i) => (
          <label key={i} className="insert-check">
            <input
              type="checkbox"
              checked={has(value)}
              onChange={(e) =>
                setChosen((list) =>
                  e.target.checked ? [...list, value] : list.filter((c) => !sameValue(c, value)),
                )
              }
            />
            {displayValue(value)}
          </label>
        ))}
      </div>
      <div className="insert-filter-buttons">
        <button
          type="button"
          className="primary"
          disabled={chosen.length === 0}
          onClick={() => onDone(all ? [] : chosen)}
        >
          {applyLabel}
        </button>
        <button type="button" onClick={() => onDone(undefined)}>
          Cancel
        </button>
      </div>
    </div>
  );
}
