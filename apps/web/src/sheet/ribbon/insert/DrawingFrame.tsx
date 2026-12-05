// A picture, shape or text box floating over the cells, as Excel's: a click selects it (its
// eight sizing handles, the rotation handle above it; a line has a handle at each end), a drag
// moves it, a handle resizes it (from a corner keeping its shape with Shift, or always when
// its aspect ratio is locked), the rotation handle turns it (Shift: by 15°). Typing, Enter or a
// double-click types its text; Delete removes it; the right-click menu edits its text, brings
// it forward or sends it backward, rotates, flips or deletes it.

import type { Drawing, DrawingPlacement, Op } from '@usual-office/core/sheets';
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import { useEditor } from '../../editor.tsx';
import type { GridAxis } from '../../gridGeometry.ts';
import { openDialog } from '../hosts.tsx';
import type { MenuEntry } from '../menu.tsx';
import {
  anchorAt,
  type Box,
  boxAt,
  DRAG_START,
  type Edge,
  EDGE_NAMES,
  EDGES,
  type Point,
  resized,
  turn,
} from './geometry.ts';
import {
  copiedDrawings,
  copyDrawings,
  editDrawingText,
  objects,
  selectDrawing,
  selectDrawings,
  stopEditingText,
  useObjects,
} from './objectStore.ts';
import { chooseDrawing, drawingKind, drawingName, newDrawingName } from './drawingActions.ts';
import { DrawingAltText, DrawingCrop, DrawingRotation } from './DrawingDialogs.tsx';
import { ObjectMenu, useObjectMenu } from './ObjectMenu.tsx';
import { isLine } from './shapes.ts';
import { SHAPE_TEXT, ShapeSvg } from './ShapeSvg.tsx';
import { Picture } from './Picture.tsx';

/** A drawing over the cells, not in one. */
export type Floating = Drawing & {
  placement: Extract<DrawingPlacement, { type: 'overCells' }>;
};

/** What belongs to the sheet's objects: pressing there keeps one selected. */
export const OBJECT_UI = 'data-insert-object';

type Look = { box: Box; rotation: number; flipH: boolean; flipV: boolean };

type Gesture = {
  pointer: number;
  kind: 'move' | 'rotate' | 'start' | 'end' | Edge;
  startX: number;
  startY: number;
  moved: boolean;
  shift: boolean;
};

export function DrawingFrame({
  drawing,
  drawings,
  index,
  count,
  rows,
  cols,
  origin,
}: {
  drawing: Floating;
  drawings: Drawing[];
  /** Its place in the stacking order, and how many there are. */
  index: number;
  count: number;
  rows: GridAxis;
  cols: GridAxis;
  /** Where the sheet's top-left corner is in the layer. */
  origin: Point;
}) {
  const editor = useEditor();
  const { drawing: selectedId, drawings: selectedIds, editing } = useObjects();
  const selected = selectedIds.includes(drawing.id);
  const typing = editing?.id === drawing.id ? editing : undefined;
  const frame = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture>(undefined);
  /** What has been typed in the text, until it is kept. */
  const draft = useRef<string | undefined>(undefined);
  const saveRef = useRef<() => void>(() => {});
  const [preview, setPreview] = useState<Look>();
  const menu = useObjectMenu();
  const placement = drawing.placement;
  const placed: Look = {
    box: boxAt(rows, cols, placement.anchor, placement.width, placement.height),
    rotation: drawing.rotation ?? 0,
    flipH: drawing.flipHorizontal === true,
    flipV: drawing.flipVertical === true,
  };
  const look = preview ?? placed;
  const { box } = look;
  const content = drawing.content;
  const line = content.type === 'shape' && isLine(content.shape);
  const name = drawingName(drawing, drawings);
  const label = drawingKind(content);
  const sheet = editor.sheet;

  // Selected, it takes the keyboard (for Delete, typing); typing, its text does.
  useEffect(() => {
    if (typing !== undefined) {
      const el = text.current;
      if (el === null) return;
      el.focus({ preventScroll: true });
      draft.current = el.innerText;
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      const chosen = getSelection();
      chosen?.removeAllRanges();
      chosen?.addRange(range);
    } else if (selectedId === drawing.id) frame.current?.focus({ preventScroll: true });
  }, [selectedId, drawing.id, typing]);

  function apply(ops: Op | Op[]) {
    return editor.apply(ops);
  }

  function move(next: DrawingPlacement) {
    apply({ type: 'moveDrawing', sheet, id: drawing.id, placement: next });
  }

  const chosen = () => {
    const ids = objects().drawings;
    return drawings.filter(
      (item): item is Floating => item.placement.type === 'overCells' && ids.includes(item.id),
    );
  };

  function moveSelection(dx: number, dy: number) {
    const moving = chosen();
    const positions = moving.map((item) => ({
      item,
      from: boxAt(rows, cols, item.placement.anchor, item.placement.width, item.placement.height),
    }));
    const x = Math.max(-Math.min(...positions.map(({ from }) => from.x)), dx);
    const y = Math.max(-Math.min(...positions.map(({ from }) => from.y)), dy);
    apply(
      positions.map(({ item, from }) => ({
        type: 'moveDrawing',
        sheet,
        id: item.id,
        placement: placementOf({ ...from, x: from.x + x, y: from.y + y }),
      })),
    );
  }

  function setGroup(group: string | undefined) {
    apply(
      chosen().map((item) => {
        const details = { ...item.details };
        if (group === undefined) delete details.group;
        else details.group = group;
        return { type: 'setDrawing', sheet, drawing: { ...item, details } };
      }),
    );
  }

  function copy(cut: boolean) {
    copyDrawings(chosen());
    if (cut) {
      remove();
    }
  }

  function paste() {
    const next = [...drawings];
    const groups = new Map<string, string>();
    const added = copiedDrawings().map((item): Floating => {
      const oldGroup = item.details?.group;
      if (oldGroup !== undefined && !groups.has(oldGroup))
        groups.set(oldGroup, crypto.randomUUID());
      const from = boxAt(
        rows,
        cols,
        item.placement.anchor,
        item.placement.width,
        item.placement.height,
      );
      const pasted = {
        ...item,
        id: crypto.randomUUID(),
        placement: { ...item.placement, anchor: anchorAt(rows, cols, from.x + 16, from.y + 16) },
        details: {
          ...item.details,
          name: newDrawingName(item.content, next),
          ...(oldGroup === undefined ? {} : { group: groups.get(oldGroup) ?? oldGroup }),
        },
      };
      next.push(pasted);
      return pasted;
    });
    if (
      added.length &&
      apply(added.map((item) => ({ type: 'setDrawing', sheet, drawing: item })))
    ) {
      selectDrawings(added.map((item) => item.id));
    }
  }

  function set(next: Partial<Drawing>) {
    apply({ type: 'setDrawing', sheet, drawing: { ...drawing, ...next } });
  }

  function remove() {
    const removed = chosen();
    if (apply(removed.map((item) => ({ type: 'removeDrawing', sheet, id: item.id }))))
      selectDrawing(undefined);
    editor.focusGrid();
  }

  function reorder(to: number) {
    if (to !== index) apply({ type: 'reorderDrawing', sheet, id: drawing.id, to });
  }

  function placementOf(next: Box): DrawingPlacement {
    return {
      type: 'overCells',
      anchor: anchorAt(rows, cols, next.x, next.y),
      width: Math.max(1, Math.round(next.width)),
      height: Math.max(1, Math.round(next.height)),
    };
  }

  function start(e: PointerEvent<HTMLElement>, kind: Gesture['kind']) {
    e.stopPropagation();
    if (e.button !== 0) return;
    if (typing !== undefined && kind === 'move') return;
    e.preventDefault();
    if (kind === 'move' && (e.shiftKey || e.ctrlKey || e.metaKey)) {
      chooseDrawing(drawings, drawing, true);
      return;
    }
    if (!objects().drawings.includes(drawing.id)) chooseDrawing(drawings, drawing, false);
    else selectDrawings(objects().drawings, drawing.id);
    frame.current?.focus({ preventScroll: true });
    frame.current?.setPointerCapture(e.pointerId);
    gesture.current = {
      pointer: e.pointerId,
      kind,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      shift: e.shiftKey,
    };
  }

  /** Where the gesture has taken the drawing, the pointer at (clientX, clientY). */
  function travel(clientX: number, clientY: number, shift: boolean): Look | undefined {
    const g = gesture.current;
    if (g === undefined) return undefined;
    const zoom = editor.zoom;
    const rtl = frame.current?.closest('.grid[data-direction=rtl]') ? -1 : 1;
    const dx = (rtl * (clientX - g.startX)) / zoom;
    const dy = (clientY - g.startY) / zoom;
    if (!g.moved && Math.hypot(dx, dy) < DRAG_START) return undefined;
    g.moved = true;
    const { box: from } = placed;
    switch (g.kind) {
      case 'move':
        return {
          ...placed,
          box: { ...from, x: Math.max(0, from.x + dx), y: Math.max(0, from.y + dy) },
        };
      case 'rotate': {
        const el = frame.current?.getBoundingClientRect();
        if (el === undefined) return undefined;
        const cx = el.left + el.width / 2;
        const cy = el.top + el.height / 2;
        let deg = (Math.atan2(clientY - cy, rtl * (clientX - cx)) * 180) / Math.PI + 90;
        if (shift) deg = Math.round(deg / 15) * 15;
        return { ...placed, rotation: ((Math.round(deg) % 360) + 360) % 360 };
      }
      case 'start':
      case 'end': {
        // A line's ends, where they are, then the one dragged moved.
        let a = {
          x: from.x + (placed.flipH ? from.width : 0),
          y: from.y + (placed.flipV ? from.height : 0),
        };
        let b = {
          x: from.x + (placed.flipH ? 0 : from.width),
          y: from.y + (placed.flipV ? 0 : from.height),
        };
        if (g.kind === 'start') a = { x: Math.max(0, a.x + dx), y: Math.max(0, a.y + dy) };
        else b = { x: Math.max(0, b.x + dx), y: Math.max(0, b.y + dy) };
        return {
          ...placed,
          box: {
            x: Math.min(a.x, b.x),
            y: Math.min(a.y, b.y),
            width: Math.max(1, Math.abs(b.x - a.x)),
            height: Math.max(1, Math.abs(b.y - a.y)),
          },
          flipH: a.x > b.x,
          flipV: a.y > b.y,
        };
      }
      default: {
        // Resized in the drawing's own turned frame.
        const local = turn({ x: dx, y: dy }, -placed.rotation);
        const keep = shift || drawing.lockAspect === true;
        return { ...placed, box: resized(from, g.kind, local.x, local.y, keep) };
      }
    }
  }

  function onMove(e: PointerEvent<HTMLDivElement>) {
    const g = gesture.current;
    if (g?.pointer !== e.pointerId) return;
    e.stopPropagation();
    const next = travel(e.clientX, e.clientY, e.shiftKey);
    if (next !== undefined) setPreview(next);
  }

  function onUp(e: PointerEvent<HTMLDivElement>) {
    const g = gesture.current;
    if (g?.pointer !== e.pointerId) return;
    e.stopPropagation();
    const next = travel(e.clientX, e.clientY, e.shiftKey);
    gesture.current = undefined;
    setPreview(undefined);
    if (next === undefined) return;
    if (g.kind === 'rotate') set({ rotation: next.rotation });
    else if (g.kind === 'start' || g.kind === 'end')
      set({
        placement: placementOf(next.box),
        flipHorizontal: next.flipH,
        flipVertical: next.flipV,
      });
    else if (g.kind === 'move') moveSelection(next.box.x - placed.box.x, next.box.y - placed.box.y);
    else move(placementOf(next.box));
  }

  /** Keeps what was typed, once. */
  function saveText() {
    const typed = draft.current?.replace(/\n$/, '');
    draft.current = undefined;
    if (typed === undefined || content.type === 'picture') return;
    if (typed !== (content.text ?? '')) set({ content: { ...content, text: typed } });
  }
  useLayoutEffect(() => {
    saveRef.current = saveText;
  });
  // However typing stops (a press on the cells unmounts the text first), what was typed is kept.
  useEffect(() => {
    if (typing === undefined) return;
    return () => saveRef.current();
  }, [typing]);

  function commitText() {
    saveText();
    stopEditingText();
  }

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (typing !== undefined) {
      // The keys are the text's: none reach the cells.
      e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        // Leaving the text commits it (`onBlur`).
        frame.current?.focus({ preventScroll: true });
      }
      return;
    }
    if (e.target !== e.currentTarget) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    const nudge = mod ? 1 : 4;
    const arrows: Record<string, [number, number]> = {
      ArrowLeft: [-nudge, 0],
      ArrowRight: [nudge, 0],
      ArrowUp: [0, -nudge],
      ArrowDown: [0, nudge],
    };
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      remove();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      selectDrawing(undefined);
      editor.focusGrid();
    } else if (mod && (key === 'x' || key === 'c' || key === 'v')) {
      e.preventDefault();
      if (key === 'v') paste();
      else copy(key === 'x');
    } else if (arrows[e.key] !== undefined) {
      e.preventDefault();
      const [dx, dy] = arrows[e.key] ?? [0, 0];
      moveSelection(dx, dy);
    } else if (mod && (key === 'z' || key === 'y')) {
      e.preventDefault();
      selectDrawing(undefined);
      if (key === 'y' || e.shiftKey) editor.redo();
      else editor.undo();
    } else if (content.type !== 'picture' && !line) {
      if (e.key === 'Enter' || e.key === 'F2') {
        e.preventDefault();
        editDrawingText(drawing.id);
      } else if (e.key.length === 1 && !mod && !e.altKey) {
        e.preventDefault();
        editDrawingText(drawing.id, e.key);
      }
    }
  }

  const canType = content.type !== 'picture' && !line;
  const entries = (): MenuEntry[] => [
    { label: 'Cut', icon: 'cut', shortcut: 'mod+x', run: () => copy(true) },
    { label: 'Copy', icon: 'copy', shortcut: 'mod+c', run: () => copy(false) },
    {
      label: 'Paste',
      icon: 'paste',
      shortcut: 'mod+v',
      disabled: copiedDrawings().length === 0,
      run: paste,
    },
    { type: 'divider' },
    ...(canType
      ? ([
          { label: 'Edit Text', icon: 'insert:edit-text', run: () => editDrawingText(drawing.id) },
        ] satisfies MenuEntry[])
      : []),
    {
      label: 'Alt Text…',
      icon: 'layout:info',
      run: () => openDialog((close) => <DrawingAltText drawing={drawing} close={close} />),
    },
    ...(content.type === 'picture'
      ? ([
          {
            label: 'Crop',
            run: () =>
              openDialog((close) => (
                <DrawingCrop
                  drawing={drawing}
                  close={close}
                  save={(crop) => set({ details: { ...drawing.details, crop } })}
                />
              )),
          },
          {
            label: 'Reset Picture',
            run: () => {
              const details = { ...drawing.details };
              delete details.crop;
              set({ rotation: 0, flipHorizontal: false, flipVertical: false, details });
            },
          },
        ] satisfies MenuEntry[])
      : []),
    ...(chosen().length > 1
      ? ([
          {
            label: 'Group',
            submenu: () => [
              { label: 'Group', run: () => setGroup(crypto.randomUUID()) },
              {
                label: 'Ungroup',
                disabled: !chosen().some((item) => item.details?.group !== undefined),
                run: () => setGroup(undefined),
              },
            ],
          },
        ] satisfies MenuEntry[])
      : []),
    { type: 'divider' },
    {
      label: 'Bring to Front',
      icon: 'insert:bring-to-front',
      disabled: index === count - 1,
      run: () => reorder(count - 1),
      submenu: () => [
        {
          label: 'Bring to Front',
          icon: 'insert:bring-to-front',
          disabled: index === count - 1,
          run: () => reorder(count - 1),
        },
        {
          label: 'Bring Forward',
          icon: 'insert:bring-forward',
          disabled: index === count - 1,
          run: () => reorder(index + 1),
        },
      ],
    },
    {
      label: 'Send to Back',
      icon: 'insert:send-to-back',
      disabled: index === 0,
      run: () => reorder(0),
      submenu: () => [
        {
          label: 'Send to Back',
          icon: 'insert:send-to-back',
          disabled: index === 0,
          run: () => reorder(0),
        },
        {
          label: 'Send Backward',
          icon: 'insert:send-backward',
          disabled: index === 0,
          run: () => reorder(index - 1),
        },
      ],
    },
    {
      label: 'Rotate',
      icon: 'insert:rotate',
      submenu: () => [
        {
          label: 'Rotate Right 90°',
          icon: 'insert:rotate-right',
          run: () => set({ rotation: (placed.rotation + 90) % 360 }),
        },
        {
          label: 'Rotate Left 90°',
          icon: 'insert:rotate-left',
          run: () => set({ rotation: (placed.rotation + 270) % 360 }),
        },
        {
          label: 'Flip Vertical',
          icon: 'insert:flip-vertical',
          run: () => set({ flipVertical: !placed.flipV }),
        },
        {
          label: 'Flip Horizontal',
          icon: 'insert:flip-horizontal',
          run: () => set({ flipHorizontal: !placed.flipH }),
        },
        {
          label: 'More Rotation Options…',
          run: () =>
            openDialog((close) => (
              <DrawingRotation
                rotation={placed.rotation}
                save={(rotation) => set({ rotation })}
                close={close}
              />
            )),
        },
      ],
    },
    {
      label: 'Lock Aspect Ratio',
      icon: 'insert:lock-aspect',
      checked: drawing.lockAspect === true,
      run: () => set({ lockAspect: drawing.lockAspect !== true }),
    },
    { type: 'divider' },
    { label: 'Delete', icon: 'insert:delete', run: remove },
  ];

  const style = content.type === 'picture' ? undefined : content.style;
  const flip = `scale(${look.flipH ? -1 : 1}, ${look.flipV ? -1 : 1})`;
  const textStyle: CSSProperties = {
    color: style?.textColor ?? (content.type === 'textBox' ? '#000000' : SHAPE_TEXT),
    fontFamily: style?.font,
    fontSize: style?.fontSize === undefined ? undefined : `${style.fontSize}pt`,
    fontWeight: style?.bold ? 700 : undefined,
    fontStyle: style?.italic ? 'italic' : undefined,
    textDecoration:
      [style?.underline ? 'underline' : '', style?.strikethrough ? 'line-through' : '']
        .filter(Boolean)
        .join(' ') || undefined,
  };
  const textOf = content.type === 'picture' ? '' : (content.text ?? '');

  return (
    <div
      ref={frame}
      className="insert-drawing"
      role="group"
      aria-label={name}
      aria-description={drawing.details?.altDescription || undefined}
      aria-roledescription={content.type === 'picture' ? 'picture' : 'shape'}
      tabIndex={-1}
      data-selected={selected || undefined}
      data-line={line || undefined}
      data-kind={content.type}
      data-drawing-id={drawing.id}
      {...{ [OBJECT_UI]: '' }}
      style={{
        left: origin.x + box.x,
        top: origin.y + box.y,
        width: box.width,
        height: box.height,
        rotate: look.rotation === 0 ? undefined : `${look.rotation}deg`,
      }}
      onPointerDown={(e) => start(e, 'move')}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onLostPointerCapture={() => {
        gesture.current = undefined;
        setPreview(undefined);
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (canType) editDrawingText(drawing.id);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!selected) chooseDrawing(drawings, drawing, false);
        menu.open(e.clientX, e.clientY);
      }}
      onKeyDown={onKey}
    >
      <div className="insert-drawing-content" style={{ transform: flip }}>
        {content.type === 'picture' ? (
          <Picture content={content} crop={drawing.details?.crop} />
        ) : content.type === 'shape' ? (
          <ShapeSvg
            shape={content.shape}
            width={box.width}
            height={box.height}
            fill={style?.fill}
            stroke={style?.stroke}
          />
        ) : (
          <div
            className="insert-text-box"
            style={{ background: style?.fill, borderColor: style?.stroke }}
          />
        )}
      </div>
      {canType ? (
        <div className="insert-drawing-text" data-kind={content.type} style={textStyle}>
          {typing === undefined ? (
            <span>{textOf}</span>
          ) : (
            <div
              ref={text}
              className="insert-drawing-typing"
              role="textbox"
              aria-label={`${label} text`}
              aria-multiline="true"
              contentEditable="plaintext-only"
              suppressContentEditableWarning
              onPointerDown={(e) => e.stopPropagation()}
              onInput={(e) => (draft.current = e.currentTarget.innerText)}
              onBlur={commitText}
            >
              {textOf + typing.typed}
            </div>
          )}
        </div>
      ) : null}
      {selected && typing === undefined ? (
        line ? (
          <>
            <span
              className="insert-handle"
              role="button"
              aria-label="Move the line's start"
              style={{ left: look.flipH ? '100%' : 0, top: look.flipV ? '100%' : 0 }}
              onPointerDown={(e) => start(e, 'start')}
            />
            <span
              className="insert-handle"
              role="button"
              aria-label="Move the line's end"
              style={{ left: look.flipH ? 0 : '100%', top: look.flipV ? 0 : '100%' }}
              onPointerDown={(e) => start(e, 'end')}
            />
          </>
        ) : (
          <>
            <span className="insert-selection" />
            {EDGES.map((edge) => (
              <span
                key={edge}
                className={`insert-handle insert-handle-${edge}`}
                role="button"
                aria-label={`Resize ${EDGE_NAMES[edge]}`}
                onPointerDown={(e) => start(e, edge)}
              />
            ))}
            <span
              className="insert-rotate"
              role="button"
              aria-label="Rotate"
              onPointerDown={(e) => start(e, 'rotate')}
            >
              <svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true">
                <use href="/ribbon-insert.svg#rotate" />
              </svg>
            </span>
          </>
        )
      ) : null}
      <ObjectMenu menu={menu} label={`${label} menu`} entries={entries} />
    </div>
  );
}
