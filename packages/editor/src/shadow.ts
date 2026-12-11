// The page's DOM as an editor in a shadow root sees it (`<usual-office-workbook>`, layer 5): the
// selection, the focus, an event's target and what is under a point are all the editor's own
// there, where the document's answers stop at the shadow host. Outside a shadow root each answer
// is the document's, as before.

/** The document or shadow root `node` is in: where its tree's selection, focus and points are. */
export function treeOf(node: Node | null | undefined): Document | ShadowRoot {
  const root = node?.getRootNode();
  if (root instanceof ShadowRoot || root instanceof Document) return root;
  return node?.ownerDocument ?? document;
}

/**
 * The element that has the focus, inside any shadow roots: the document's `activeElement` is the
 * shadow host when the focus is in its tree.
 */
export function deepActiveElement(page: Document | ShadowRoot = document): Element | null {
  let active = page.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active;
}

/** Whether the focus is on `element`, in whichever tree it is. */
export function hasFocus(element: Element | null | undefined): boolean {
  return !!element && deepActiveElement(element.ownerDocument) === element;
}

/** Whether nothing has the focus: the page's body has it, or no element. */
export function focusIsNowhere(page: Document = document): boolean {
  const active = deepActiveElement(page);
  return !active || active === page.body;
}

/**
 * Where an event happened: its target inside any shadow roots. A listener on the page sees the
 * events of an editor in a shadow root as its host's (`event.target` is retargeted to it).
 */
export function eventTarget(event: Event): EventTarget | null {
  const path = event.composedPath();
  return path.length > 0 ? (path[0] ?? null) : event.target;
}

/** The element an event happened on, inside any shadow roots (a text node's parent). */
export function eventElement(event: Event): Element | null {
  const target = eventTarget(event);
  if (target instanceof Element) return target;
  return target instanceof Node ? target.parentElement : null;
}

/** Whether an event happened inside `node` (in its tree, or in a shadow root inside it). */
export function isEventIn(node: Node | null | undefined, event: Event): boolean {
  if (!node) return false;
  const target = eventTarget(event);
  if (target instanceof Node && node.contains(target)) return true;
  // An event from a shadow root inside `node` reaches it through its host.
  return event.composedPath().includes(node);
}

/**
 * Listens for `type` in the shadow root `node` is in, if it is in one, beside a listener on the
 * page, which does not hear every event of the shadow root's: one that is not composed (`scroll`)
 * stays in it, and one whose `relatedTarget` is in it too (`pointerover`, `focusin` from one of
 * its elements to another) is not the page's. Returns the undo (`options.signal` undoes it too).
 */
export function listenInShadow<E extends Event>(
  node: Node | null | undefined,
  type: string,
  listener: (event: E) => void,
  options?: AddEventListenerOptions | boolean,
): () => void {
  const root = node?.getRootNode();
  if (!(root instanceof ShadowRoot)) return () => {};
  const heard = listener as EventListener;
  root.addEventListener(type, heard, options);
  return () => root.removeEventListener(type, heard, options);
}

type ShadowSelection = ShadowRoot & { getSelection?: () => Selection | null };
type Composed = Selection & {
  getComposedRanges?: (options: { shadowRoots: ShadowRoot[] }) => StaticRange[];
  direction?: string;
};

/**
 * The selection as `node`'s tree has it. The document's selection names the shadow host in place
 * of the nodes inside a shadow root (Chromium), so in one this is the shadow root's own
 * (`ShadowRoot.getSelection`), or else the document's read through `getComposedRanges`.
 * Changing it (`setBaseAndExtent`, `addRange`, `removeAllRanges`) changes the document's.
 */
export function selectionIn(node: Node | null | undefined): Selection | null {
  const root = node?.getRootNode();
  const page = node?.ownerDocument ?? document;
  if (!(root instanceof ShadowRoot)) return page.getSelection();
  const own = (root as ShadowSelection).getSelection?.();
  if (own) return own;
  const selection = page.getSelection() as Composed | null;
  if (!selection?.getComposedRanges) return selection;
  return composed(selection, root);
}

/**
 * The document's selection, its ends read inside `root` (`getComposedRanges`) each time they are
 * asked for, so that they follow its changes (`modify`, `collapse`).
 */
function composed(selection: Composed, root: ShadowRoot): Selection {
  const ends = () => {
    if (selection.rangeCount === 0) return undefined;
    const [range] = selection.getComposedRanges?.({ shadowRoots: [root] }) ?? [];
    if (!range) return undefined;
    const start = [range.startContainer, range.startOffset] as const;
    const end = [range.endContainer, range.endOffset] as const;
    const backward = selection.direction === 'backward';
    return { range, anchor: backward ? end : start, focus: backward ? start : end };
  };
  const live = () => {
    const at = ends();
    if (!at) throw new RangeError('Nothing is selected.');
    const made = new Range();
    made.setStart(at.range.startContainer, at.range.startOffset);
    made.setEnd(at.range.endContainer, at.range.endOffset);
    return made;
  };
  const own: Partial<Record<keyof Selection, () => unknown>> = {
    anchorNode: () => ends()?.anchor[0] ?? null,
    anchorOffset: () => ends()?.anchor[1] ?? 0,
    focusNode: () => ends()?.focus[0] ?? null,
    focusOffset: () => ends()?.focus[1] ?? 0,
    isCollapsed: () => ends()?.range.collapsed ?? true,
    getRangeAt: () => (index: number) => {
      if (index !== 0) throw new RangeError('The selection has one range.');
      return live();
    },
    toString: () => () => (ends() ? live().toString() : ''),
  };
  return new Proxy(selection, {
    get(target, key) {
      const read = own[key as keyof Selection];
      if (read) return read();
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

/** The element with `id` in `node`'s tree: the page's `getElementById` does not look inside a
 * shadow root. */
export function byId(node: Node | null | undefined, id: string): HTMLElement | null {
  return treeOf(node).getElementById(id);
}

/** The topmost element at a point of the viewport, inside `node`'s tree. */
export function elementAt(node: Node | null | undefined, x: number, y: number): Element | null {
  return treeOf(node).elementFromPoint(x, y);
}

/** The elements at a point of the viewport, topmost first, inside `node`'s tree. */
export function elementsAt(node: Node | null | undefined, x: number, y: number): Element[] {
  return treeOf(node).elementsFromPoint(x, y);
}

type CaretOptions = { shadowRoots?: ShadowRoot[] };
type Carets = Document & {
  caretPositionFromPoint?: (x: number, y: number, options?: CaretOptions) => CaretPosition | null;
  caretRangeFromPoint?: (x: number, y: number) => Range | null;
};

/**
 * Where a caret at a point of the viewport goes, inside `node`'s tree (in a shadow root the
 * document's answer is its host, unless the shadow root is named): the first of the browser's
 * answers inside `within`, when given.
 */
export function caretAt(
  node: Node | null | undefined,
  x: number,
  y: number,
  within?: Node,
): { node: Node; offset: number } | undefined {
  const page = (node?.ownerDocument ?? document) as Carets;
  const root = node?.getRootNode();
  const options = root instanceof ShadowRoot ? { shadowRoots: [root] } : undefined;
  const fits = (at: Node) => !within || within.contains(at);
  const position = page.caretPositionFromPoint?.(x, y, options);
  if (position && fits(position.offsetNode))
    return { node: position.offsetNode, offset: position.offset };
  const range = page.caretRangeFromPoint?.(x, y);
  if (range && fits(range.startContainer))
    return { node: range.startContainer, offset: range.startOffset };
  return undefined;
}

/**
 * Where an editor's floating parts (menus, cards, players) go: the shadow root `node` is in, so
 * its stylesheet applies to them, or else the page's body.
 */
export function portalRoot(node: Node | null | undefined): Element | DocumentFragment {
  const root = node?.getRootNode();
  if (root instanceof ShadowRoot) return root;
  return (node?.ownerDocument ?? document).body;
}
