// The Assets tab and the component commands without the drawing (CANVAS-COMP-034, -035): where
// a card places an instance, the name Create Component gives, the library sections, and the
// batches each applies (each one undo step).

import type { CatalogEntry, Canvas, Op } from '@usual-office/core/canvas';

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
  | { kind: 'frame'; frame: string }
  | { kind: 'new'; page: string; at: Point };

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

/** The batch that places an instance of `component` (named `name`) at a target. */
export function placeOps(
  component: string,
  name: string,
  target: PlaceTarget,
  frameId: string,
): Op[] {
  if (target.kind === 'after')
    return [
      {
        type: 'insertInstance',
        frame: target.frame,
        component,
        to: { element: target.element, place: 'after' },
      },
    ];
  if (target.kind === 'frame') return [{ type: 'insertInstance', frame: target.frame, component }];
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
): Op[] {
  return [
    { type: 'useLibraryComponent', library, component },
    ...placeOps(component, name, target, frameId),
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

/** The element's own name: `data-name`, else its first class, else its tag. */
export function elementStem(element: {
  tag: string;
  attributes: { name: string; value: string }[];
}) {
  const attr = (n: string) => element.attributes.find((a) => a.name === n)?.value.trim();
  const named = attr('data-name');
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
