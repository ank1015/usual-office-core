// A document's part in presence (presence/presence.ts): its selection published as the person
// moves, and everyone else's caret and selection drawn over its text, each in their colour with
// their name. The marks are elements over the text, not in it: the browser's text, selection
// and undo are untouched.

import { memo, type RefObject, useEffect, useLayoutEffect, useRef } from 'react';

import type { EditorInstance } from '../host.tsx';
import '../presence/presence.css';
import { type PeerOf, usePeersOn } from '../presence/presence.ts';
import { publishSelection, withdrawSelection } from '../selection.ts';
import { boxesOf, piecesById } from './dom.ts';
import type { DocState } from './docState.ts';
import { type DocIndex, type DocSelection, lengthOf, textOf } from './model.ts';

/** Past it, the text selected is not sent whole: a selection of a whole book is not presence. */
const MOST_TEXT = 10_000;

/** The text a selection takes in, its paragraphs one a line. */
export function selectedText(index: DocIndex, selection: DocSelection): string {
  const { anchor, focus } = selection;
  if (!index.has(anchor.paragraph) || !index.has(focus.paragraph)) return '';
  if (anchor.paragraph === focus.paragraph && anchor.at === focus.at && !selection.cells) return '';
  let text = '';
  for (const { paragraph, from, to } of index.pieces(selection)) {
    if (text.length > MOST_TEXT) break;
    const own = textOf(paragraph);
    text += (text === '' ? '' : '\n') + own.slice(from, Math.min(to, lengthOf(paragraph)));
  }
  return text.length > MOST_TEXT ? text.slice(0, MOST_TEXT) : text;
}

/** Publishes the document's selection into its editor's store while the document is shown. */
export function useDocSelection(docState: DocState, editor: EditorInstance, documentId: string) {
  useEffect(() => {
    let selection: DocSelection | undefined;
    let index: DocIndex | undefined;
    let shown: string | undefined;
    const tell = () => {
      const view = docState.view();
      // Another document is being opened: its own editor tells its selection.
      if (view.documentId !== documentId) return;
      if (view.selection === selection && view.index === index && shown === documentId) return;
      selection = view.selection;
      index = view.index;
      shown = documentId;
      if (!selection || !index) {
        publishSelection(editor, undefined);
        return;
      }
      publishSelection(editor, {
        kind: 'doc',
        tab: documentId,
        anchor: { paragraph: selection.anchor.paragraph, at: selection.anchor.at },
        focus: { paragraph: selection.focus.paragraph, at: selection.focus.at },
        text: selectedText(index, selection),
      });
    };
    tell();
    const stop = docState.subscribe(tell);
    return () => {
      stop();
      withdrawSelection(editor, documentId);
    };
  }, [docState, editor, documentId]);
}

type Box = { left: number; top: number; width: number; height: number };
type Drawn = { peer: PeerOf<'doc'>; highlight: Box[]; caret: Box | undefined };

/** Where a peer's selection and caret are, in the content's own (unzoomed) pixels. */
function place(
  content: HTMLElement,
  pieces: ReadonlyMap<string, HTMLElement[]>,
  peer: PeerOf<'doc'>,
  scale: number,
): Drawn | undefined {
  const { anchor, focus } = peer.selection;
  if (!pieces.has(anchor.paragraph) || !pieces.has(focus.paragraph)) return undefined;
  const frame = content.getBoundingClientRect();
  const local = (r: DOMRect): Box => ({
    left: (r.left - frame.left) / scale,
    top: (r.top - frame.top) / scale,
    width: r.width / scale,
    height: r.height / scale,
  });
  // The ends in the document's order: a range runs forwards.
  const pieceOrder = [...pieces.keys()];
  const before =
    anchor.paragraph === focus.paragraph
      ? anchor.at <= focus.at
      : pieceOrder.indexOf(anchor.paragraph) <= pieceOrder.indexOf(focus.paragraph);
  const [from, to] = before ? [anchor, focus] : [focus, anchor];
  const collapsed = from.paragraph === to.paragraph && from.at === to.at;
  try {
    const highlight = collapsed ? [] : boxesOf(pieces, from, to, scale).map(local);
    const caretBox = boxesOf(pieces, focus, focus, scale)[0];
    const caret = caretBox && local(caretBox);
    if (!caret && highlight.length === 0) return undefined;
    return { peer, highlight, caret };
  } catch {
    // A place past its paragraph's text (the peer's copy is ahead of this one): not drawn.
    return undefined;
  }
}

/** Places a mark at a box. */
function at(element: HTMLElement, box: Partial<Box>): HTMLElement {
  for (const [side, px] of Object.entries(box)) element.style.setProperty(side, `${px}px`);
  return element;
}

/** One peer's marks, as `PeerMarks` and `PeerTag` draw them (presence/marks.tsx). */
function marksOf(owner: Document, { peer, highlight, caret }: Drawn): HTMLElement {
  const group = owner.createElement('div');
  group.className = 'uo-peer-marks';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', `${peer.author.name}'s selection`);
  group.dataset['peer'] = peer.author.id;
  group.style.setProperty('--uo-peer', peer.color);
  for (const box of highlight) {
    const mark = owner.createElement('span');
    mark.className = 'uo-peer-highlight';
    group.append(at(mark, box));
  }
  if (caret) {
    const mark = owner.createElement('span');
    mark.className = 'uo-peer-caret';
    const tag = owner.createElement('span');
    tag.className = 'uo-peer-tag';
    if (caret.top < 16) tag.dataset['below'] = 'true';
    tag.textContent = peer.author.name;
    mark.append(tag);
    group.append(at(mark, { left: caret.left, top: caret.top, height: caret.height }));
  }
  return group;
}

/**
 * Everyone else's caret and selection on this document. Drawn into its own layer as the text is
 * laid out, where the text's boxes are known, rather than through React state.
 */
export const DocPeerMarks = memo(function DocPeerMarks({
  content,
  documentId,
  scale,
  layout,
}: {
  content: RefObject<HTMLDivElement | null>;
  documentId: string;
  scale: number;
  /** Where the text is moves as it is laid out: each layout places them again. */
  layout: unknown;
}) {
  const peers = usePeersOn('doc', documentId);
  const layer = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = content.current;
    const own = layer.current;
    if (!element || !own || layout === undefined) return;
    if (peers.length === 0) {
      own.replaceChildren();
      return;
    }
    const pieces = piecesById(element);
    const drawn = peers.flatMap((peer) => place(element, pieces, peer, scale) ?? []);
    own.replaceChildren(...drawn.map((d) => marksOf(own.ownerDocument, d)));
  }, [content, peers, scale, layout]);
  return <div ref={layer} className="uo-peer-layer" />;
});
