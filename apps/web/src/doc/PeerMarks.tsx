// Where the others are in the document (DOCS-LIVE-002, decision 0018): each one's caret in
// their colour, their name over it as the pointer is (and for a moment after they move), and
// their selection shaded in their colour. A picture of where they are, kept out of the
// accessibility tree as the grid's marks are: a screen reader would read it out at every move.
//
// Drawn straight into its layer once the text is laid out, as where each one is is read from
// where the browser put the text.

import { type RefObject, useLayoutEffect, useRef } from 'react';

import type { Present } from '../sync/peers.ts';
import { useEditor } from '../sheet/editor.tsx';
import { peerColor, shortName, usePeers } from '../sheet/presence/presence.tsx';
import { boxesOf, piecesById } from './dom.ts';
import type { DocIndex } from './model.ts';

function placeBox(element: HTMLElement, r: DOMRect, origin: DOMRect, scale: number) {
  element.style.left = `${(r.left - origin.left) / scale}px`;
  element.style.top = `${(r.top - origin.top) / scale}px`;
  element.style.height = `${r.height / scale}px`;
}

/** One person's marks, in `layer`. */
function drawPeer(
  layer: HTMLElement,
  peer: Present,
  pieces: Map<string, HTMLElement[]>,
  index: DocIndex,
  origin: DOMRect,
  scale: number,
) {
  const text = peer.presence.text;
  if (text === undefined) return;
  if (!index.has(text.anchor.paragraph) || !index.has(text.focus.paragraph)) return;
  const anchor = index.clamp(text.anchor);
  const focus = index.clamp(text.focus);
  const { start, end } = index.ordered({ anchor, focus });
  const mark = document.createElement('div');
  mark.className = 'doc-peer';
  if (peer.idle) mark.dataset['idle'] = 'true';
  mark.style.setProperty('--peer', peerColor(peer.author, peer.brand));
  if (start.paragraph !== end.paragraph || start.at !== end.at) {
    for (const r of boxesOf(pieces, start, end, scale)) {
      const shade = document.createElement('div');
      shade.className = 'doc-peer-selection';
      placeBox(shade, r, origin, scale);
      shade.style.width = `${r.width / scale}px`;
      mark.append(shade);
    }
  }
  const caret = boxesOf(pieces, focus, focus, scale)[0];
  if (caret !== undefined) {
    const line = document.createElement('div');
    line.className = 'doc-peer-caret';
    placeBox(line, caret, origin, scale);
    const name = document.createElement('span');
    name.className = 'doc-peer-name';
    if (peer.tag) name.dataset['shown'] = 'true';
    name.textContent = shortName(peer.author);
    line.append(name);
    mark.append(line);
  }
  layer.append(mark);
}

export function PeerMarks({
  root,
  index,
  layout,
  scale,
}: {
  root: RefObject<HTMLDivElement | null>;
  index: DocIndex;
  /** Where the text is moves as it is laid out: each layout draws them again. */
  layout: unknown;
  scale: number;
}) {
  const { sheet } = useEditor();
  const peers = usePeers();
  const layer = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const element = root.current;
    const over = layer.current;
    if (element === null || over === null || layout === undefined) return;
    const origin = over.getBoundingClientRect();
    const pieces = piecesById(element);
    over.replaceChildren();
    for (const peer of peers) {
      if (peer.presence.sheet === sheet) drawPeer(over, peer, pieces, index, origin, scale);
    }
  }, [peers, sheet, index, layout, scale, root]);

  return <div ref={layer} className="doc-peers" aria-hidden="true" />;
}
