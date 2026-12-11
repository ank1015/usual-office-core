// The Layers tab's frame rows (CANVAS-STAGE-025): the shown page's frames front first, each
// opening into its elements (CANVAS-EDIT's `layers.elements` slot); eye and lock; click,
// ⌘-click and ⇧-click select; double-click renames; keys move, open, fly, delete and restack;
// a dragged row places the selected frames; the search box filters by name.
import type { FrameEntry, Op } from '@usual-office/core/canvas';
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { Icon } from '../../editor/ribbon/Icon.tsx';
import { isMac } from '../actions.ts';
import { usePageFrames } from '../mirror.ts';
import { useCanvasView, type CanvasSession, type CanvasView } from '../session.ts';
import { Slot } from '../slots.tsx';
import { fitBoxOf } from '../stage/camera.ts';
import { stageOf } from '../stage/controller.ts';
import { deleteFrames } from '../stage/frames.ts';

const selectPage = (v: CanvasView) => v.page;
const selectSelection = (v: CanvasView) => v.selection;
const selectMode = (v: CanvasView) => v.mode;
const selectPickedFrame = (v: CanvasView) => v.picked?.frame;

export const LayersList = memo(function LayersList({
  session,
  onContextMenu,
}: {
  session: CanvasSession;
  onContextMenu: (e: React.MouseEvent, frame: string) => void;
}) {
  const page = useCanvasView(session, selectPage);
  const selection = useCanvasView(session, selectSelection);
  useCanvasView(session, selectMode);
  const pickedFrame = useCanvasView(session, selectPickedFrame);
  const pageFramesList = usePageFrames(session, page);
  const view = { page, selection, picked: pickedFrame ? { frame: pickedFrame } : null };
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [renaming, setRenaming] = useState<string>();
  const [drop, setDrop] = useState<number>();
  const anchor = useRef<string | undefined>(undefined);
  const list = useRef<HTMLDivElement>(null);
  // Front first.
  const frames = useMemo(
    () => pageFramesList.toSorted((a, b) => b.order - a.order),
    [pageFramesList],
  );
  const words = query.trim().toLowerCase();
  const shown = useMemo(
    () =>
      frames.filter((f) => {
        if (!words || f.name.toLowerCase().includes(words)) return true;
        // Frames holding a matching element stay.
        return session.mirror
          .frameTree(f.id)
          .some((e) => (e.name ?? '').toLowerCase().includes(words));
      }),
    [frames, words, session.mirror],
  );
  const selected = useMemo(() => new Set(view.selection), [view.selection]);
  const viewing = session.viewing;

  const handlersRef = useRef({
    click,
    keys,
    dragRow,
    focusRow,
    onContextMenu,
  });
  useLayoutEffect(() => {
    handlersRef.current = { click, keys, dragRow, focusRow, onContextMenu };
  });

  const toggleFrame = useCallback((id: string) => {
    setOpen((was) => {
      const next = new Set(was);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  function click(e: React.MouseEvent, f: FrameEntry) {
    const mod = isMac ? e.metaKey : e.ctrlKey;
    if (e.shiftKey && anchor.current) {
      const a = shown.findIndex((r) => r.id === anchor.current);
      const b = shown.findIndex((r) => r.id === f.id);
      if (a >= 0 && b >= 0) {
        session.select(shown.slice(Math.min(a, b), Math.max(a, b) + 1).map((r) => r.id));
        return;
      }
    }
    anchor.current = f.id;
    if (mod)
      session.select(
        selected.has(f.id) ? view.selection.filter((id) => id !== f.id) : [...view.selection, f.id],
      );
    else session.select([f.id]);
  }

  function focusRow(id: string) {
    list.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"]`)?.focus();
  }

  function keys(e: React.KeyboardEvent, f: FrameEntry, i: number) {
    if (renaming) return;
    const toggle = (on: boolean) =>
      setOpen((was) => {
        const next = new Set(was);
        if (on) next.add(f.id);
        else next.delete(f.id);
        return next;
      });
    if (e.altKey && (e.code === 'ArrowUp' || e.code === 'ArrowDown')) {
      e.preventDefault();
      const ids = view.selection.length ? view.selection : [f.id];
      session.apply({
        type: 'restackFrames',
        frames: [...ids],
        move: e.code === 'ArrowUp' ? 'forward' : 'backward',
      });
      return;
    }
    if (e.altKey && e.code === 'KeyL') {
      e.preventDefault();
      setOpen(new Set());
      return;
    }
    switch (e.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        e.preventDefault();
        const next = shown[i + (e.key === 'ArrowDown' ? 1 : -1)];
        if (next) {
          session.select([next.id]);
          anchor.current = next.id;
          focusRow(next.id);
        }
        return;
      }
      case 'ArrowRight':
        e.preventDefault();
        if (!f.standalone) toggle(true);
        return;
      case 'ArrowLeft':
        e.preventDefault();
        toggle(false);
        return;
      case 'Enter':
        e.preventDefault();
        stageOf(session).flyTo(fitBoxOf(f, !f.standalone));
        return;
      case 'Backspace':
      case 'Delete':
        e.preventDefault();
        deleteFrames(
          session,
          frames.filter((r) => selected.has(r.id)),
        );
    }
  }

  function dragRow(e: React.PointerEvent, f: FrameEntry) {
    const start = e.clientY;
    let dragging = false;
    let index = 0;
    const move = (m: PointerEvent) => {
      if (!dragging && Math.abs(m.clientY - start) < 4) return;
      dragging = true;
      const rows = [...(list.current?.querySelectorAll<HTMLElement>('.cv-layer-row') ?? [])];
      index = rows.length;
      for (const [i, row] of rows.entries()) {
        const r = row.getBoundingClientRect();
        if (m.clientY < r.top + r.height / 2) {
          index = i;
          break;
        }
      }
      setDrop(index);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDrop(undefined);
      if (!dragging || session.viewing) return;
      const ids = selected.has(f.id) ? view.selection : [f.id];
      const moving = new Set(
        frames.filter((r) => ids.includes(r.id) && !r.locked).map((r) => r.id),
      );
      if (moving.size === 0) return;
      // The stack without them, back first; the rows are front first.
      const staying = frames.filter((r) => !moving.has(r.id)).toReversed();
      const target = shown.slice(index).find((r) => !moving.has(r.id));
      const last = shown.slice(0, index).findLast((r) => !moving.has(r.id));
      const stackIndex = target
        ? staying.findIndex((r) => r.id === target.id) + 1
        : last
          ? staying.findIndex((r) => r.id === last.id)
          : 0;
      session.apply({ type: 'placeFrames', frames: [...moving], index: Math.max(0, stackIndex) });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  return (
    <div className="cv-layers">
      <label className="cv-search">
        <Icon icon="canvas:search" size={16} />
        <input
          type="search"
          aria-label="Search layers"
          placeholder="Search layers"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      <div ref={list} className="cv-layer-list" role="tree" aria-label="Layers">
        {shown.map((f, i) => {
          const isOpen =
            open.has(f.id) ||
            view.picked?.frame === f.id ||
            (!!words && !f.name.toLowerCase().includes(words));
          const isSelected = selected.has(f.id);
          const dropEdge =
            drop === i
              ? 'above'
              : drop === shown.length && i === shown.length - 1
                ? 'below'
                : undefined;
          return (
            <FrameLayerRow
              key={f.id}
              session={session}
              frame={f}
              index={i}
              query={query}
              isOpen={isOpen}
              isSelected={isSelected}
              isRenaming={renaming === f.id}
              focusable={isSelected || (view.selection.length === 0 && i === 0)}
              dropEdge={dropEdge}
              viewing={viewing}
              handlersRef={handlersRef}
              toggleFrame={toggleFrame}
              setRenaming={setRenaming}
            />
          );
        })}
      </div>
    </div>
  );
});

const FrameLayerRow = memo(function FrameLayerRow({
  session,
  frame: f,
  index: i,
  query,
  isOpen,
  isSelected,
  isRenaming,
  focusable,
  dropEdge,
  viewing,
  handlersRef,
  toggleFrame,
  setRenaming,
}: {
  session: CanvasSession;
  frame: FrameEntry;
  index: number;
  query: string;
  isOpen: boolean;
  isSelected: boolean;
  isRenaming: boolean;
  focusable: boolean;
  dropEdge: 'above' | 'below' | undefined;
  viewing: boolean;
  handlersRef: React.RefObject<{
    click: (e: React.MouseEvent, f: FrameEntry) => void;
    keys: (e: React.KeyboardEvent, f: FrameEntry, i: number) => void;
    dragRow: (e: React.PointerEvent, f: FrameEntry) => void;
    focusRow: (id: string) => void;
    onContextMenu: (e: React.MouseEvent, frame: string) => void;
  }>;
  toggleFrame: (id: string) => void;
  setRenaming: (id: string | undefined) => void;
}) {
  return (
    <div role="none">
      <div
        className="cv-layer-row"
        role="treeitem"
        data-row={f.id}
        aria-selected={isSelected}
        aria-expanded={f.standalone ? undefined : isOpen}
        data-hidden={f.hidden || undefined}
        data-locked={f.locked || undefined}
        data-drop={dropEdge}
        tabIndex={focusable ? 0 : -1}
        onPointerDown={(e) => {
          if (e.button === 0 && !isRenaming) handlersRef.current.dragRow(e, f);
        }}
        onClick={(e) => handlersRef.current.click(e, f)}
        onKeyDown={(e) => handlersRef.current.keys(e, f, i)}
        onContextMenu={(e) => {
          e.preventDefault();
          if (!isSelected) session.select([f.id]);
          handlersRef.current.onContextMenu(e, f.id);
        }}
      >
        {f.standalone ? (
          <span className="cv-twisty" />
        ) : (
          <button
            type="button"
            className="cv-twisty"
            aria-label={isOpen ? 'Close' : 'Open'}
            tabIndex={-1}
            data-open={isOpen || undefined}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              toggleFrame(f.id);
            }}
          >
            <Icon icon="canvas:chevron" size={12} />
          </button>
        )}
        <Icon icon={f.standalone ? 'canvas:shape' : 'canvas:frame-row'} size={16} />
        {isRenaming ? (
          <input
            className="cv-rename"
            aria-label="Frame name"
            defaultValue={f.name}
            maxLength={100}
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') {
                e.currentTarget.value = f.name;
                e.currentTarget.blur();
              }
            }}
            onBlur={(e) => {
              const name = e.currentTarget.value.trim();
              setRenaming(undefined);
              if (name && name !== f.name)
                session.apply({ type: 'updateFrame', frame: f.id, name });
              handlersRef.current.focusRow(f.id);
            }}
          />
        ) : (
          <span
            className="cv-row-name"
            onDoubleClick={() => {
              if (!f.locked && !viewing) setRenaming(f.id);
            }}
          >
            {f.name}
          </span>
        )}
        <RowToggle
          on={f.hidden}
          icon={f.hidden ? 'canvas:eye-off' : 'canvas:eye'}
          label={f.hidden ? 'Show' : 'Hide'}
          disabled={viewing}
          run={() => session.apply({ type: 'updateFrame', frame: f.id, hidden: !f.hidden } as Op)}
        />
        <RowToggle
          on={f.locked}
          icon={f.locked ? 'canvas:lock' : 'canvas:unlock'}
          label={f.locked ? 'Unlock' : 'Lock'}
          disabled={viewing}
          run={() => session.apply({ type: 'updateFrame', frame: f.id, locked: !f.locked })}
        />
      </div>
      {isOpen && !f.standalone ? (
        <div role="group" className="cv-layer-elements">
          <Slot name="layers.elements" session={session} frame={f.id} query={query} />
        </div>
      ) : null}
    </div>
  );
});

function RowToggle({
  on,
  icon,
  label,
  disabled,
  run,
}: {
  on: boolean;
  icon: string;
  label: string;
  disabled: boolean;
  run: () => void;
}) {
  return (
    <button
      type="button"
      className="cv-row-toggle"
      aria-label={label}
      data-tip={label}
      data-on={on || undefined}
      tabIndex={-1}
      disabled={disabled}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        run();
      }}
    >
      <Icon icon={icon} size={16} />
    </button>
  );
}
