// Sorting, as Excel's Data tab does it (spec/reference/excel, 15, 53): Sort Ascending and Sort
// Descending sort the current region by the active cell's column (a filter's rows by its
// column, when the cell is in one), guessing a header row; Custom Sort is Excel's dialog of
// levels — Sort by, Then by — each a column, what to sort on (values, cell colour, font colour,
// a conditional formatting icon) and an order, with Options (case, orientation) and Custom
// Lists.

import {
  type DataAxis,
  type DataSortKey,
  type DataSortOrder,
  type Range,
  type RuleIcon,
} from '@usual-office/core/sheets';
import { useRef, useState } from 'react';

import { cellKey, type Editor, useEditor } from '../../editor.tsx';
import { sheetFilter } from '../../filter/sheetFilter.ts';
import { effectiveCellFormat } from '../CellDecorations.tsx';
import { Icon } from '../../../editor/ribbon/controls.tsx';
import { currentRegion, guessHeaders, lineName, usedPart } from './region.ts';
import { Select } from '../Select.tsx';
import { openDialog } from '../hosts.tsx';
import { RibbonDialog } from '../RibbonDialog.tsx';
import { deepActiveElement } from '../../../shadow.ts';

/** Sort Ascending / Sort Descending: by the active cell's column, as Excel's. */
export function quickSort(editor: Editor, ascending: boolean) {
  const { sheet, selection } = editor;
  const { active } = selection;
  const { filter } = sheetFilter(editor);
  const single =
    selection.last.startRow === selection.last.endRow &&
    selection.last.startCol === selection.last.endCol;
  if (
    filter !== null &&
    single &&
    active.row >= filter.range.startRow &&
    active.row <= filter.range.endRow &&
    active.col >= filter.range.startCol &&
    active.col <= filter.range.endCol
  ) {
    editor.apply({ type: 'sortFilter', sheet, column: active.col, ascending });
    editor.focusGrid();
    return;
  }
  const range = currentRegion(editor);
  if (range.endRow <= range.startRow) {
    editor.focusGrid();
    return;
  }
  editor.apply({
    type: 'sortData',
    sheet,
    range,
    options: {
      axis: 'rows',
      hasHeader: guessHeaders(editor, range),
      keys: [{ index: active.col, order: { type: 'values', ascending } }],
    },
  });
  editor.focusGrid();
}

/** Excel's built-in custom lists, then those made in the Custom Lists dialog this session. */
const BUILT_IN: string[][] = [
  ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  [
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
  ],
];
// Excel keeps custom lists for the person, not in the workbook; here they last the session.
const madeLists: string[][] = [];

export function customLists(): string[][] {
  return [...BUILT_IN, ...madeLists];
}

type SortOn = 'values' | 'cellColor' | 'fontColor' | 'icon';

type Level = {
  key: number;
  /** The column (row, sorting left to right) it sorts by. */
  index: number | undefined;
  on: SortOn;
  /** For values: A to Z, Z to A, or a custom list (in its order, or reversed). */
  order: 'ascending' | 'descending' | 'list';
  list: string[];
  listAscending: boolean;
  color: string | undefined;
  icon: RuleIcon | undefined;
  top: boolean;
};

// Shared by every editor on the page: it only makes each level's key unique.
let levelKeys = 0;
function newLevel(index?: number): Level {
  levelKeys += 1;
  return {
    key: levelKeys,
    index,
    on: 'values',
    order: 'ascending',
    list: [],
    listAscending: true,
    color: undefined,
    icon: undefined,
    top: true,
  };
}

function orderOf(level: Level): DataSortOrder {
  switch (level.on) {
    case 'values':
      return level.order === 'list'
        ? { type: 'customList', list: level.list, ascending: level.listAscending }
        : { type: 'values', ascending: level.order === 'ascending' };
    case 'cellColor':
      return { type: 'cellColor', color: level.color, first: level.top };
    case 'fontColor':
      return { type: 'fontColor', color: level.color, first: level.top };
    case 'icon':
      return { type: 'icon', icon: level.icon, first: level.top };
  }
}

/** The colours (or icons) a line of the range has, for a level's Order. */
function appearances(editor: Editor, range: Range, axis: DataAxis, index: number, on: SortOn) {
  const strip: Range =
    axis === 'rows'
      ? { ...range, startCol: index, endCol: index }
      : { ...range, startRow: index, endRow: index };
  const colors = new Set<string | undefined>();
  const icons = new Map<string, RuleIcon>();
  const conditions = on === 'values' ? [] : editor.workbook.conditionalFormats(editor.sheet, strip);
  const conditional = new Map(conditions.map((c) => [cellKey(c.row, c.col), c]));
  for (let row = strip.startRow; row <= strip.endRow; row++) {
    for (let col = strip.startCol; col <= strip.endCol; col++) {
      const condition = conditional.get(cellKey(row, col));
      const format = effectiveCellFormat(editor.view.formats.at(row, col), condition);
      if (on === 'cellColor') colors.add(format?.fillColor ?? undefined);
      if (on === 'fontColor') colors.add(format?.textColor ?? undefined);
      if (on === 'icon' && condition?.icon)
        icons.set(`${condition.icon.set}:${condition.icon.index}`, condition.icon);
    }
  }
  return { colors: [...colors], icons: [...icons.values()] };
}

const ICON_NAMES = ['first', 'second', 'third', 'fourth', 'fifth'];

export function openCustomSort(editor: Editor, range = currentRegion(editor)) {
  // A filter's range may be whole columns: the dialog lists the lines of their used part.
  const used = usedPart(editor, range);
  editor.setSelection({ active: editor.selection.active, prior: [], last: used });
  openDialog(editor, (close) => <CustomSortDialog range={used} close={close} />);
}

export function CustomSortDialog({ range, close }: { range: Range; close: () => void }) {
  const editor = useEditor();
  const [axis, setAxis] = useState<DataAxis>('rows');
  const [headers, setHeaders] = useState(() => guessHeaders(editor, range));
  const [caseSensitive, setCase] = useState(false);
  const first = (on: DataAxis) => (on === 'rows' ? range.startCol : range.startRow);
  const [levels, setLevels] = useState<Level[]>(() => [
    newLevel(
      editor.selection.active.col >= range.startCol && editor.selection.active.col <= range.endCol
        ? editor.selection.active.col
        : range.startCol,
    ),
  ]);
  const [selected, setSelected] = useState(0);
  // Custom Lists… replaces the dialog's content until it is closed, for the level that asked.
  const [listsFor, setListsFor] = useState<number>();
  const options = useRef<HTMLDivElement>(null);
  const lines =
    axis === 'rows'
      ? Array.from({ length: range.endCol - range.startCol + 1 }, (_, i) => range.startCol + i)
      : Array.from({ length: range.endRow - range.startRow + 1 }, (_, i) => range.startRow + i);
  const hasHeaders = axis === 'rows' && headers;

  const update = (at: number, change: Partial<Level>) =>
    setLevels(levels.map((level, i) => (i === at ? { ...level, ...change } : level)));

  const ready = levels.length > 0 && levels.every((level) => level.index !== undefined);
  function sort() {
    if (!ready) return;
    const keys: DataSortKey[] = levels.flatMap((level) =>
      level.index === undefined ? [] : [{ index: level.index, order: orderOf(level) }],
    );
    const applied = editor.apply({
      type: 'sortData',
      sheet: editor.sheet,
      range,
      options: { axis, hasHeader: hasHeaders, caseSensitive, keys },
    });
    if (applied) {
      close();
      editor.focusGrid();
    }
  }

  if (listsFor !== undefined) {
    const level = levels[listsFor];
    return (
      <CustomListsDialog
        start={level?.order === 'list' ? level.list : undefined}
        close={() => setListsFor(undefined)}
        pick={(list) => {
          update(listsFor, { order: 'list', list, listAscending: true });
          setListsFor(undefined);
        }}
      />
    );
  }

  const move = (by: number) => {
    const to = selected + by;
    if (to < 0 || to >= levels.length) return;
    const next = [...levels];
    const [taken] = next.splice(selected, 1);
    if (taken === undefined) return;
    next.splice(to, 0, taken);
    setLevels(next);
    setSelected(to);
  };

  return (
    <RibbonDialog
      title="Custom Sort"
      close={close}
      action="OK"
      submit={sort}
      disabled={!ready}
      className="x-sort-dialog"
    >
      <div className="x-sort-tools" role="toolbar" aria-label="Sort levels">
        <button
          type="button"
          className="x-tool"
          disabled={levels.length >= 64}
          onClick={() => {
            setLevels([...levels, newLevel()]);
            setSelected(levels.length);
          }}
        >
          <Icon icon="data:add" size={16} />
          Add
        </button>
        <button
          type="button"
          className="x-tool"
          disabled={levels.length === 0}
          onClick={() => {
            const next = levels.filter((_, i) => i !== selected);
            setLevels(next);
            setSelected(Math.max(0, Math.min(selected, next.length - 1)));
          }}
        >
          <Icon icon="data:delete" size={16} />
          Delete
        </button>
        <button
          type="button"
          className="x-tool"
          disabled={levels[selected] === undefined || levels.length >= 64}
          onClick={() => {
            const level = levels[selected];
            if (level === undefined) return;
            levelKeys += 1;
            const next = [...levels];
            next.splice(selected + 1, 0, { ...level, key: levelKeys });
            setLevels(next);
            setSelected(selected + 1);
          }}
        >
          <Icon icon="data:copy" size={16} />
          Copy
        </button>
        <button
          type="button"
          className="x-tool"
          aria-label="Move Up"
          data-tip="Move Up"
          disabled={selected === 0}
          onClick={() => move(-1)}
        >
          <Icon icon="data:arrow-up" size={16} />
        </button>
        <button
          type="button"
          className="x-tool"
          aria-label="Move Down"
          data-tip="Move Down"
          disabled={selected >= levels.length - 1}
          onClick={() => move(1)}
        >
          <Icon icon="data:arrow-down" size={16} />
        </button>
        <button
          type="button"
          className="x-tool"
          aria-haspopup="dialog"
          onClick={() => {
            const el = options.current;
            if (el === null) return;
            if (el.matches(':popover-open')) el.hidePopover();
            else {
              el.showPopover();
              const button = deepActiveElement()?.getBoundingClientRect();
              if (button) {
                el.style.left = `${button.left}px`;
                el.style.top = `${button.bottom + 2}px`;
              }
            }
          }}
        >
          Options
          <Icon icon="chevron-down" size={12} />
        </button>
        <div
          ref={options}
          className="x-menu x-sort-options"
          popover="auto"
          role="dialog"
          aria-label="Sort Options"
        >
          <label className="x-check">
            <input
              type="checkbox"
              checked={caseSensitive}
              onChange={(e) => setCase(e.currentTarget.checked)}
            />
            Case sensitive
          </label>
          <div className="x-menu-heading" role="presentation">
            Orientation
          </div>
          {(
            [
              ['rows', 'Sort top to bottom'],
              ['columns', 'Sort left to right'],
            ] as const
          ).map(([value, label]) => (
            <label key={value} className="x-check">
              <input
                type="radio"
                name="sort-orientation"
                checked={axis === value}
                onChange={() => {
                  setAxis(value);
                  setLevels([newLevel(first(value))]);
                  setSelected(0);
                }}
              />
              {label}
            </label>
          ))}
        </div>
        <label className="x-check x-sort-headers">
          <input
            type="checkbox"
            checked={hasHeaders}
            disabled={axis !== 'rows'}
            onChange={(e) => setHeaders(e.currentTarget.checked)}
          />
          My data has headers
        </label>
      </div>
      <div className="x-sort-levels" role="list" aria-label="Sort levels list">
        <div className="x-sort-head" aria-hidden="true">
          <span />
          <span>{axis === 'rows' ? 'Column' : 'Row'}</span>
          <span>Sort On</span>
          <span>Order</span>
        </div>
        {levels.map((level, at) => {
          const found =
            level.on === 'values' || level.index === undefined
              ? { colors: [], icons: [] }
              : appearances(editor, range, axis, level.index, level.on);
          const name = at === 0 ? 'Sort by' : 'Then by';
          return (
            <div
              key={level.key}
              role="listitem"
              aria-label={name}
              className="x-sort-level"
              data-selected={at === selected || undefined}
              onFocusCapture={() => setSelected(at)}
              onPointerDown={() => setSelected(at)}
            >
              <span className="x-sort-name">{name}</span>
              <Select
                aria-label={axis === 'rows' ? 'Column' : 'Row'}
                value={level.index ?? ''}
                onChange={(e) =>
                  update(at, {
                    index: e.currentTarget.value === '' ? undefined : Number(e.currentTarget.value),
                  })
                }
              >
                <option value="" disabled hidden />
                {lines.map((line) => (
                  <option key={line} value={line}>
                    {lineName(editor, range, axis, line, hasHeaders)}
                  </option>
                ))}
              </Select>
              <Select
                aria-label="Sort On"
                value={level.on}
                onChange={(e) => {
                  const on = e.currentTarget.value as SortOn;
                  const shown =
                    on === 'values' || level.index === undefined
                      ? undefined
                      : appearances(editor, range, axis, level.index, on);
                  update(at, {
                    on,
                    color: shown?.colors[0],
                    icon: shown?.icons[0],
                    top: true,
                  });
                }}
              >
                <option value="values">Cell Values</option>
                <option value="cellColor">Cell Color</option>
                <option value="fontColor">Font Color</option>
                <option value="icon">Conditional Formatting Icon</option>
              </Select>
              {level.on === 'values' ? (
                <Select
                  aria-label="Order"
                  value={
                    level.order === 'list' ? (level.listAscending ? 'list' : 'list-z') : level.order
                  }
                  onChange={(e) => {
                    const value = e.currentTarget.value;
                    if (value === 'custom') setListsFor(at);
                    else if (value === 'list' || value === 'list-z')
                      update(at, { order: 'list', listAscending: value === 'list' });
                    else update(at, { order: value as 'ascending' | 'descending' });
                  }}
                >
                  <option value="ascending">Sort Ascending</option>
                  <option value="descending">Sort Descending</option>
                  {level.order === 'list' ? (
                    <>
                      <option value="list">{level.list.join(', ')}</option>
                      <option value="list-z">{level.list.toReversed().join(', ')}</option>
                    </>
                  ) : null}
                  <option value="custom">Custom List...</option>
                </Select>
              ) : (
                <span className="x-sort-appearance">
                  {level.on === 'icon' ? (
                    <Select
                      aria-label="Icon"
                      value={level.icon ? `${level.icon.set}:${level.icon.index}` : ''}
                      onChange={(e) => {
                        const [set, index] = e.currentTarget.value.split(':');
                        const icon = found.icons.find(
                          (i) => i.set === set && i.index === Number(index),
                        );
                        update(at, { icon });
                      }}
                    >
                      {found.icons.length === 0 ? <option value="">No Cell Icon</option> : null}
                      {found.icons.map((icon) => (
                        <option
                          key={`${icon.set}:${icon.index}`}
                          value={`${icon.set}:${icon.index}`}
                        >
                          {`${icon.set} ${ICON_NAMES[icon.index] ?? icon.index + 1} icon`}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <>
                      <span
                        className="x-sort-swatch"
                        aria-hidden="true"
                        style={{
                          background:
                            level.color ?? (level.on === 'cellColor' ? '#ffffff' : '#000000'),
                        }}
                      />
                      <Select
                        aria-label="Color"
                        value={level.color ?? ''}
                        onChange={(e) => update(at, { color: e.currentTarget.value || undefined })}
                      >
                        {found.colors.map((color) => (
                          <option key={color ?? ''} value={color ?? ''}>
                            {color ?? (level.on === 'cellColor' ? 'No Cell Color' : 'Automatic')}
                          </option>
                        ))}
                      </Select>
                    </>
                  )}
                  <Select
                    aria-label="Position"
                    value={level.top ? 'top' : 'bottom'}
                    onChange={(e) => update(at, { top: e.currentTarget.value === 'top' })}
                  >
                    <option value="top">On Top</option>
                    <option value="bottom">On Bottom</option>
                  </Select>
                </span>
              )}
            </div>
          );
        })}
      </div>
    </RibbonDialog>
  );
}

/** A list's entries as typed: one a line, or split by commas. */
function entries(text: string) {
  return text
    .split(/[\n,]/)
    .map((t) => t.trim())
    .filter((t) => t !== '');
}

/** Excel's Custom Lists: the lists, then the chosen one's entries; a new list is typed in. */
function CustomListsDialog({
  start,
  close,
  pick,
}: {
  start: string[] | undefined;
  close: () => void;
  pick: (list: string[]) => void;
}) {
  const [lists, setLists] = useState(customLists);
  const startAt = start === undefined ? -1 : lists.findIndex((l) => l.join() === start.join());
  const [chosen, setChosen] = useState(startAt);
  const [draft, setDraft] = useState(() => (startAt >= 0 ? (lists[startAt] ?? []).join('\n') : ''));
  const builtIn = chosen >= 0 && chosen < BUILT_IN.length;

  function add() {
    const list = entries(draft);
    if (list.length === 0) return;
    madeLists.push(list);
    const next = customLists();
    setLists(next);
    setChosen(next.length - 1);
  }

  return (
    <RibbonDialog
      title="Custom Lists"
      close={close}
      action="OK"
      className="x-lists-dialog"
      disabled={chosen < 0 && entries(draft).length === 0}
      submit={() => {
        const list = chosen >= 0 ? lists[chosen] : entries(draft);
        if (list === undefined || list.length === 0) return;
        if (chosen < 0) madeLists.push(list);
        pick(list);
      }}
    >
      <div className="x-lists">
        <div className="x-lists-column">
          <span id="custom-lists-label">Custom lists:</span>
          <div className="x-lists-box" role="listbox" aria-labelledby="custom-lists-label">
            {[
              { label: 'NEW LIST', at: -1 },
              ...lists.map((l, at) => ({ label: l.join(', '), at })),
            ].map(({ label, at }) => (
              <div
                key={at}
                role="option"
                tabIndex={-1}
                aria-selected={chosen === at}
                onClick={() => {
                  setChosen(at);
                  setDraft(at >= 0 ? (lists[at] ?? []).join('\n') : '');
                }}
              >
                {label}
              </div>
            ))}
          </div>
        </div>
        <label className="x-lists-column">
          <span>List entries:</span>
          <textarea
            value={draft}
            readOnly={chosen >= 0}
            onChange={(e) => setDraft(e.currentTarget.value)}
          />
        </label>
        <div className="x-lists-buttons">
          <button type="button" disabled={chosen >= 0} onClick={add}>
            Add
          </button>
          <button
            type="button"
            disabled={chosen < 0 || builtIn}
            onClick={() => {
              madeLists.splice(chosen - BUILT_IN.length, 1);
              setLists(customLists());
              setChosen(-1);
              setDraft('');
            }}
          >
            Delete
          </button>
        </div>
      </div>
      <p className="x-hint">Press Enter to separate list entries.</p>
    </RibbonDialog>
  );
}
