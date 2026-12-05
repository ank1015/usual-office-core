// A PivotTable's report over the cells at its anchor, drawn as Excel's are (compact form, the
// default style "Light 16": a blue header row, bold outer items and totals). Each report column
// is the sheet's column under it, as wide: a change to the report widens the sheet's columns to
// fit it, as Excel's autofit does (`pivot/fit.ts`). A click in
// it selects the report and opens the PivotTable Fields pane; Row Labels' ⌄ sorts, a report
// filter's ⌄ chooses its values; the right-click menu sorts, shows the field list or deletes it.

import { type PivotTable, type Value } from '@usual-office/core/sheets';
import { type CSSProperties, type ReactNode, useMemo, useState } from 'react';

import { useEditor } from '../../editor.tsx';
import type { GridAxis } from '../../gridGeometry.ts';
import { selectCell } from '../../gridSelection.ts';
import { closePane, usePaneId } from '../hosts.tsx';
import { Icon } from '../Icon.tsx';
import { Dropdown, type MenuEntry, MenuEntries, useDropdown } from '../menu.tsx';
import { OBJECT_UI } from './DrawingFrame.tsx';
import { type Point } from './geometry.ts';
import { selectPivot, useObjects } from './objectStore.ts';
import { Apart, ObjectMenu, useObjectMenu } from './ObjectMenu.tsx';
import { readPivotData } from './pivot/data.ts';
import { display } from '../../clipboard.ts';
import { pivotOps, reportLayout } from './pivot/fit.ts';
import { valueFilterEntries } from './pivot/ValueFilters.tsx';
import { labelText, type ReportCell } from './pivot/layout.ts';
import { pivotName, sourceOf } from './pivot/model.ts';
import { openPivotFields, PIVOT_PANE } from './pivot/PivotFieldsPane.tsx';

const sameValue = (a: Value, b: Value) => JSON.stringify(a) === JSON.stringify(b);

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
  const { workbook, sheet, version } = editor;
  const selected = useObjects().pivot === pivot.id;
  const paneOpen = usePaneId() === PIVOT_PANE;
  const menu = useObjectMenu();
  const result = useMemo(
    () => readPivotData(workbook, sheet, pivot.id, version),
    [workbook, sheet, pivot.id, version],
  );
  const name = pivotName(workbook.pivotTables(sheet), pivot.id);
  const left = origin.x + cols.offset(pivot.anchor.col);
  const top = origin.y + rows.offset(pivot.anchor.row);

  function select(row: number, col: number) {
    selectPivot(pivot.id);
    const at = {
      row: Math.min(pivot.anchor.row + row, rows.count - 1),
      col: Math.min(pivot.anchor.col + col, cols.count - 1),
    };
    editor.setSelection(selectCell(editor.view.merges, at));
    openPivotFields(pivot.id);
  }

  const update = (next: PivotTable) => editor.apply(pivotOps(workbook, sheet, next));
  const remove = () => {
    selectPivot(undefined);
    if (paneOpen) closePane();
    editor.apply({ type: 'removePivotTable', sheet, id: pivot.id });
    editor.focusGrid();
  };
  const sortEntries = (): MenuEntry[] => {
    const sort = pivot.sort;
    const byLabel = sort === undefined || sort.measure === undefined;
    return [
      {
        label: 'Sort A to Z',
        icon: 'sort-ascending',
        checked: byLabel && sort?.descending !== true,
        run: () => update({ ...pivot, sort: { descending: false } }),
      },
      {
        label: 'Sort Z to A',
        icon: 'sort-descending',
        checked: byLabel && sort?.descending === true,
        run: () => update({ ...pivot, sort: { descending: true } }),
      },
      {
        label: 'Sort Smallest to Largest',
        disabled: pivot.measures.length === 0,
        checked: !byLabel && sort?.descending === false,
        run: () => update({ ...pivot, sort: { measure: 0, descending: false } }),
      },
      {
        label: 'Sort Largest to Smallest',
        disabled: pivot.measures.length === 0,
        checked: !byLabel && sort?.descending === true,
        run: () => update({ ...pivot, sort: { measure: 0, descending: true } }),
      },
    ];
  };
  const contextEntries = (): MenuEntry[] => [
    {
      label: 'Sort',
      icon: 'sort-filter',
      disabled: pivot.rows.length === 0,
      submenu: sortEntries,
    },
    { label: 'Show Field List', icon: 'insert:pivot-table', run: () => openPivotFields(pivot.id) },
    { type: 'divider' },
    { label: 'Delete PivotTable', icon: 'insert:delete', run: remove },
  ];

  const frame = (children: ReactNode, style: CSSProperties) => (
    <section
      className="insert-pivot"
      aria-label={name}
      data-selected={selected || undefined}
      {...{ [OBJECT_UI]: '' }}
      style={{ left, top, ...style }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        selectPivot(pivot.id);
        menu.open(e.clientX, e.clientY);
      }}
    >
      {children}
      <ObjectMenu menu={menu} label={`${name} menu`} entries={contextEntries} />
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
  // Row Labels' ⌄: the sorts, then each row field's Value Filters.
  const rowEntries = (): MenuEntry[] => {
    const filtersOf = (field: number) => () =>
      valueFilterEntries(pivot, field, data.fields, update);
    const [only] = pivot.rows;
    return [
      ...sortEntries(),
      { type: 'divider' },
      ...(pivot.rows.length === 1 && only !== undefined
        ? [{ label: 'Value Filters', icon: 'filter', submenu: filtersOf(only) }]
        : [
            { type: 'heading', label: 'Value Filters' } as const,
            ...pivot.rows.map((field) => ({
              label: data.fields[field] ?? '',
              submenuLabel: `Value Filters (${data.fields[field] ?? ''})`,
              submenu: filtersOf(field),
            })),
          ]),
    ];
  };
  const layout = reportLayout(pivot, data);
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
          sortEntries={sortEntries}
        />
        <div
          className="insert-pivot-placeholder"
          style={{ width, height: 18 * 20 }}
          onPointerDown={(e) => {
            e.stopPropagation();
            select(0, 0);
          }}
        >
          <strong>{name}</strong>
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
      sortEntries={rowEntries}
    />,
    { width: widths.reduce((a, b) => a + b, 0) },
  );
}

function ReportRows({
  cells,
  widths,
  rowHeight,
  pivot,
  data: fields,
  update,
  select,
  sortEntries,
}: {
  cells: ReportCell[][];
  widths: number[];
  rowHeight: (i: number) => number;
  pivot: PivotTable;
  data: string[];
  update: (next: PivotTable) => boolean;
  select: (row: number, col: number) => void;
  sortEntries: () => MenuEntry[];
}) {
  return (
    <div className="insert-pivot-rows" role="table" aria-label="Report">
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
                className="insert-pivot-cell"
                data-kind={cell?.kind}
                data-strong={cell?.strong || undefined}
                data-number={cell?.number || undefined}
                style={{ width, paddingInlineStart: 4 + (cell?.depth ?? 0) * 10 }}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.stopPropagation();
                  select(r, c);
                }}
              >
                <span>{cell?.text ?? ''}</span>
                {cell?.menu?.type === 'rows' ? (
                  <ReportMenuButton label="Row Labels" entries={sortEntries} />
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

function ReportMenuButton({ label, entries }: { label: string; entries: () => MenuEntry[] }) {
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
        <Icon icon="chevron-down" size={12} />
      </button>
      <Apart>
        <Dropdown state={state} label={label}>
          {() => <MenuEntries entries={entries()} />}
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

/** The distinct values of a source field, (blank) last, as Excel lists a filter's items. */
function fieldValues(
  editor: ReturnType<typeof useEditor>,
  pivot: PivotTable,
  field: number,
): Value[] {
  const source = sourceOf(editor, pivot);
  if (source === undefined) return [];
  const { range } = source;
  const col = range.startCol + field;
  const found = new Map<string, Value>();
  let blank = false;
  const filled = new Set<number>();
  for (const cell of editor.workbook.cells(source.sheet)) {
    if (cell.col !== col || cell.row <= range.startRow || cell.row > range.endRow) continue;
    filled.add(cell.row);
    if (cell.value.type === 'empty') blank = true;
    else found.set(JSON.stringify(cell.value), cell.value);
  }
  if (filled.size < range.endRow - range.startRow) blank = true;
  const values = [...found.values()].toSorted((a, b) =>
    a.type === 'number' && b.type === 'number'
      ? a.value - b.value
      : display(a).localeCompare(display(b)),
  );
  return blank ? [...values, { type: 'empty' }] : values;
}

function FilterChoices({
  values,
  selected,
  onDone,
}: {
  values: Value[];
  selected: Value[];
  onDone: (selected: Value[] | undefined) => void;
}) {
  const [chosen, setChosen] = useState<Value[]>(selected.length === 0 ? values : selected);
  const all = chosen.length === values.length;
  const has = (v: Value) => chosen.some((c) => sameValue(c, v));
  return (
    <div className="insert-filter-choices">
      <label className="insert-check">
        <input
          type="checkbox"
          data-focusable=""
          checked={all}
          onChange={(e) => setChosen(e.target.checked ? values : [])}
        />
        (All)
      </label>
      <div className="insert-filter-list">
        {values.map((value, i) => (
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
            {labelText(value, display)}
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
          OK
        </button>
        <button type="button" onClick={() => onDone(undefined)}>
          Cancel
        </button>
      </div>
    </div>
  );
}
