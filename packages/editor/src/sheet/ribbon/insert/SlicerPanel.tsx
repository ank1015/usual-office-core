// A slicer over the cells, as Excel's: its field's name, Multi-Select and Clear Filter at its
// top right, then a button for each of the field's values. A click shows only that value (with
// Multi-Select on, or Ctrl/⌘ held, it is added or taken out); Clear Filter shows them all. Its
// heading drags it, its corner resizes it, Delete or its menu removes it.

import type { Slicer, Value } from '@usual-office/core/sheets';
import { type PointerEvent, useMemo, useRef, useState } from 'react';

import { display } from '../../clipboard.ts';
import { useEditor } from '../../editor.tsx';
import type { GridAxis } from '../../gridGeometry.ts';
import { Icon } from '../../../editor/ribbon/Icon.tsx';
import type { MenuEntry } from '../../../editor/ribbon/menu.tsx';
import { OBJECT_UI } from './DrawingFrame.tsx';
import { anchorAt, type Box, boxAt, DRAG_START, type Point } from './geometry.ts';
import { ObjectMenu, useObjectMenu } from './ObjectMenu.tsx';
import { TimelineItems } from './pivot/Timeline.tsx';
import { labelText } from './pivot/layout.ts';

const sameValue = (a: Value, b: Value) => JSON.stringify(a) === JSON.stringify(b);

// Workbook reads depend on its edit version because apply mutates it in place.
function readSlicer(
  workbook: ReturnType<typeof useEditor>['workbook'],
  sheet: string,
  slicer: Slicer,
  _version: number,
) {
  const values = workbook.slicerValues(sheet, slicer.id);
  let label = 'Slicer';
  if (slicer.table !== undefined) {
    for (const { id } of workbook.sheets()) {
      const table = workbook.tables(id).find((t) => t.id === slicer.table);
      if (table !== undefined) label = table.columns[slicer.field]?.name ?? label;
    }
  } else {
    const pivot = slicer.pivots[0];
    if (pivot !== undefined) {
      const owner = workbook
        .sheets()
        .find(({ id }) => workbook.pivotTables(id).some((p) => p.id === pivot));
      if (owner !== undefined)
        label = workbook.pivotData(owner.id, pivot).fields[slicer.field] ?? label;
    }
  }
  return { values, label };
}

export function SlicerPanel({
  slicer,
  rows,
  cols,
  origin,
}: {
  slicer: Slicer;
  rows: GridAxis;
  cols: GridAxis;
  origin: Point;
}) {
  const editor = useEditor();
  const { sheet, workbook, version } = editor;
  const { values, label } = useMemo(
    () => readSlicer(workbook, sheet, slicer, version),
    [workbook, sheet, slicer, version],
  );
  const [multi, setMulti] = useState(false);
  const [preview, setPreview] = useState<Box>();
  const gesture = useRef<{
    pointer: number;
    resize: boolean;
    x: number;
    y: number;
    moved: boolean;
  }>(undefined);
  const menu = useObjectMenu();
  const placed = boxAt(rows, cols, slicer.anchor, slicer.width, slicer.height);
  const box = preview ?? placed;
  const update = (selected: Value[]) =>
    editor.apply({ type: 'setSlicer', sheet, slicer: { ...slicer, selected } });
  const remove = () => {
    editor.apply({ type: 'removeSlicer', sheet, id: slicer.id });
    editor.focusGrid();
  };
  const filtered = slicer.timeline
    ? slicer.timeline.days !== undefined
    : slicer.selected.length > 0;
  const clear = () =>
    slicer.timeline
      ? editor.apply({
          type: 'setSlicer',
          sheet,
          slicer: { ...slicer, timeline: { period: slicer.timeline.period } },
        })
      : update([]);

  function pick(value: Value, add: boolean) {
    const on = slicer.selected.some((v) => sameValue(v, value));
    if (!add) {
      update(on && slicer.selected.length === 1 ? [] : [value]);
      return;
    }
    // Multi-select starts from every value shown: clicking one takes it out.
    const from = filtered ? slicer.selected : values;
    const next = from.some((v) => sameValue(v, value))
      ? from.filter((v) => !sameValue(v, value))
      : [...from, value];
    update(next.length === values.length ? [] : next);
  }

  function start(e: PointerEvent<HTMLElement>, resize: boolean) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    gesture.current = { pointer: e.pointerId, resize, x: e.clientX, y: e.clientY, moved: false };
  }
  function travel(e: PointerEvent<HTMLElement>): Box | undefined {
    const g = gesture.current;
    if (g === undefined) return undefined;
    const dx = (e.clientX - g.x) / editor.zoom;
    const dy = (e.clientY - g.y) / editor.zoom;
    if (!g.moved && Math.hypot(dx, dy) < DRAG_START) return undefined;
    g.moved = true;
    return g.resize
      ? {
          ...placed,
          width: Math.max(80, placed.width + dx),
          height: Math.max(60, placed.height + dy),
        }
      : { ...placed, x: Math.max(0, placed.x + dx), y: Math.max(0, placed.y + dy) };
  }
  const handlers = (resize: boolean) => ({
    onPointerDown: (e: PointerEvent<HTMLElement>) => start(e, resize),
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      if (gesture.current?.pointer !== e.pointerId) return;
      const next = travel(e);
      if (next !== undefined) setPreview(next);
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      if (gesture.current?.pointer !== e.pointerId) return;
      const next = travel(e);
      gesture.current = undefined;
      setPreview(undefined);
      if (next === undefined) return;
      editor.apply({
        type: 'setSlicer',
        sheet,
        slicer: {
          ...slicer,
          anchor: anchorAt(rows, cols, next.x, next.y),
          width: Math.round(next.width),
          height: Math.round(next.height),
        },
      });
    },
  });

  const entries = (): MenuEntry[] => [
    {
      label: `Clear Filter From "${label}"`,
      icon: 'insert:clear-filter',
      disabled: !filtered,
      run: clear,
    },
    { type: 'divider' },
    { label: `Remove "${label}"`, icon: 'insert:delete', run: remove },
  ];

  return (
    <section
      className="insert-slicer"
      aria-label={`${slicer.timeline ? 'Timeline' : 'Slicer'} for ${label}`}
      tabIndex={-1}
      {...{ [OBJECT_UI]: '' }}
      style={{
        left: origin.x + box.x,
        top: origin.y + box.y,
        width: box.width,
        height: box.height,
      }}
      onPointerDown={(e) => {
        e.stopPropagation();
        e.currentTarget.focus({ preventScroll: true });
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault();
          remove();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          editor.focusGrid();
        }
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        menu.open(e.clientX, e.clientY);
      }}
    >
      <header className="insert-slicer-heading" {...handlers(false)}>
        <h3>{label}</h3>
        {!slicer.timeline && (
          <button
            type="button"
            aria-label="Multi-Select"
            aria-pressed={multi}
            data-tip="Multi-Select"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => setMulti(!multi)}
          >
            <Icon icon="insert:multi-select" size={16} />
          </button>
        )}
        <button
          type="button"
          aria-label="Clear Filter"
          data-tip="Clear Filter"
          disabled={!filtered}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={clear}
        >
          <Icon icon="insert:clear-filter" size={16} />
        </button>
      </header>
      {slicer.timeline ? (
        <TimelineItems
          values={values}
          timeline={slicer.timeline}
          save={(timeline) =>
            editor.apply({ type: 'setSlicer', sheet, slicer: { ...slicer, timeline } })
          }
        />
      ) : (
        <div className="insert-slicer-items" role="group" aria-label={label}>
          {values.slice(0, 1000).map((value, index) => {
            const on = !filtered || slicer.selected.some((v) => sameValue(v, value));
            return (
              <button
                key={index}
                type="button"
                aria-pressed={on}
                onClick={(e) => pick(value, multi || e.ctrlKey || e.metaKey)}
              >
                {labelText(value, display)}
              </button>
            );
          })}
        </div>
      )}
      <span className="insert-slicer-resize" aria-hidden="true" {...handlers(true)} />
      <ObjectMenu menu={menu} label={`Slicer for ${label} menu`} entries={entries} />
    </section>
  );
}
