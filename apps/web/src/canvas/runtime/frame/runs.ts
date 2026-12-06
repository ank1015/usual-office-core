// Text runs: the text nodes of an element, and the element each takes its style from.

import { editing } from './state.ts';

const SKIP = new Set(['script', 'style', 'noscript', 'template', 'textarea', 'title']);

/** The text nodes inside an element with something other than white space, in tree order. */
export function textNodes(element: Element, range: Range | null = null, limit = 500): Text[] {
  const out: Text[] = [];
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent || SKIP.has(parent.localName)) return NodeFilter.FILTER_REJECT;
      if (!/\S/.test(node.nodeValue ?? '')) return NodeFilter.FILTER_SKIP;
      if (range && !range.intersectsNode(node)) return NodeFilter.FILTER_SKIP;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  for (let node = walker.nextNode(); node && out.length < limit; node = walker.nextNode())
    out.push(node as Text);
  return out;
}

/** The selection inside the element being edited, when it is not collapsed. */
export function selectedRange(element: Element): Range | null {
  if (editing !== element) return null;
  const selection = document.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  return element.contains(range.commonAncestorContainer) ? range : null;
}

/** The elements the runs take their style from: the selected runs while editing, else all. */
export function runElements(element: Element): Element[] {
  const range = selectedRange(element);
  const nodes = textNodes(element, range);
  const out: Element[] = [];
  for (const node of nodes) {
    const parent = node.parentElement;
    if (parent && !out.includes(parent)) out.push(parent);
  }
  return out;
}

/** The first text run's element, or the element itself. */
export function firstRun(element: Element): Element {
  return runElements(element)[0] ?? element;
}

/** Whether the element has text of its own (not only in children). */
export function hasOwnText(element: Element): boolean {
  for (let n = element.firstChild; n; n = n.nextSibling) {
    if (n.nodeType === Node.TEXT_NODE && /\S/.test(n.nodeValue ?? '')) return true;
  }
  return false;
}

/**
 * The lines a run is drawn with: decoration is painted across descendants, so every line from
 * the run up to the layer counts.
 */
export function runDecoration(run: Element, layer: Element): string {
  const lines: string[] = [];
  for (let at: Element | null = run; at; at = at === layer ? null : at.parentElement) {
    for (const line of getComputedStyle(at).textDecorationLine.split(/\s+/)) {
      if (line && line !== 'none' && !lines.includes(line)) lines.push(line);
    }
  }
  return lines.length > 0 ? lines.join(' ') : 'none';
}
