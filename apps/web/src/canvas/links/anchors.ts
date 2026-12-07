// Copy Link on an element (CANVAS-LINK-008): its anchor, made as an undoable step when it has
// none (a hidden `_RefN`), and on the clipboard the reference, the address that opens the tab at
// the element (`?at=<anchor>`), and the element as Copy gives it.

import type { LinkState, LinkValue } from '@usual-office/core';

import { linkMime } from '../../dataLinks/clipboard.ts';
import { type CanvasPlace, resolver } from '../../dataLinks/resolver.ts';
import { showToast } from '../../editor/toast.tsx';
import { hrefOf, parseRoute } from '../../route.ts';
import type { CanvasSession } from '../session.ts';
import { newId } from '../stage/frames.ts';

/** Text as a double-quoted attribute value. */
export function escapeAttribute(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

/** The element's anchor, made when it has none. Throws when the canvas cannot be changed. */
export function elementAnchor(session: CanvasSession, place: CanvasPlace) {
  const has = (a: { frame: string; element: string }) =>
    a.frame === place.frame && a.element === place.element;
  const found = session.canvas.anchors().find(has);
  if (found) return found;
  const id = newId('an');
  session.applyOrThrow({ type: 'addAnchor', id, frame: place.frame, element: place.element });
  const made = session.canvas.anchors().find((a) => a.id === id);
  if (!made) throw new Error("The element couldn't be linked.");
  return made;
}

/** The canvas tab shown in this page, from its address. */
export function shownTab(): string | undefined {
  const route = parseRoute(window.location.hash);
  return route.page === 'doc' ? route.id : undefined;
}

/** Copy Link on the picked element. */
export async function copyElementLink(session: CanvasSession, place: CanvasPlace): Promise<void> {
  const tab = shownTab();
  if (!tab) return;
  const made = resolver.anchor(tab, place).then((link) => {
    const anchor = 'anchor' in link.at ? link.at.anchor : '';
    let cached: LinkValue | undefined;
    try {
      const value = session.canvas.linkValue(anchor);
      // A picture's bytes stay out of the clipboard's text; pasting resolves them.
      if (value.type !== 'picture') cached = value as LinkValue;
    } catch {
      cached = undefined;
    }
    const state: LinkState = { link, ...(cached && { cached }), checked: Date.now() };
    // Written as text, never parsed in the app's document: frame source keeps its `on*`
    // attributes, which would run here.
    const source = session.canvas.elementHtml(place.frame, place.element, { form: 'source' });
    const wrapped = `<div data-usual-office-link="${escapeAttribute(JSON.stringify(state))}">${source}</div>`;
    const url = new URL(window.location.href);
    url.hash = hrefOf({ page: 'doc', book: link.file, id: tab, at: anchor });
    return {
      link,
      html: `<meta name="uo-clipboard" content="elements">${wrapped}`,
      url: url.href,
    };
  });
  const item: Record<string, Promise<Blob>> = {
    'text/plain': made.then((b) => new Blob([b.url], { type: 'text/plain' })),
    'text/html': made.then((b) => new Blob([b.html], { type: 'text/html' })),
  };
  if (ClipboardItem.supports?.('web ' + linkMime))
    item['web ' + linkMime] = made.then(
      (b) => new Blob([JSON.stringify(b.link)], { type: linkMime }),
    );
  try {
    await navigator.clipboard.write([new ClipboardItem(item)]);
  } catch {
    try {
      await made;
    } catch (e) {
      showToast(e instanceof Error ? e.message : "The link couldn't be copied.");
      return;
    }
    showToast("The link couldn't be copied.");
  }
}
