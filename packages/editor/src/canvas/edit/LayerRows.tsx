// The layers panel's element rows under an open frame row (CANVAS-EDIT-041): the frame's layer
// tree, picking both ways, hover outlines on the stage, rename, eye and lock, keys and dragging.
import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';

import { Icon } from '../../editor/ribbon/Icon.tsx';
import { actions, type ActionContext } from '../actions.ts';
import { useCanvasComponents, useFrameLayers } from '../mirror.ts';
import { useCanvasView, type CanvasView } from '../session.ts';
import type { SlotProps } from '../slots.tsx';
import { editOf } from './controller.ts';
import {
  filterLayers,
  flatten,
  fromEngine,
  pathTo,
  rangeOf,
  rowDrop,
  toggleAll,
  type Layer,
  type LayerKind,
} from './layers.ts';
import { bodyOf } from './model.ts';
import { dropRows, rowsOntoPage } from './transfer.ts';
import { elementAt, eventElement } from '../../shadow.ts';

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

type Target =
  | { kind: 'row'; frame: string; id: string; place: 'before' | 'after' | 'into'; row: Element }
  | { kind: 'frame'; frame: string; row: Element }
  | { kind: 'page'; list: Element }
  | null;

/**
 * The layers as the panel lists them, front first as Figma does: at each level the last child,
 * painted on top, is the first row (CANVAS-EDIT-041).
 */
function frontFirst(layers: readonly Layer[]): Layer[] {
  return layers.toReversed().map((l) => ({ ...l, children: frontFirst(l.children) }));
}

/** A drop beside a row, in the tree: above a row is after its element, below is before. */
const treePlace = (place: 'before' | 'after' | 'into') =>
  place === 'into' ? 'last' : place === 'before' ? 'after' : 'before';

/** Each kind's glyph, on a 14 px grid in Figma's line style. */
const KIND_GLYPHS: Record<LayerKind, ReactNode> = {
  text: <path d="M3 3.5h8M7 3.5v8" strokeWidth={1.2} />,
  image: (
    <>
      <rect x={2} y={2.5} width={10} height={9} rx={1} />
      <path d="M2.5 10l3-3 2.5 2.5 1.5-1.5 2.5 2.5" />
    </>
  ),
  svg: <path d="M2.5 11.5C4 6 6 4 11.5 2.5M2.5 11.5h2M11.5 2.5v2" />,
  ellipse: <circle cx={7} cy={7} r={4.5} />,
  // Figma's group: a square drawn in dashes.
  group: <rect x={2.5} y={2.5} width={9} height={9} rx={1} strokeDasharray="2 1.5" />,
  frame: <path d="M4.5 1.5v11M9.5 1.5v11M1.5 4.5h11M1.5 9.5h11" />,
  // Auto layout: the children as bars along the axis.
  autoLayout: (
    <>
      <rect x={2.5} y={3.5} width={3} height={7} rx={0.5} />
      <rect x={8.5} y={3.5} width={3} height={7} rx={0.5} />
    </>
  ),
  autoLayoutColumn: (
    <>
      <rect x={3.5} y={2.5} width={7} height={3} rx={0.5} />
      <rect x={3.5} y={8.5} width={7} height={3} rx={0.5} />
    </>
  ),
  box: <rect x={2.5} y={2.5} width={9} height={9} rx={1} />,
};

function KindIcon({ kind }: { kind: LayerKind }) {
  return (
    <svg
      className="cv-ed-kind"
      width={14}
      height={14}
      viewBox="0 0 14 14"
      aria-hidden="true"
      data-kind={kind}
      stroke="currentColor"
      fill="none"
    >
      {KIND_GLYPHS[kind]}
    </svg>
  );
}

const selectMode = (v: CanvasView) => v.mode;
const EMPTY_PICKED: readonly string[] = [];

function sameStrings(a: readonly string[], b: readonly string[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function applyMainNames(layers: Layer[], names: (id: string) => string | undefined): Layer[] {
  return layers.map((layer) => {
    const children = layer.children.length > 0 ? applyMainNames(layer.children, names) : [];
    if (layer.component?.role !== 'main') return { ...layer, children };
    const name = names(layer.component.id);
    return name
      ? { ...layer, label: name, detail: '', named: true, children }
      : { ...layer, children };
  });
}

export const LayerRows = memo(function LayerRows({ session, frame, query = '' }: SlotProps) {
  // Scope picked subscription to THIS frame only so picking inside Frame A never re-renders Frame B.
  const picked = useCanvasView(
    session,
    (v) => (v.picked && v.picked.frame === frame ? v.picked.elements : EMPTY_PICKED),
    sameStrings,
  );
  useCanvasView(session, selectMode);
  const rawLayers = useFrameLayers(session, frame);
  const components = useCanvasComponents(session);
  const edit = editOf(session);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [renaming, setRenaming] = useState<string>();
  const [drop, setDrop] = useState<{ id: string; place: 'before' | 'after' | 'into' } | null>(null);
  const anchor = useRef<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const all = useMemo(() => {
    if (!frame || rawLayers.length === 0) return [];
    const compNames = new Map(components.map((c) => [c.id, c.name]));
    // A deleted component's main keeps its marker, and its name (the engine still has it).
    const nameOf = (id: string) => {
      const known = compNames.get(id);
      if (known !== undefined) return known;
      try {
        return session.canvas.component(id).name;
      } catch {
        return undefined;
      }
    };
    return frontFirst(applyMainNames(fromEngine([...rawLayers]), nameOf));
  }, [frame, rawLayers, components, session]);
  const filtering = query.trim() !== '';
  const layers = useMemo(
    () => (filtering ? filterLayers(all, query) : all),
    [all, filtering, query],
  );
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

  // The picked row's ancestors show open; memoized so flatten() only runs when tree/open/primary changes.
  const shownOpen = useMemo(() => {
    const next = new Set(open);
    for (const id of primary ? (pathTo(layers, primary)?.slice(0, -1) ?? []) : []) next.add(id);
    return next;
  }, [layers, open, primary]);
  const rows = useMemo(
    () => (frame ? flatten(layers, shownOpen, filtering) : []),
    [frame, layers, shownOpen, filtering],
  );

  if (!frame) return null;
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
    // A main's layer shows its component's name: renaming it renames the component.
    if (layer.component?.role === 'main') {
      if (value)
        session.apply({ type: 'updateComponent', component: layer.component.id, name: value });
      return;
    }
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
      // ⌥↑ and ⌥↓ move the layer past the visible sibling row above or below it: up is forward
      // in the tree, as the rows are front first (CANVAS-EDIT-037).
      const siblings = rows.filter((r) => r.parent === row.parent && !r.layer.hidden);
      const at = siblings.findIndex((r) => r.layer.id === row.layer.id);
      const past = siblings[at + by];
      if (!past || row.layer.locked) return;
      session.apply({
        type: 'moveElements',
        frame,
        elements: [row.layer.id],
        to: { element: past.layer.id, place: by === 1 ? 'before' : 'after' },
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
    const start = { x: e.clientX, y: e.clientY };
    const moving = picked.includes(layer.id) ? [...picked] : [layer.id];
    let dragging = false;
    let target: Target = null;
    let marked: Element | null = null;
    const mark = (el: Element | null) => {
      if (marked === el) return;
      marked?.removeAttribute('data-element-drop');
      marked = el;
      marked?.setAttribute('data-element-drop', '');
    };
    const move = (m: PointerEvent) => {
      if (!dragging && Math.hypot(m.clientX - start.x, m.clientY - start.y) < 4) return;
      dragging = true;
      target = targetAt(m, moving);
      setDrop(target?.kind === 'row' && target.frame === frame ? target : null);
      mark(
        target?.kind === 'row' && target.frame !== frame
          ? (target.row ?? null)
          : target?.kind === 'frame'
            ? target.row
            : target?.kind === 'page'
              ? target.list
              : null,
      );
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDrop(null);
      mark(null);
      if (!dragging || !target) return;
      if (target.kind === 'page') void rowsOntoPage(session, frame, moving);
      else if (target.kind === 'frame') {
        const body = bodyOf(session.canvas, target.frame);
        if (body)
          void dropRows(session, frame, moving, {
            frame: target.frame,
            element: body,
            place: 'last',
          });
      } else
        void dropRows(session, frame, moving, {
          frame: target.frame,
          element: target.id,
          place: treePlace(target.place),
        });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  /** Where a row dragged to a point would go: a row of any frame, a frame row, or the root. */
  const targetAt = (m: PointerEvent, moving: readonly string[]): Target => {
    const under = elementAt(eventElement(m), m.clientX, m.clientY);
    const row = under?.closest<HTMLElement>('[data-element]');
    const owner = row?.closest<HTMLElement>('[data-layers-frame]')?.dataset['layersFrame'];
    if (row && owner) {
      const id = row.dataset['element'] ?? '';
      const over =
        owner === frame
          ? rows.find((r) => r.layer.id === id)?.layer
          : session.mirror.frameLayerMap(owner).get(id)?.layer;
      if (!over) return null;
      // Not into itself or a row inside it.
      const path = owner === frame ? (pathTo(all, id) ?? []) : [];
      if (moving.some((x) => path.includes(x))) return null;
      const r = row.getBoundingClientRect();
      const place = rowDrop(m.clientY - r.top, r.height, CONTAINERS.has(over.tag));
      return { kind: 'row', frame: owner, id, place, row };
    }
    const frameRow = under?.closest<HTMLElement>('[data-row]');
    const other = frameRow?.dataset['row'];
    if (frameRow && other)
      return other === frame ? null : { kind: 'frame', frame: other, row: frameRow };
    const panel = under?.closest<HTMLElement>('[role="tree"]');
    return panel ? { kind: 'page', list: panel } : null;
  };

  return (
    <div ref={list} role="none" className="cv-ed-layers" data-layers-frame={frame}>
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
            data-component={layer.component?.role}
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
            {layer.component?.role === 'main' || layer.component?.role === 'instance' ? (
              <span className="cv-ed-kind">
                <Icon
                  icon={layer.component.role === 'main' ? 'canvas:component' : 'canvas:instance'}
                  size={14}
                />
              </span>
            ) : (
              <KindIcon kind={layer.kind} />
            )}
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
});
