// Lookups every part of the runtime shares: element ids, locks, drawings.

export const ID = 'data-uo-id';
export const LOCKED = '[data-uo-locked]';
export const DRAWING = 'data-uo-drawing';
/** The attributes the runtime marks elements with (CANVAS-EDIT-001). */
export const RT_PREFIX = 'data-uo-rt-';

/**
 * Elements the runtime wrote into the stored form (a text commit's runs): they have no id until
 * the echo arrives, and a render matches them by position, not as script-made (CANVAS-EDIT-004).
 */
export const adopted = new WeakSet<Node>();

/** The element with this id: the first in tree order, as the engine's identity rules take it. */
export function byId(id: unknown): Element | null {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) return null;
  return document.querySelector(`[${ID}="${id}"]`);
}

/** Its id, when it is the element the id names (a script's copy carries the id too). */
export function idOf(element: Element): string | null {
  const id = element.getAttribute(ID);
  return id !== null && byId(id) === element ? id : null;
}

/** The element itself when it has an id, else its nearest ancestor that has one. */
export function stored(element: Element | null): Element | null {
  for (let at = element; at; at = at.parentElement) if (idOf(at) !== null) return at;
  return null;
}

export function isLocked(element: Element | null | undefined): boolean {
  return Boolean(element?.closest(LOCKED));
}

export function isRoot(element: Element | null | undefined): boolean {
  return element === document.documentElement || element === document.body;
}

/** A drawing other than a group (CANVAS-EDIT-006): a click inside it picks it whole. */
export function drawingAround(element: Element): Element | null {
  return element.closest(`[${DRAWING}]:not([${DRAWING}="group"])`);
}

export function isGroup(element: Element): boolean {
  return element.getAttribute(DRAWING) === 'group';
}

export function tagOf(element: Element): string {
  return element.localName;
}
