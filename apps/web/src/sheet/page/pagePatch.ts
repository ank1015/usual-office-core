// What changed between two versions of a page's HTML, as changes its running frame makes in place
// (decision 0022): when only the attributes of elements with IDs and the text of those that hold
// no elements changed. Anything else (an element added, a script or style changed) and the page
// is started again.

export type ElementPatch = {
  id: string;
  /** All its attributes but its ID, as they are now. */
  attributes: Record<string, string>;
  /** Its text, for one that holds no elements. */
  text?: string;
};

const ID = 'data-uid';

function parse(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

/** The document with what changes in place taken out. */
function skeleton(document: Document): string {
  const root = document.documentElement.cloneNode(true) as HTMLElement;
  for (const element of root.querySelectorAll(`[${ID}]`)) {
    for (const name of element.getAttributeNames()) {
      if (name !== ID) element.removeAttribute(name);
    }
    if (element.children.length === 0) element.textContent = '';
  }
  return root.outerHTML;
}

function attributesOf(element: Element): Record<string, string> {
  const out: Record<string, string> = {};
  for (const attribute of element.attributes) {
    if (attribute.name !== ID) out[attribute.name] = attribute.value;
  }
  return out;
}

const same = (a: Record<string, string>, b: Record<string, string>) =>
  Object.keys(a).length === Object.keys(b).length &&
  Object.entries(a).every(([name, value]) => b[name] === value);

/** The changes that make `before` `after` in place, or `undefined` when it must start again. */
export function patchesBetween(before: string, after: string): ElementPatch[] | undefined {
  if (before === after) return [];
  const [was, now] = [parse(before), parse(after)];
  if (skeleton(was) !== skeleton(now)) return undefined;
  const old = new Map<string, Element>();
  for (const element of was.querySelectorAll(`[${ID}]`)) {
    old.set(element.getAttribute(ID) ?? '', element);
  }
  const patches: ElementPatch[] = [];
  for (const element of now.querySelectorAll(`[${ID}]`)) {
    const id = element.getAttribute(ID) ?? '';
    const had = old.get(id);
    if (had === undefined) return undefined;
    const attributes = attributesOf(element);
    const textChanged = element.children.length === 0 && element.textContent !== had.textContent;
    if (!same(attributes, attributesOf(had)) || textChanged) {
      patches.push({
        id,
        attributes,
        ...(element.children.length === 0 ? { text: element.textContent } : {}),
      });
    }
  }
  return patches;
}
