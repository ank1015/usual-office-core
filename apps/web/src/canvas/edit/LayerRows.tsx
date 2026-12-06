// The layers panel's element rows under an open frame row (CANVAS-EDIT-041): the frame's layer
// tree, picking both ways, hover outlines on the stage, rename, eye and lock, keys and dragging.
import type { Op } from '@usual-office/core/canvas';
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';

import { Icon } from '../../editor/ribbon/Icon.tsx';
import { actions, type ActionContext } from '../actions.ts';
import { useCanvasSession } from '../session.ts';
import type { SlotProps } from '../slots.tsx';
import { editOf } from './controller.ts';
import {
  filterLayers,
  flatten,
  pathTo,
  rangeOf,
  rowDrop,
  toggleAll,
  type Layer,
  type LayerKind,
} from './layers.ts';
import { layersOf } from './model.ts';

/** Drop targets a row may go into (CANVAS-EDIT-024's containers). */
const CONTAINERS = new Set([
  'body',
  'div',
  'section',
  'main',
  'article',
  'aside',
  'header',
  'footer',
  'nav',
  'form',
  'fieldset',
  'li',
  'dt',
  'dd',
  'td',
  'th',
  'figure',
  'figcaption',
  'ul',
  'ol',
  'dl',
]);

function KindIcon({ kind }: { kind: LayerKind }) {
  return (
    <svg className="cv-ed-kind" width={14} height={14} viewBox="0 0 14 14" aria-hidden="true">
      {kind === 'text' ? (
        <path d="M3 3.5h8M7 3.5v8" stroke="currentColor" fill="none" strokeWidth={1.2} />
      ) : kind === 'image' ? (
        <>
          <rect x={2} y={2.5} width={10} height={9} rx={1} stroke="currentColor" fill="none" />
          <path d="M2.5 10l3-3 2.5 2.5 1.5-1.5 2.5 2.5" stroke="currentColor" fill="none" />
        </>
      ) : kind === 'svg' ? (
        <path
          d="M2.5 11.5C4 6 6 4 11.5 2.5M2.5 11.5h2M11.5 2.5v2"
          stroke="currentColor"
          fill="none"
        />
      ) : (
        <rect x={2.5} y={2.5} width={9} height={9} rx={1} stroke="currentColor" fill="none" />
      )}
    </svg>
  );
}

export function LayerRows({ session, frame, query = '' }: SlotProps) {
  const view = useCanvasSession(session);
  const edit = editOf(session);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [renaming, setRenaming] = useState<string>();
  const [drop, setDrop] = useState<{ id: string; place: 'before' | 'after' | 'into' } | null>(null);
  const anchor = useRef<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const all = frame ? layersOf(session.canvas, frame) : [];
  const filtering = query.trim() !== '';
  const layers = filtering ? filterLayers(all, query) : all;
  const picked = view.picked && view.picked.frame === frame ? view.picked.elements : [];
  const primary = picked.at(-1);

  // The picked row scrolls into view.
  useEffect(() => {
    if (!primary) return;
    requestAnimationFrame(() =>
      list.current
        ?.querySelector(`[data-element="${CSS.escape(primary)}"]`)
        ?.scrollIntoView({ block: 'nearest' }),
    );
  }, [primary]);

  if (!frame) return null;
  // The picked row's ancestors show open.
  const shownOpen = new Set(open);
  for (const id of primary ? (pathTo(layers, primary)?.slice(0, -1) ?? []) : []) shownOpen.add(id);
  const rows = flatten(layers, shownOpen, filtering);
  const viewing = session.viewing;
  const cx = (): ActionContext => ({ session, source: 'button' });

  const pickRow = (e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }, layer: Layer) => {
    if (e.shiftKey && anchor.current) {
      edit.pick(frame, rangeOf(rows, anchor.current, layer.id));
      return;
    }
    anchor.current = layer.id;
    if (e.metaKey || e.ctrlKey) {
      const next = picked.includes(layer.id)
        ? picked.filter((id) => id !== layer.id)
        : [...picked, layer.id];
      if (next.length === 0) session.pick(null);
      else edit.pick(frame, next);
      return;
    }
    edit.pick(frame, [layer.id]);
  };

  const focusRow = (id: string) =>
    requestAnimationFrame(() =>
      list.current?.querySelector<HTMLElement>(`[data-element="${CSS.escape(id)}"]`)?.focus(),
    );

  const hover = async (id: string | null) => {
    if (!id) {
      edit.set({ hover: null });
      return;
    }
    const [l] = (await edit.bus(frame).request('uo:locate', { elements: [id] })) ?? [];
    edit.set({ hover: l?.rect ? { frame, rect: l.rect } : null });
  };

  const toggle = (layer: Layer, flag: 'hidden' | 'locked') => {
    const ids = picked.includes(layer.id) ? [...picked] : [layer.id];
    const states = ids.map((id) => {
      const row = rows.find((r) => r.layer.id === id)?.layer;
      return flag === 'hidden' ? (row?.hidden ?? false) : (row?.ownLock ?? false);
    });
    const on = toggleAll(states);
    session.apply(
      flag === 'hidden'
        ? { type: 'setHidden', frame, elements: ids, hidden: on }
        : { type: 'setLocked', frame, elements: ids, locked: on },
    );
  };

  const rename = (layer: Layer, name: string) => {
    const value = name.trim();
    if (value === (layer.named ? layer.label : '')) return;
    session.apply({
      type: 'setAttribute',
      frame,
      element: layer.id,
      name: 'data-uo-name',
      value: value || undefined,
    });
  };

  const keys = (e: ReactKeyboardEvent, i: number) => {
    const row = rows[i];
    if (!row || renaming) return;
    const go = (to: number) => {
      const next = rows[to];
      if (!next) return;
      edit.pick(frame, [next.layer.id]);
      focusRow(next.layer.id);
    };
    const step = (by: 1 | -1) => {
      // ⌥↑ and ⌥↓ move the layer past its previous or next visible sibling (CANVAS-EDIT-037).
      const siblings = rows.filter((r) => r.parent === row.parent && !r.layer.hidden);
      const at = siblings.findIndex((r) => r.layer.id === row.layer.id);
      const past = siblings[at + by];
      if (!past || row.layer.locked) return;
      session.apply({
        type: 'moveElements',
        frame,
        elements: [row.layer.id],
        to: { element: past.layer.id, place: by === 1 ? 'after' : 'before' },
      });
    };
    if (e.key === 'ArrowDown' && e.altKey) step(1);
    else if (e.key === 'ArrowUp' && e.altKey) step(-1);
    else if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'ArrowLeft') {
      if (shownOpen.has(row.layer.id)) {
        setOpen((was) => new Set([...was].filter((id) => id !== row.layer.id)));
      } else if (row.parent) go(rows.findIndex((r) => r.layer.id === row.parent));
    } else if (e.key === 'ArrowRight') {
      if (row.layer.children.length > 0) setOpen((was) => new Set([...was, row.layer.id]));
    } else if (e.key === 'Backspace' || e.key === 'Delete') {
      actions.run('element.delete', cx());
    } else if (e.code === 'KeyL' && e.altKey) setOpen(new Set());
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const dragRow = (e: ReactPointerEvent, layer: Layer) => {
    if (e.button !== 0 || viewing || renaming) return;
    const from = { x: e.clientX, y: e.clientY };
    const moving = picked.includes(layer.id) ? [...picked] : [layer.id];
    let dragging = false;
    let target: { id: string; place: 'before' | 'after' | 'into' } | null = null;
    const move = (m: PointerEvent) => {
      if (!dragging && Math.hypot(m.clientX - from.x, m.clientY - from.y) < 4) return;
      dragging = true;
      const el = document
        .elementFromPoint(m.clientX, m.clientY)
        ?.closest<HTMLElement>('[data-element]');
      const id = el?.dataset['element'];
      const over = id ? rows.find((r) => r.layer.id === id)?.layer : undefined;
      if (!el || !over || moving.includes(over.id)) {
        target = null;
      } else {
        const r = el.getBoundingClientRect();
        const place = rowDrop(m.clientY - r.top, r.height, CONTAINERS.has(over.tag));
        target = { id: over.id, place };
      }
      setDrop(target);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDrop(null);
      if (!dragging || !target) return;
      const op: Op = {
        type: 'moveElements',
        frame,
        elements: moving,
        to: {
          element: target.id,
          place: target.place === 'into' ? 'last' : target.place,
        },
      };
      session.apply(op);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <div ref={list} role="none" className="cv-ed-layers">
      {rows.map(({ layer, depth }, i) => {
        const isOpen = shownOpen.has(layer.id);
        const selected = picked.includes(layer.id);
        return (
          <div
            key={layer.id}
            className="cv-layer-row"
            role="treeitem"
            aria-level={depth + 2}
            aria-label={layer.detail ? `${layer.label} ${layer.detail}` : layer.label}
            aria-selected={selected}
            aria-expanded={layer.children.length > 0 ? isOpen : undefined}
            data-element={layer.id}
            data-hidden={layer.hidden || layer.hiddenByAncestor || undefined}
            data-locked={layer.locked || undefined}
            data-drop={
              drop?.id === layer.id
                ? drop.place === 'before'
                  ? 'above'
                  : drop.place === 'after'
                    ? 'below'
                    : 'into'
                : undefined
            }
            tabIndex={layer.id === primary || (!primary && i === 0) ? 0 : -1}
            style={{ paddingLeft: 8 + depth * 16 }}
            onPointerDown={(e) => dragRow(e, layer)}
            onPointerEnter={() => void hover(layer.id)}
            onPointerLeave={() => void hover(null)}
            onClick={(e) => pickRow(e, layer)}
            onKeyDown={(e) => keys(e, i)}
          >
            {layer.children.length > 0 ? (
              <button
                type="button"
                className="cv-twisty"
                aria-label={isOpen ? 'Close' : 'Open'}
                tabIndex={-1}
                data-open={isOpen || undefined}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  setOpen((was) => {
                    const next = new Set(was);
                    if (next.has(layer.id)) next.delete(layer.id);
                    else next.add(layer.id);
                    return next;
                  });
                }}
              >
                <Icon icon="canvas:chevron" size={12} />
              </button>
            ) : (
              <span className="cv-twisty" />
            )}
            <KindIcon kind={layer.kind} />
            {renaming === layer.id ? (
              <input
                className="cv-rename"
                aria-label="Layer name"
                defaultValue={layer.named ? layer.label : ''}
                placeholder={layer.label}
                autoFocus
                onFocus={(e) => e.currentTarget.select()}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') e.currentTarget.blur();
                  if (e.key === 'Escape') {
                    e.currentTarget.value = layer.named ? layer.label : '';
                    e.currentTarget.blur();
                  }
                }}
                onBlur={(e) => {
                  setRenaming(undefined);
                  rename(layer, e.currentTarget.value);
                  focusRow(layer.id);
                }}
              />
            ) : (
              <span
                className="cv-row-name"
                onDoubleClick={() => {
                  if (!layer.locked && !viewing) setRenaming(layer.id);
                }}
              >
                {layer.label}
                {layer.detail ? <span className="cv-ed-detail">{layer.detail}</span> : null}
              </span>
            )}
            <button
              type="button"
              className="cv-row-toggle"
              aria-label={layer.hidden ? 'Show' : 'Hide'}
              data-tip={layer.hidden ? 'Show' : 'Hide'}
              data-on={layer.hidden || undefined}
              tabIndex={-1}
              disabled={viewing}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                toggle(layer, 'hidden');
              }}
            >
              <Icon icon={layer.hidden ? 'canvas:eye-off' : 'canvas:eye'} size={16} />
            </button>
            <button
              type="button"
              className="cv-row-toggle"
              aria-label={layer.ownLock ? 'Unlock' : 'Lock'}
              data-tip={layer.ownLock ? 'Unlock' : 'Lock'}
              data-on={layer.ownLock || undefined}
              tabIndex={-1}
              disabled={viewing}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                toggle(layer, 'locked');
              }}
            >
              <Icon icon={layer.ownLock ? 'canvas:lock' : 'canvas:unlock'} size={16} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
