// A presentation's part in presence (presence/presence.ts): its selection published as the
// person moves, and everyone else's objects outlined on the slide shown, each in their colour
// with their name. The outlines are drawn over the slide and take no pointer.

import type { ObjectView } from '@usual-office/core/slides';
import { memo, useEffect } from 'react';

import { useEditorInstance } from '../host.tsx';
import { PeerMarks, PeerTag } from '../presence/marks.tsx';
import { usePeersOn } from '../presence/presence.ts';
import { publishSelection, withdrawSelection } from '../selection.ts';
import { boxOf, toSlide } from './geometry.ts';
import type { SlidesBook } from './slidesBook.ts';
import type { SlidesView, ViewState } from './view.ts';

/** Publishes the presentation's selection into its editor's store while it is shown. */
export function useSlidesSelection(book: SlidesBook, view: SlidesView) {
  const editor = useEditorInstance();
  useEffect(() => {
    const tab = book.tab;
    let told: Pick<ViewState, 'slide' | 'objects'> | undefined;
    const tell = () => {
      const { slide, objects } = view.state;
      if (told && told.slide === slide && told.objects === objects) return;
      told = { slide, objects };
      publishSelection(editor, { kind: 'slides', tab, slide, objects: [...objects] });
    };
    tell();
    const stop = view.subscribe(tell);
    return () => {
      stop();
      withdrawSelection(editor, tab);
    };
  }, [book, view, editor]);
}

/** Everyone else's objects on the slide shown, over the slide (`.sl-slide`), at zoom `z`. */
export const PeerObjects = memo(function PeerObjects({
  tab,
  slide,
  byId,
  z,
}: {
  tab: string;
  slide: string | undefined;
  byId: ReadonlyMap<string, ObjectView>;
  z: number;
}) {
  const peers = usePeersOn('slides', tab).filter(
    (p) => slide !== undefined && p.selection.slide === slide,
  );
  if (peers.length === 0) return null;
  return peers.map((peer) => {
    const objects = peer.selection.objects.flatMap((id) => byId.get(id) ?? []);
    if (objects.length === 0) return null;
    // The name by the first object's top left corner, as it is turned.
    const first = boxOf(objects[0] as ObjectView);
    const corner = toSlide(first, { x: -first.width / 2, y: -first.height / 2 });
    return (
      <PeerMarks key={peer.author.id} peer={peer}>
        <svg className="uo-peer-svg" width="100%" height="100%" aria-hidden="true">
          {objects.map((o) => {
            const box = boxOf(o);
            const c = toSlide(box, { x: 0, y: 0 });
            return (
              <rect
                key={o.id}
                x={-(box.width * z) / 2 - 2}
                y={-(box.height * z) / 2 - 2}
                width={box.width * z + 4}
                height={box.height * z + 4}
                transform={`translate(${c.x * z} ${c.y * z}) rotate(${box.rotation})`}
              />
            );
          })}
        </svg>
        <span className="uo-peer-anchor" style={{ left: corner.x * z, top: corner.y * z - 2 }}>
          <PeerTag peer={peer} below={corner.y * z < 16} />
        </span>
      </PeerMarks>
    );
  });
});
