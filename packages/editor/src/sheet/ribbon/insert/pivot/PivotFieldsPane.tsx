// The PivotTable Fields pane, as Excel's: "Choose fields to add to report" (a search box and
// a checkbox for each field of the source), then the four areas a field is dragged between
// (Filters, Columns, Rows, Values). Checking a field puts it in Rows, or in Values when it is
// numbers; each field in an area has a ⌄ menu to move it, remove it, or (a value field) open
// Value Field Settings. Every change applies to the report at once, as one undoable step.

import type { PivotTable } from '@usual-office/core/sheets';
import { type DragEvent, useEffect, useMemo, useRef, useState } from 'react';

import { useEditor } from '../../../editor.tsx';
import { Icon } from '../../../../editor/ribbon/Icon.tsx';
import {
  Dropdown,
  type MenuEntry,
  MenuEntries,
  useDropdown,
} from '../../../../editor/ribbon/menu.tsx';
import {
  type Area,
  AREAS,
  areaItems,
  fieldUsed,
  type FieldKinds,
  measureName,
  placeField,
  readKinds,
  removeEverywhere,
  removeField,
  sourceOf,
} from './model.ts';
import { openValueFieldSettings } from './ValueFieldSettings.tsx';
import { readPivot, readPivotData } from './data.ts';
import { pivotOps } from './fit.ts';
import { valueFilterEntries } from './ValueFilters.tsx';
import { closePane, openPane } from '../../hosts.tsx';
import type { InScope } from '../../../scope.ts';

export const PIVOT_PANE = 'pivot-fields';

export function openPivotFields(scope: InScope, id: string) {
  openPane(scope, {
    id: PIVOT_PANE,
    title: 'PivotTable Fields',
    render: () => <PivotFields id={id} />,
  });
}

/** What is being dragged: a field from the list, or from an area at an index. */
type Dragged = { field: number; from?: { area: Area; index: number } | undefined };
const PANE_AREAS = [AREAS[0], AREAS[2], AREAS[1], AREAS[3]];
const DRAG_TYPE = 'application/x-usual-pivot-field';

function PivotFields({ id }: { id: string }) {
  const editor = useEditor();
  const { workbook, sheet, version } = editor;
  const pivot = useMemo(
    () => readPivot(workbook, sheet, id, version),
    [workbook, sheet, id, version],
  );
  const { sheets } = editor;
  const kinds = useMemo(
    () =>
      readKinds(
        workbook,
        pivot === undefined ? undefined : sourceOf({ sheets, workbook }, pivot),
        version,
      ),
    [workbook, sheets, pivot, version],
  );
  const data = useMemo(
    () => (pivot === undefined ? undefined : readPivotData(workbook, sheet, id, version)),
    [workbook, sheet, id, version, pivot],
  );
  const [search, setSearch] = useState('');
  const dragged = useRef<Dragged>(undefined);
  // As Excel's, the pane goes with its PivotTable: on a sheet without it (another sheet, or
  // the report deleted) the pane closes; pressing outside the report closes it too
  // (`GridObjects.tsx`). A report made on a new sheet opens the pane a moment before that
  // sheet is shown, so the pane waits for a frame before it closes.
  useEffect(() => {
    if (pivot !== undefined) return;
    const frame = requestAnimationFrame(() => closePane(editor.scope));
    return () => cancelAnimationFrame(frame);
  }, [pivot, editor.scope]);

  if (pivot === undefined || data === undefined) return null;
  if ('error' in data)
    return (
      <p className="x-pane-caption" role="alert">
        {data.error}
      </p>
    );
  const fields = data.data.fields;
  const update = (next: PivotTable) => editor.apply(pivotOps(editor.workbook, sheet, next));

  const shown = fields
    .map((name, field) => ({ name, field }))
    .filter(({ name }) => name.toLowerCase().includes(search.trim().toLowerCase()));

  function onDragStart(e: DragEvent, item: Dragged) {
    dragged.current = item;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(item));
    e.dataTransfer.setData('text/plain', String(item.field));
  }

  return (
    <div className="pivot-fields">
      <p className="pivot-fields-caption">
        Choose fields to add to the report and drag them between the areas below:
      </p>
      <div className="pivot-fields-layout">
        <div className="pivot-fields-left">
          <div className="pivot-fields-search">
            <Icon icon="search" size={16} />
            <input
              aria-label="Search fields"
              placeholder="Search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <ul
            className="pivot-field-list"
            aria-label="Fields"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              // Dropped back on the list: out of the report.
              e.preventDefault();
              const item = dragged.current;
              if (item?.from !== undefined)
                update(removeField(pivot, item.from.area, item.from.index));
            }}
          >
            {shown.map(({ name, field }) => (
              <li
                key={field}
                draggable
                onDragStart={(e) => onDragStart(e, { field })}
                onDragEnd={() => (dragged.current = undefined)}
              >
                <label>
                  <input
                    type="checkbox"
                    checked={fieldUsed(pivot, field)}
                    onChange={(e) =>
                      update(
                        e.target.checked
                          ? placeField(
                              pivot,
                              field,
                              kinds(field) === 'number' ? 'values' : 'rows',
                              undefined,
                              kinds,
                            )
                          : removeEverywhere(pivot, field),
                      )
                    }
                  />
                  <span>{name}</span>
                </label>
                <FieldOptions
                  name={name}
                  entries={() =>
                    PANE_AREAS.map(({ area, label, icon }) => ({
                      label: `Add to ${label}`,
                      icon,
                      run: () => update(placeField(pivot, field, area, undefined, kinds)),
                    }))
                  }
                />
              </li>
            ))}
          </ul>
        </div>
        <div className="pivot-areas">
          {PANE_AREAS.map(({ area, label, icon }) => (
            <AreaBox
              key={area}
              area={area}
              label={label}
              icon={icon}
              pivot={pivot}
              fields={fields}
              kinds={kinds}
              update={update}
              onDragStart={onDragStart}
              draggedOf={() => dragged.current}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function AreaBox({
  area,
  label,
  icon,
  pivot,
  fields,
  kinds,
  update,
  onDragStart,
  draggedOf,
}: {
  area: Area;
  label: string;
  icon: string;
  pivot: PivotTable;
  fields: string[];
  kinds: FieldKinds;
  update: (next: PivotTable) => boolean;
  onDragStart: (e: DragEvent, item: Dragged) => void;
  draggedOf: () => Dragged | undefined;
}) {
  const list = useRef<HTMLUListElement>(null);
  const [over, setOver] = useState<number>();
  const items = areaItems(pivot, area);

  /** Where in the area a drop at the pointer goes: before the item it is over the top half of. */
  function dropIndex(clientY: number) {
    const chips = Array.from(list.current?.querySelectorAll(':scope > li.pivot-chip') ?? []);
    const at = chips.findIndex((chip) => {
      const box = chip.getBoundingClientRect();
      return clientY < box.top + box.height / 2;
    });
    return at === -1 ? chips.length : at;
  }

  return (
    <section
      className="pivot-area"
      aria-label={label}
      data-over={over !== undefined || undefined}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        setOver(dropIndex(e.clientY));
      }}
      onDragLeave={(e) => {
        if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget))
          setOver(undefined);
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setOver(undefined);
        const item = draggedOf();
        if (item === undefined) return;
        update(placeField(pivot, item.field, area, dropIndex(e.clientY), kinds, item.from));
      }}
    >
      <h3>
        <Icon icon={icon} size={16} />
        {label}
      </h3>
      <ul ref={list}>
        {items.map((field, index) => {
          const measure = area === 'values' ? pivot.measures[index] : undefined;
          const name = measure === undefined ? (fields[field] ?? '') : measureName(measure, fields);
          return (
            <AreaChip
              key={`${field}-${index}`}
              name={name}
              fields={fields}
              area={area}
              index={index}
              count={items.length}
              insertion={over === index}
              pivot={pivot}
              field={field}
              kinds={kinds}
              update={update}
              onDragStart={(e) => onDragStart(e, { field, from: { area, index } })}
            />
          );
        })}
        {over === items.length ? <li className="pivot-drop-end" aria-hidden="true" /> : null}
      </ul>
    </section>
  );
}

function AreaChip({
  name,
  fields,
  area,
  index,
  count,
  insertion,
  pivot,
  field,
  kinds,
  update,
  onDragStart,
}: {
  name: string;
  fields: string[];
  area: Area;
  index: number;
  count: number;
  insertion: boolean;
  pivot: PivotTable;
  field: number;
  kinds: FieldKinds;
  update: (next: PivotTable) => boolean;
  onDragStart: (e: DragEvent) => void;
}) {
  const editor = useEditor();
  const menu = useDropdown();
  const from = { area, index };
  const move = (to: Area, at: number | undefined) =>
    update(placeField(pivot, field, to, at, kinds, from));
  const entries = (): MenuEntry[] => [
    {
      label: 'Move Up',
      icon: 'insert:move-up',
      disabled: index === 0,
      run: () => move(area, index - 1),
    },
    {
      label: 'Move Down',
      icon: 'insert:move-down',
      disabled: index === count - 1,
      run: () => move(area, index + 2),
    },
    {
      label: 'Move to Beginning',
      icon: 'insert:move-first',
      disabled: index === 0,
      run: () => move(area, 0),
    },
    {
      label: 'Move to End',
      icon: 'insert:move-last',
      disabled: index === count - 1,
      run: () => move(area, undefined),
    },
    { type: 'divider' },
    ...AREAS.map(({ area: to, move: label, icon }): MenuEntry => ({
      label,
      icon,
      disabled: to === area,
      run: () => move(to, undefined),
    })),
    { type: 'divider' },
    {
      label: 'Remove Field',
      icon: 'insert:remove-field',
      run: () => update(removeField(pivot, area, index)),
    },
    // A row or column field's Value Filters, as in its Row Labels or Column Labels menu.
    ...(area === 'rows' || area === 'columns'
      ? ([
          { type: 'divider' },
          {
            label: 'Value Filters',
            icon: 'filter',
            submenuLabel: `Value Filters (${name})`,
            submenu: () => valueFilterEntries(editor, pivot, field, fields, update),
          },
        ] satisfies MenuEntry[])
      : []),
    ...(area === 'values'
      ? ([
          { type: 'divider' },
          {
            label: 'Value Field Settings...',
            icon: 'insert:field-settings',
            run: () => openValueFieldSettings(editor, editor.sheet, pivot.id, index),
          },
        ] satisfies MenuEntry[])
      : []),
  ];
  return (
    <li
      draggable
      onDragStart={onDragStart}
      className="pivot-chip"
      data-drop-before={insertion || undefined}
    >
      <span>{name}</span>
      <button
        type="button"
        aria-label={`${name} options`}
        aria-haspopup="menu"
        aria-expanded={menu.open}
        onPointerDown={(e) => e.preventDefault()}
        onClick={(e) => menu.toggle(e.currentTarget)}
      >
        <Icon icon="chevron-down" size={12} />
      </button>
      <Dropdown state={menu} label={`${name} options`} className="pivot-chip-menu">
        {() => <MenuEntries entries={entries()} />}
      </Dropdown>
    </li>
  );
}

function FieldOptions({ name, entries }: { name: string; entries: () => MenuEntry[] }) {
  const menu = useDropdown();
  const label = `${name} field options`;
  return (
    <>
      <button
        type="button"
        className="pivot-field-options"
        aria-haspopup="menu"
        aria-label={label}
        aria-expanded={menu.open}
        onClick={(e) => menu.toggle(e.currentTarget)}
      >
        <Icon icon="chevron-down" size={12} />
      </button>
      <Dropdown label={label} state={menu} className="pivot-chip-menu">
        {() => <MenuEntries entries={entries()} />}
      </Dropdown>
    </>
  );
}
