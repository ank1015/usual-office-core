// The Assets tab and the component commands without the drawing (CANVAS-COMP-034, -035): where
// a card places an instance, the name Create Component gives, the library sections, and the
// batches each applies (each one undo step).

import type { CatalogEntry, Canvas, Op, UsageRead } from '@usual-office/core/canvas';

import type { CanvasMirror } from '../mirror.ts';

export const LOCKED = 'That layer is locked.';
export const EMPTY = 'No components yet. Right-click any element and choose Create component.';
export const DELETE_CONFIRM =
  'Nothing changes in your designs: its instances keep their look and stop following it, and the main stays as an element. You can restore it from any of its instances.';

/** The size of a frame made to hold a placed instance. */
// spec: CANVAS-COMP-034 does not size the new frame; this is the preview sheet's width.
export const NEW_FRAME = { width: 720, height: 480 };

type Point = { x: number; y: number };

/** Where a card lands: the editor's selection, or a drop. */
export type PlaceTarget =
  | { kind: 'after'; frame: string; element: string }
  | {
      kind: 'frame';
      frame: string;
      /** A drop's point in the frame: an out-of-flow instance is centred on it. */
      at?: Point;
      /** A drop's place in the flow; the end of the frame without it. */
      to?: { element: string; place: 'before' | 'after' | 'last' };
    }
  | { kind: 'new'; page: string; at: Point };

/** The `style` attribute of a template's root element. */
export function rootStyle(template: string): string | undefined {
  const tag =
    /^\s*<[a-z][^\s/>]*((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*\/?>/i.exec(
      template,
    );
  if (!tag) return undefined;
  for (const a of (tag[1] ?? '').matchAll(
    /\s+([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,
  ))
    if (a[1]?.toLowerCase() === 'style') return a[2] ?? a[3] ?? a[4] ?? '';
  return undefined;
}

/** A px value of an inline style, or undefined. */
function px(style: string, name: string): number | undefined {
  const m = new RegExp(`(^|;)\\s*${name}\\s*:\\s*(-?[\\d.]+)px`, 'i').exec(style);
  return m ? Number(m[2]) : undefined;
}

/**
 * Where an instance whose root is out of flow (`position: absolute` or `fixed` inline, as a
 * drawn shape's is) goes when dropped at `at`: centred on it. Undefined for a root in flow.
 */
export function droppedAt(
  style: string | undefined,
  at: Point,
): { left: string; top: string } | undefined {
  if (!style || !/(^|;)\s*position\s*:\s*(absolute|fixed)\b/i.test(style)) return undefined;
  const width = px(style, 'width') ?? 0;
  const height = px(style, 'height') ?? 0;
  return {
    left: `${Math.round(at.x - width / 2)}px`,
    top: `${Math.round(at.y - height / 2)}px`,
  };
}

/**
 * Where a drop on an element `hit` in flow goes: before or after it, by which half of it the
 * pointer is in along `vertical` (else across), or at the end of it when it is a container.
 */
export function flowPlace(
  hit: { id: string; rect: { x: number; y: number; width: number; height: number } },
  at: Point,
  container: boolean,
  horizontal = false,
): { element: string; place: 'before' | 'after' | 'last' } {
  if (container) return { element: hit.id, place: 'last' };
  const mid = horizontal ? hit.rect.x + hit.rect.width / 2 : hit.rect.y + hit.rect.height / 2;
  return { element: hit.id, place: (horizontal ? at.x : at.y) < mid ? 'before' : 'after' };
}

/**
 * Where a click places an instance: after the picked element, else at the end of the selected
 * frame, else in a new frame centred at `center`.
 */
export function clickTarget(
  view: {
    page: string;
    selection: readonly string[];
    picked: { frame: string; elements: readonly string[] } | null;
  },
  center: Point,
): PlaceTarget {
  const element = view.picked?.elements.at(-1);
  if (view.picked && element !== undefined)
    return { kind: 'after', frame: view.picked.frame, element };
  if (view.selection.length === 1) return { kind: 'frame', frame: view.selection[0] as string };
  return {
    kind: 'new',
    page: view.page,
    at: { x: center.x - NEW_FRAME.width / 2, y: center.y - NEW_FRAME.height / 2 },
  };
}

/** Why a target takes nothing: a locked frame or element. */
export function lockedTarget(canvas: Canvas, target: PlaceTarget): boolean {
  if (target.kind === 'new') return false;
  try {
    if (canvas.frame(target.frame).locked) return true;
    return target.kind === 'after' && canvas.element(target.frame, target.element).locked;
  } catch {
    return false;
  }
}

/** The gap between an element placed out of flow and the copy placed beside it, in px. */
export const BESIDE_GAP = 40;

/**
 * Where an instance placed after an element out of flow (`position: absolute` or `fixed` with
 * `left` and `width` in px, as a drawn shape is) goes so that it does not cover it: to its
 * right, `BESIDE_GAP` px away. Undefined for an element in flow, which the instance follows.
 */
export function besideLeft(style: string | undefined): string | undefined {
  if (!style || !/(^|;)\s*position\s*:\s*(absolute|fixed)\b/i.test(style)) return undefined;
  const left = px(style, 'left');
  const width = px(style, 'width');
  if (left === undefined || width === undefined) return undefined;
  return `${Math.round(left + width + BESIDE_GAP)}px`;
}

/** The batch that places an instance of `component` (named `name`) at a target. */
export function placeOps(
  component: string,
  name: string,
  target: PlaceTarget,
  frameId: string,
  canvas?: Canvas,
  /** The component's template: a drop centres an out-of-flow root on the pointer. */
  template?: string,
): Op[] {
  if (target.kind === 'after') {
    const style = canvas
      ?.element(target.frame, target.element)
      .attributes.find((a) => a.name === 'style')?.value;
    const left = besideLeft(style);
    return [
      {
        type: 'insertInstance',
        frame: target.frame,
        component,
        to: { element: target.element, place: 'after' },
      },
      // The new instance's root is the batch's first new element.
      ...(left
        ? [{ type: 'setStyle', frame: target.frame, element: { new: 0 }, styles: { left } } as Op]
        : []),
    ];
  }
  if (target.kind === 'frame') {
    const spot =
      target.at && droppedAt(template === undefined ? undefined : rootStyle(template), target.at);
    if (spot)
      return [
        { type: 'insertInstance', frame: target.frame, component },
        { type: 'setStyle', frame: target.frame, element: { new: 0 }, styles: spot } as Op,
      ];
    return [
      {
        type: 'insertInstance',
        frame: target.frame,
        component,
        ...(target.to && { to: target.to }),
      },
    ];
  }
  return [
    {
      type: 'addFrame',
      id: frameId,
      page: target.page,
      name,
      x: Math.round(target.at.x),
      y: Math.round(target.at.y),
      ...NEW_FRAME,
    },
    { type: 'insertInstance', frame: frameId, component },
  ];
}

/** A library card on drop: adopted, then placed, in one batch. */
export function adoptAndPlaceOps(
  library: string,
  component: string,
  name: string,
  target: PlaceTarget,
  frameId: string,
  canvas?: Canvas,
  template?: string,
): Op[] {
  return [
    { type: 'useLibraryComponent', library, component },
    ...placeOps(component, name, target, frameId, canvas, template),
  ];
}

// --- Names (CANVAS-COMP-035) ---------------------------------------------------------------

/** `price-card` → `Price Card`. */
export function titleCase(text: string): string {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toLocaleUpperCase() + w.slice(1))
    .join(' ');
}

/**
 * The element's own name: `data-name`, else its layer name (`data-uo-name`, a drawn shape's
 * "Rectangle"), else its first class, else its tag.
 */
export function elementStem(element: {
  tag: string;
  attributes: { name: string; value: string }[];
}) {
  const attr = (n: string) => element.attributes.find((a) => a.name === n)?.value.trim();
  const named = attr('data-name') || attr('data-uo-name');
  if (named) return named;
  const first = attr('class')?.split(/\s+/).find(Boolean);
  return first ?? element.tag;
}

/** Create Component's name: the stem in title case, `" 2"`, `" 3"` … when taken. */
export function componentName(stem: string, taken: Iterable<string>): string {
  const names = new Set([...taken].map((n) => n.toLocaleLowerCase()));
  const base = titleCase(stem) || 'Component';
  if (!names.has(base.toLocaleLowerCase())) return base;
  for (let n = 2; ; n++) if (!names.has(`${base} ${n}`.toLocaleLowerCase())) return `${base} ${n}`;
}

/** The name Make a Prop / Make a Slot gives: `data-name`, else its last class, else its tag. */
export function propStem(element: { tag: string; attributes: { name: string; value: string }[] }) {
  const attr = (n: string) => element.attributes.find((a) => a.name === n)?.value.trim();
  const named = attr('data-name');
  if (named) return named;
  const last = attr('class')?.split(/\s+/).filter(Boolean).at(-1);
  return last ?? element.tag;
}

// --- The tab's sections ----------------------------------------------------------------------

/** Cards matching a search: by name or description, case ignored. */
export function matching<T extends { name: string; description?: string }>(
  cards: readonly T[],
  query: string,
): T[] {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return [...cards];
  return cards.filter(
    (c) =>
      c.name.toLocaleLowerCase().includes(q) ||
      (c.description ?? '').toLocaleLowerCase().includes(q),
  );
}

/** This tab's active components, by name. */
export function ownCards(canvas: Canvas): CatalogEntry[] {
  return canvas
    .components({ status: 'active' })
    .toSorted((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

/** Whether a component came from a library (wears the book mark). */
export const linked = (entry: CatalogEntry) => entry.source?.kind === 'library';

/** "N unpublished changes": own components new or changed since the last publish. */
export function unpublishedCount(canvas: Canvas): number {
  try {
    return canvas.publishPreview().filter((p) => p.change === 'new' || p.change === 'changed')
      .length;
  } catch {
    return 0;
  }
}

// --- The design panel's component section (CANVAS-COMP-035) --------------------------------

/** What the picked element is part of: an instance (the nearest wins), else a main. */
export type ComponentContext =
  | {
      kind: 'instance';
      frame: string;
      /** The instance's root element. */
      root: string;
      component: string;
      /** The picked element, and its part key when the template gave it one. */
      element: string;
      part: string | undefined;
      props: Record<string, string>;
      /** The part keys it overrides. */
      overridden: string[];
    }
  | { kind: 'main'; frame: string; root: string; component: string; element: string };

function attributesOf(canvas: Canvas, frame: string, element: string) {
  try {
    return canvas.element(frame, element).attributes;
  } catch {
    return [];
  }
}

function instancesOf(canvas: Canvas, frame: string) {
  try {
    return canvas.instances(frame);
  } catch {
    return [];
  }
}

/** The component the picked element is in, walking up from it: an instance over a main. */
export function componentContext(
  canvas: Canvas,
  frame: string,
  element: string,
  mirror?: CanvasMirror,
): ComponentContext | undefined {
  if (mirror) {
    const layers = mirror.frameLayerMap(frame);
    let cur: string | null = element;
    let main: ComponentContext | undefined;
    while (cur !== null) {
      const node = layers.get(cur);
      if (!node) break;
      const comp = node.layer.component;
      if (comp?.role === 'instance') {
        const usage: UsageRead | undefined = mirror
          .frameInstances(frame)
          .find((u) => u.instance === cur);
        const part = attributesOf(canvas, frame, element).find(
          (a) => a.name === 'data-uo-part',
        )?.value;
        return {
          kind: 'instance',
          frame,
          root: cur,
          component: comp.id,
          element,
          part,
          props: usage?.props ?? {},
          overridden: usage?.overriddenParts ?? [],
        };
      }
      if (comp?.role === 'main' && !main) {
        main = { kind: 'main', frame, root: cur, component: comp.id, element };
      }
      cur = node.parent;
    }
    if (main || layers.has(element)) return main;
  }
  let chain: string[];
  try {
    const ancestors = canvas.ancestors(frame, element).map((a) => a.id);
    // Nearest first, whichever order the read gives.
    chain = [
      element,
      ...(ancestors[0] === canvas.element(frame, element).parent
        ? ancestors
        : ancestors.toReversed()),
    ];
  } catch {
    return undefined;
  }
  const part = attributesOf(canvas, frame, element).find((a) => a.name === 'data-uo-part')?.value;
  let main: ComponentContext | undefined;
  for (const id of chain) {
    const attrs = attributesOf(canvas, frame, id);
    const get = (name: string) => attrs.find((a) => a.name === name)?.value;
    const instance = get('data-uo-instance');
    if (instance) {
      const usage = instancesOf(canvas, frame).find((u) => u.instance === id);
      return {
        kind: 'instance',
        frame,
        root: id,
        component: instance,
        element,
        part,
        props: usage?.props ?? {},
        overridden: usage?.overriddenParts ?? [],
      };
    }
    const component = get('data-uo-component');
    if (component && !main) main = { kind: 'main', frame, root: id, component, element };
  }
  return main;
}

/** A label as a prop name (CANVAS-COMP-004 `toPropName`). */
export function toPropName(label: string): string {
  const name = label
    .toLocaleLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^[^a-z]+/, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  return name || 'value';
}

const RESERVED = new Set(['component', 'id', 'class', 'style', 'overrides', 'slot']);

/** Make a Prop's or Make a Slot's name for an element: free of the reserved ones. */
export function bindingName(element: {
  tag: string;
  attributes: { name: string; value: string }[];
}): string {
  const name = toPropName(propStem(element));
  return RESERVED.has(name) || name.startsWith('data-uo-') ? `${name}-value` : name;
}
