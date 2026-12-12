// A vector layer paints with SVG's fill and stroke, written on its shapes (CANVAS-EDIT-017).

const SHAPE = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon']);
const SKIP = new Set([
  'defs',
  'clippath',
  'mask',
  'symbol',
  'pattern',
  'marker',
  'lineargradient',
  'radialgradient',
  'filter',
  'foreignobject',
  'text',
]);
const SVG_NS = 'http://www.w3.org/2000/svg';

/** True for `svg`, `g` and SVG shapes. */
export function isVector(element: Element): boolean {
  if (element.namespaceURI !== SVG_NS) return false;
  const tag = element.localName;
  return tag === 'svg' || tag === 'g' || SHAPE.has(tag);
}

/** The shapes a vector's paint goes on: itself, or those inside it outside defs and the like. */
export function vectorShapes(element: Element): SVGElement[] {
  if (!isVector(element)) return [];
  if (SHAPE.has(element.localName)) return [element as SVGElement];
  const shapes: SVGElement[] = [];
  const walk = (node: Element) => {
    for (let c = node.firstElementChild; c; c = c.nextElementSibling) {
      const name = c.localName.toLowerCase();
      if (SHAPE.has(c.localName)) shapes.push(c as SVGElement);
      else if (!SKIP.has(name) && !c.hasAttribute('data-uo-defs')) walk(c);
    }
  };
  walk(element);
  return shapes;
}
