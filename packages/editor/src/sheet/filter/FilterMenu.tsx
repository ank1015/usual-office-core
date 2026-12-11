import { may, protectedSheet } from '../protection/policy.ts';
// A filter column's dropdown, as Excel for the web's: sort the filter by the column (by value
// or by colour), clear the column's filter, filter by colour, Number / Text / Date Filters by
// the column's kind (their "..." items open the Custom AutoFilter or Top 10 dialog), then a
// search and the column's values with checkboxes, applied on OK. A column has one kind of
// filter at a time, as in Excel: choosing one replaces the other.

import type { ColorFilter, FilterCriteria, Filter, Range, Op } from '@usual-office/core/sheets';
import { Fragment, type KeyboardEvent, useLayoutEffect, useRef, useState } from 'react';

import { sameRange } from '../gridSelection.ts';
import { useEditor } from '../editor.tsx';
import { openCustomSort } from '../ribbon/data/sort.tsx';
import { Icon } from '../../editor/ribbon/Icon.tsx';
import { type MenuEntry, MenuCloseContext, MenuEntries } from '../../editor/ribbon/menu.tsx';
import { type FilterTarget, openCustomFilter, openTopFilter } from './FilterDialogs.tsx';
import {
  averageCondition,
  chosenOf,
  type CustomRule,
  IN_PERIOD,
  kindOf,
  type Operator,
  PERIODS,
  periodCondition,
  placeOf,
} from './filterRules.ts';
import {
  columnColors,
  columnValues,
  dateTree,
  type ListedValue,
  type MonthNode,
} from './filterValues.ts';
import { closeFilterPopup, columnName, useSheetFilter } from './sheetFilter.ts';
import { showToast } from '../toast.tsx';
import { deepActiveElement, focusIsNowhere } from '../../shadow.ts';

/** Keeps a popup inside the window, from where it was asked to open. */
function place(el: HTMLElement, at: { x: number; y: number }) {
  const { width, height } = el.getBoundingClientRect();
  el.style.left = `${Math.max(4, Math.min(at.x, innerWidth - width - 4))}px`;
  el.style.top = `${Math.max(4, Math.min(at.y, innerHeight - height - 4))}px`;
}

const BLANKS = '(Blanks)';
const shownText = (text: string) => (text === '' ? BLANKS : text);

/** The colour swatches of a section of a colour submenu, each a radio item named by its colour. */
function Swatches({
  label,
  colors,
  checked,
  onPick,
}: {
  label: string;
  colors: string[];
  checked: string | undefined;
  onPick: (color: string) => void;
}) {
  return (
    <div className="filter-swatches" role="group" aria-label={label}>
      {colors.map((color) => (
        <button
          key={color}
          type="button"
          role="menuitemradio"
          tabIndex={-1}
          aria-label={color}
          aria-checked={checked === color}
          className="filter-swatch"
          style={{ background: color }}
          data-tip={color}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => onPick(color)}
        />
      ))}
    </div>
  );
}

/** A colour submenu's section: its heading, its swatches, and No Fill or Automatic. */
function colorSection(
  heading: string,
  on: 'fill' | 'text',
  { colors, none }: { colors: string[]; none: boolean },
  checkedColor: string | undefined,
  onPick: (color: string | null) => void,
): MenuEntry[] {
  if (colors.length === 0) return [];
  const noneName = on === 'fill' ? 'No Fill' : 'Automatic';
  return [
    { type: 'heading', label: heading },
    {
      type: 'custom',
      label: heading,
      render: (dismiss) => (
        <Swatches
          label={heading}
          colors={colors}
          checked={checkedColor}
          onPick={(color) => {
            dismiss();
            onPick(color);
          }}
        />
      ),
    },
    ...(none ? [{ label: noneName, run: () => onPick(null) }] : []),
  ];
}

export function FilterMenu({
  column,
  at,
  tableRange,
}: {
  tableRange?: Range | undefined;
  column: number;
  at: { x: number; y: number };
}) {
  const editor = useEditor();
  const { sheet, workbook } = editor;
  const { filter: active } = useSheetFilter();
  const needsRange = tableRange && (!active || !sameRange(active.range, tableRange));
  const filter: Filter | null = needsRange ? { range: tableRange, criteria: [] } : active;
  function applyFilter(op: Op) {
    if (needsRange && active?.criteria.length) {
      showToast(editor, 'Clear the sheet’s current filter before filtering another range.');
      return;
    }
    editor.apply(needsRange ? [{ type: 'setFilter', sheet, range: tableRange }, op] : op);
  }
  const menu = useRef<HTMLDivElement>(null);
  const saved = filter?.criteria.find((c) => c.column === column)?.criteria;
  // Read once, as the menu opens.
  const [values] = useState(() =>
    filter === null
      ? []
      : columnValues(workbook, sheet, filter, column, editor.view.cells, editor.view.formats),
  );
  const [initial] = useState(() => new Set(values.filter((v) => v.shown).map((v) => v.text)));
  const [checked, setChecked] = useState(initial);
  const [search, setSearch] = useState('');
  // While searching, the results are all checked at first, as in Excel.
  const [found, setFound] = useState<Set<string>>(new Set());

  useLayoutEffect(() => {
    const el = menu.current;
    if (el === null) return;
    el.showPopover();
    place(el, at);
    el.querySelector<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"])')?.focus();
  }, [at]);

  if (filter === null) return null;
  const header = editor.view.cells.find((c) => c.row === filter.range.startRow && c.col === column);
  const name = header?.display || `Column ${columnName(column)}`;
  const kind = kindOf(values.flatMap((v) => (v.kind === undefined ? [] : [v.kind])));
  const where = placeOf(column, filter.range.startRow, filter.range.endRow);
  const chosen = chosenOf(saved?.condition, where, kind);
  const target: FilterTarget = {
    applyFilter,
    sheet,
    column,
    name,
    kind,
    place: where,
    values: values.filter((v) => v.text !== '').map((v) => v.text),
  };

  function close() {
    if (menu.current?.matches(':popover-open')) menu.current.hidePopover();
    closeFilterPopup(editor);
    editor.focusGrid();
  }

  function setCriteria(criteria: FilterCriteria | null) {
    applyFilter({ type: 'setFilterCriteria', sheet, column, criteria });
  }

  const { range } = filter;
  function sortByColor(on: 'fill' | 'text', color: string | null) {
    editor.apply({
      type: 'sortData',
      sheet,
      range,
      options: {
        axis: 'rows',
        hasHeader: true,
        keys: [
          {
            index: column,
            order:
              on === 'fill'
                ? { type: 'cellColor', color: color ?? undefined, first: true }
                : { type: 'fontColor', color: color ?? undefined, first: true },
          },
        ],
      },
    });
  }

  const fills = columnColors(filter, column, editor.view.formats, 'fill');
  const fonts = columnColors(filter, column, editor.view.formats, 'text');
  const anyColor = fills.colors.length > 0 || fonts.colors.length > 0;

  const sortColorEntries = (): MenuEntry[] => [
    ...colorSection('Sort by Cell Color', 'fill', fills, undefined, (c) => sortByColor('fill', c)),
    ...colorSection('Sort by Font Color', 'text', fonts, undefined, (c) => sortByColor('text', c)),
  ];

  const byColor = (color: ColorFilter) => setCriteria({ color });
  const filterColorEntries = (): MenuEntry[] => [
    ...colorSection(
      'Filter by Cell Color',
      'fill',
      fills,
      saved?.color?.target === 'fill' ? saved.color.color : undefined,
      (c) => byColor({ target: 'fill', color: c ?? '#ffffff' }),
    ),
    ...colorSection(
      'Filter by Font Color',
      'text',
      fonts,
      saved?.color?.target === 'text' ? saved.color.color : undefined,
      (c) => byColor({ target: 'text', color: c ?? '#000000' }),
    ),
  ];

  // The submenu of the column's kind, and the operators its own items have.
  let ownOperators: Operator[];
  let conditionEntries: () => MenuEntry[];
  let conditionLabel: string;

  /** An item opening the Custom AutoFilter, set to this operator (and a second, for Between). */
  function customItem(label: string, first: Operator, second?: Operator): MenuEntry {
    const rule = chosen?.kind === 'custom' ? chosen.rule : undefined;
    const isThis =
      rule !== undefined &&
      rule.first.op === first &&
      (second === undefined ? rule.second === undefined : rule.second?.op === second && rule.and);
    const start: CustomRule = isThis
      ? rule
      : {
          first: { op: first, value: '' },
          and: true,
          ...(second === undefined ? {} : { second: { op: second, value: '' } }),
        };
    return {
      label,
      ...(isThis ? { checked: true } : {}),
      run: () => openCustomFilter(editor, target, start),
    };
  }

  function customFilterItem(): MenuEntry {
    const rule = chosen?.kind === 'custom' ? chosen.rule : undefined;
    // Custom Filter… is what none of the items above it is.
    const other =
      rule !== undefined &&
      (rule.second === undefined
        ? !ownOperators.includes(rule.first.op)
        : !(rule.and && rule.first.op === 'ge' && rule.second.op === 'le'));
    return {
      label: 'Custom Filter...',
      ...(other ? { checked: true } : {}),
      run: () =>
        openCustomFilter(editor, target, rule ?? { first: { op: 'eq', value: '' }, and: true }),
    };
  }

  const periodItem = (period: string, label: string): MenuEntry => {
    const condition = periodCondition(period, where);
    return {
      label,
      ...(chosen?.kind === 'period' && chosen.period === period ? { checked: true } : {}),
      run: () => {
        if (condition !== undefined) setCriteria({ condition });
      },
    };
  };

  if (kind === 'number') {
    conditionLabel = 'Number Filters';
    ownOperators = ['eq', 'ne', 'gt', 'ge', 'lt', 'le'];
    conditionEntries = () => [
      customItem('Equals...', 'eq'),
      customItem('Does Not Equal...', 'ne'),
      customItem('Greater Than...', 'gt'),
      customItem('Less Than...', 'lt'),
      customItem('Between...', 'ge', 'le'),
      {
        label: 'Top 10...',
        ...(chosen?.kind === 'top' ? { checked: true } : {}),
        run: () =>
          openTopFilter(
            editor,
            target,
            chosen?.kind === 'top' ? chosen.rule : { top: true, count: 10, percent: false },
          ),
      },
      {
        label: 'Above Average',
        ...(chosen?.kind === 'above' ? { checked: true } : {}),
        run: () => setCriteria({ condition: averageCondition(true, where) }),
      },
      {
        label: 'Below Average',
        ...(chosen?.kind === 'below' ? { checked: true } : {}),
        run: () => setCriteria({ condition: averageCondition(false, where) }),
      },
      customFilterItem(),
    ];
  } else if (kind === 'date') {
    conditionLabel = 'Date Filters';
    ownOperators = ['eq', 'lt', 'gt'];
    const periods = (from: number, to: number) =>
      PERIODS.slice(from, to).map(([period, label]) => periodItem(period, label));
    conditionEntries = () => [
      customItem('Equals...', 'eq'),
      customItem('Before...', 'lt'),
      customItem('After...', 'gt'),
      customItem('Between...', 'ge', 'le'),
      { type: 'divider' },
      ...periods(0, 3),
      { type: 'divider' },
      ...periods(3, 6),
      { type: 'divider' },
      ...periods(6, 9),
      { type: 'divider' },
      ...periods(9, 12),
      { type: 'divider' },
      ...periods(12, 15),
      { type: 'divider' },
      ...periods(15, 16),
      {
        label: 'All Dates in the Period',
        ...(chosen?.kind === 'period' && IN_PERIOD.some(([p]) => p === chosen.period)
          ? { checked: true }
          : {}),
        submenu: () => [
          ...IN_PERIOD.slice(0, 4).map(([period, label]) => periodItem(period, label)),
          { type: 'divider' as const },
          ...IN_PERIOD.slice(4).map(([period, label]) => periodItem(period, label)),
        ],
      },
      { type: 'divider' },
      customFilterItem(),
    ];
  } else {
    conditionLabel = 'Text Filters';
    ownOperators = ['eq', 'ne', 'begins', 'ends', 'contains', 'notContains'];
    conditionEntries = () => [
      customItem('Equals...', 'eq'),
      customItem('Does Not Equal...', 'ne'),
      { type: 'divider' },
      customItem('Begins With...', 'begins'),
      customItem('Ends With...', 'ends'),
      { type: 'divider' },
      customItem('Contains...', 'contains'),
      customItem('Does Not Contain...', 'notContains'),
      { type: 'divider' },
      customFilterItem(),
    ];
  }

  const [ascending, descending] =
    kind === 'number'
      ? ['Sort Smallest to Largest', 'Sort Largest to Smallest']
      : kind === 'date'
        ? ['Sort Oldest to Newest', 'Sort Newest to Oldest']
        : ['Sort A to Z', 'Sort Z to A'];

  const rows = { ...filter.range, startRow: filter.range.startRow + 1 };
  const canSort =
    may(editor, 'sort') &&
    (!protectedSheet(editor) || rows.startRow > rows.endRow || workbook.editableRange(sheet, rows));
  const entries: MenuEntry[] = [
    {
      label: ascending,
      disabled: !canSort,
      icon: 'sort-ascending',
      run: () => applyFilter({ type: 'sortFilter', sheet, column, ascending: true }),
    },
    {
      label: descending,
      disabled: !canSort,
      icon: 'sort-descending',
      run: () => applyFilter({ type: 'sortFilter', sheet, column, ascending: false }),
    },
    { label: 'Sort By Color', disabled: !canSort || !anyColor, submenu: sortColorEntries },
    {
      label: 'Custom Sort',
      disabled: !canSort,
      icon: 'custom-sort',
      run: () => openCustomSort(editor, range),
    },
    { type: 'divider' },
    { label: 'Sheet View', disabled: true, submenu: () => [] },
    {
      label: `Clear Filter from '${name}'`,
      icon: 'clear-filter',
      disabled: saved === undefined,
      run: () => setCriteria(null),
    },
    {
      label: 'Filter By Color',
      disabled: !anyColor,
      ...(saved?.color === undefined ? {} : { checked: true }),
      submenu: filterColorEntries,
    },
    {
      label: conditionLabel,
      ...(saved?.condition === undefined ? {} : { checked: true }),
      submenu: conditionEntries,
    },
  ];

  const query = search.trim().toLowerCase();
  const searching = query !== '';
  const listed = values.filter(
    (v) => !searching || shownText(v.text).toLowerCase().includes(query),
  );
  const marks = searching ? found : checked;
  const setMarks = searching ? setFound : setChecked;
  const all = listed.length > 0 && listed.every((v) => marks.has(v.text));
  const some = listed.some((v) => marks.has(v.text));
  const nothing = searching ? !listed.some((v) => found.has(v.text)) : checked.size === 0;
  const touched =
    searching || checked.size !== initial.size || [...checked].some((t) => !initial.has(t));

  function ok() {
    if (nothing) return;
    close();
    if (!touched) return;
    const keep = searching ? found : checked;
    const hiddenValues = values
      .filter((v) => !keep.has(v.text) || (searching && !listed.includes(v)))
      .map((v) => v.text);
    setCriteria(hiddenValues.length > 0 ? { hiddenValues } : null);
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const root = menu.current;
    if (root === null) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const items = [
      ...root.querySelectorAll<HTMLElement>(
        '.filter-menu-items [role^="menuitem"]:not([aria-disabled="true"])',
      ),
    ].filter((item) => item.closest('[popover]') === root);
    const i = items.indexOf(deepActiveElement() as HTMLElement);
    if (i === -1) return;
    e.preventDefault();
    const next =
      e.key === 'ArrowDown' ? (i + 1) % items.length : (i + items.length - 1) % items.length;
    items[next]?.focus();
  }

  return (
    <div
      ref={menu}
      className="x-menu filter-menu"
      role="dialog"
      aria-label={`Filter column ${columnName(column)}`}
      popover="auto"
      style={{ left: at.x, top: at.y }}
      onToggle={(e) => {
        // React passes a nested popover's toggle up to this one's handler.
        if (e.target !== e.currentTarget) return;
        if (e.newState === 'closed') {
          closeFilterPopup(editor);
          if (focusIsNowhere()) {
            editor.focusGrid();
          }
        }
      }}
      onKeyDown={onKeyDown}
    >
      <MenuCloseContext value={close}>
        <div className="filter-menu-items">
          <MenuEntries entries={entries} />
        </div>
      </MenuCloseContext>
      <div className="filter-search">
        <Icon icon="search" size={16} />
        <input
          type="search"
          aria-label="Search"
          placeholder="Search"
          value={search}
          onChange={(e) => {
            const text = e.currentTarget.value;
            setSearch(text);
            const q = text.trim().toLowerCase();
            setFound(
              new Set(
                values
                  .filter((v) => shownText(v.text).toLowerCase().includes(q))
                  .map((v) => v.text),
              ),
            );
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') ok();
          }}
        />
      </div>
      <div className="filter-values" role="group" aria-label="Values">
        {listed.length === 0 ? (
          <p className="filter-none">No matches</p>
        ) : (
          <label className="filter-all">
            <input
              type="checkbox"
              checked={all}
              ref={(el) => {
                if (el) el.indeterminate = some && !all;
              }}
              onChange={() => {
                const next = new Set(marks);
                for (const v of listed) {
                  if (all) next.delete(v.text);
                  else next.add(v.text);
                }
                setMarks(next);
              }}
            />
            {searching ? 'Select All Search Results' : 'Select All'}
          </label>
        )}
        {searching || kind !== 'date' ? (
          listed.map((v) => (
            <ValueBox
              key={v.text}
              label={shownText(v.text)}
              values={[v]}
              marks={marks}
              set={setMarks}
            />
          ))
        ) : (
          <DateValues values={listed} marks={marks} set={setMarks} />
        )}
      </div>
      <div className="filter-buttons">
        <button type="button" className="primary" disabled={nothing} onClick={ok}>
          Apply
        </button>
      </div>
    </div>
  );
}

/** A month's dates' values. */
const ofMonth = (m: MonthNode) => m.days.flatMap((d) => d.values);

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

type Marks = { marks: Set<string>; set: (next: Set<string>) => void };

/**
 * One checkbox of the list, for one value or a group of them (a year, a month, a day): checked
 * when all of them are, mixed when some are; it checks or clears them all.
 */
function ValueBox({
  label,
  values,
  marks,
  set,
  depth = 0,
  spacer = false,
  expanded,
  onExpand,
}: Marks & {
  label: string;
  values: ListedValue[];
  depth?: number;
  /** Room for a group's ▸, lining it up with groups beside it. */
  spacer?: boolean;
  /** For a group: whether it shows what is in it. */
  expanded?: boolean | undefined;
  onExpand?: (() => void) | undefined;
}) {
  const all = values.every((v) => marks.has(v.text));
  const some = values.some((v) => marks.has(v.text));
  return (
    <div className="filter-value" style={{ paddingInlineStart: 8 + depth * 16 }}>
      {onExpand === undefined ? (
        spacer || depth > 0 ? (
          <span className="filter-twisty" />
        ) : null
      ) : (
        <button
          type="button"
          className="filter-twisty"
          aria-label={label}
          aria-expanded={expanded}
          onClick={onExpand}
        >
          <Icon icon={expanded ? 'chevron-down' : 'chevron-right'} size={12} />
        </button>
      )}
      <label>
        <input
          type="checkbox"
          checked={all}
          ref={(el) => {
            if (el) el.indeterminate = some && !all;
          }}
          onChange={() => {
            const next = new Set(marks);
            for (const v of values) {
              if (all) next.delete(v.text);
              else next.add(v.text);
            }
            set(next);
          }}
        />
        <span className="filter-value-text">{label}</span>
      </label>
    </div>
  );
}

/**
 * A date column's values as Excel lists them: by year, then month, then day, each a tri-state
 * checkbox, the years and months folded until opened; then the column's other values.
 */
function DateValues({ values, ...marks }: Marks & { values: ListedValue[] }) {
  const { years, rest } = dateTree(values);
  const [open, setOpen] = useState(() => new Set(years.map((year) => String(year.year))));
  const toggle = (key: string) => {
    const next = new Set(open);
    if (!next.delete(key)) next.add(key);
    setOpen(next);
  };
  return (
    <>
      {years.map((y) => {
        const yearKey = String(y.year);
        return (
          <Fragment key={yearKey}>
            <ValueBox
              {...marks}
              label={yearKey}
              values={y.months.flatMap(ofMonth)}
              expanded={open.has(yearKey)}
              onExpand={() => toggle(yearKey)}
            />
            {open.has(yearKey)
              ? y.months.map((m) => {
                  const monthKey = `${y.year}-${m.month}`;
                  const name = MONTHS[m.month - 1] ?? String(m.month);
                  return (
                    <Fragment key={monthKey}>
                      <ValueBox
                        {...marks}
                        label={name}
                        values={ofMonth(m)}
                        depth={1}
                        expanded={open.has(monthKey)}
                        onExpand={() => toggle(monthKey)}
                      />
                      {open.has(monthKey)
                        ? m.days.map((d) => (
                            <ValueBox
                              key={d.day}
                              {...marks}
                              label={String(d.day).padStart(2, '0')}
                              values={d.values}
                              depth={2}
                            />
                          ))
                        : null}
                    </Fragment>
                  );
                })
              : null}
          </Fragment>
        );
      })}
      {rest.map((v) => (
        <ValueBox
          key={v.text}
          {...marks}
          label={shownText(v.text)}
          values={[v]}
          spacer={years.length > 0}
        />
      ))}
    </>
  );
}
