// The others on this sheet, drawn by each pane over its cells (as `CommentMarks` are), so that
// they scroll, zoom and freeze with them: a person's selection outlined in their colour, their
// name by their active cell's top-right corner (folded to a small square a while after they
// move, shown again while the mouse is on their cell), and their mouse, gliding, while it
// moves. Claude's cursor glides to each range it works on, outlined dashed while it reads and
// solid where it writes, the cells written flashing its colour softly.
//
// None of it takes the mouse, nor is read out: it is a picture of where the others are.

import type { Range } from '@usual-office/core';
import type { AgentBrand, GridPoint } from '@usual-office/core/protocol';
import { type CSSProperties, useRef } from 'react';

import type { Present } from '../../sync/peers.ts';
import { useEditor } from '../editor.tsx';
import { type GridAxis, pointPixels } from '../gridGeometry.ts';
import type { PaneColumn, PaneRow } from '../GridWindow.tsx';
import { cellArea, contains } from '../gridSelection.ts';
import { BrandMark } from '../history/AuthorBadge.tsx';
import { useGlide } from './glide.ts';
import { useHovered } from './hover.ts';
import { peerColor, shortName, usePeers } from './presence.tsx';
import './presence.css';

/** Room above a cell for its name tag: nearer the top of the view, the tag hangs inside it. */
const TAG_ROOM = 17;

type Pane = {
  rows: GridAxis;
  cols: GridAxis;
  rowItems: PaneRow[];
  colItems: PaneColumn[];
  /** The cells this pane has: what it draws of the others is only what is on them. */
  own: Range;
  /** The offset of the first row in view in this pane, in the sheet's pixels. */
  shownTop: number;
};

export function PresenceMarks(pane: Pane) {
  const peers = usePeers();
  const { sheet } = useEditor();
  const here = peers.filter((peer) => peer.presence.sheet === sheet);
  const first = { row: pane.rowItems[0], col: pane.colItems[0] };
  const last = { row: pane.rowItems.at(-1), col: pane.colItems.at(-1) };
  if (here.length === 0 || !first.row || !first.col || !last.row || !last.col) return null;
  const at = {
    left: first.col.left - first.col.offset,
    top: first.row.top - first.row.offset,
    window: {
      startRow: first.row.index,
      endRow: last.row.index,
      startCol: first.col.index,
      endCol: last.col.index,
    },
  };
  return (
    <div className="presence-layer" aria-hidden="true">
      {here.map((peer) => (
        <PeerMarks key={peer.id} peer={peer} pane={pane} at={at} />
      ))}
    </div>
  );
}

type Placed = { left: number; top: number; window: Range };

function PeerMarks({ peer, pane, at }: { peer: Present; pane: Pane; at: Placed }) {
  const { view } = useEditor();
  const hovered = useHovered();
  const { rows, cols, own } = pane;
  const color = peerColor(peer.author, peer.brand);
  const agent = peer.kind === 'agent';
  const { presence } = peer;
  const style = { '--peer': color } as CSSProperties;
  const outline = agent ? (peer.activity === 'write' ? 'write' : 'read') : 'person';

  const boxes = presence.ranges.flatMap((range, i) => {
    const box = boxOf(range, pane, at);
    return box === undefined ? [] : [{ ...box, key: i }];
  });

  // The name tag, at the top-right corner of the active cell (a merged cell's whole area).
  const area = cellArea(view.merges, presence.active);
  const cornerCol = cols.shown(area.endCol, -1);
  const tagRow = rows.shown(area.startRow, 1);
  const tagHere =
    !agent &&
    cornerCol !== undefined &&
    tagRow !== undefined &&
    cornerCol >= area.startCol &&
    contains(own, tagRow, cornerCol);
  const named =
    peer.tag || (hovered !== undefined && contains(area, hovered.row, hovered.col) && !peer.idle);

  const aim: GridPoint | undefined = agent
    ? (presence.pointer ?? agentAim(presence.ranges.at(-1), presence.active))
    : presence.pointer;
  const pointerHere = aim !== undefined && contains(own, aim.row, aim.col);

  return (
    <div className="presence-peer" data-idle={peer.idle ? 'true' : undefined} style={style}>
      {boxes.map(({ key, ...box }) => (
        <div
          key={key}
          className="presence-outline"
          data-kind={outline}
          data-done={peer.working ? undefined : 'true'}
          style={{
            left: box.left,
            top: box.top,
            width: box.width,
            height: box.height,
            borderTopWidth: box.edges.top ? undefined : 0,
            borderBottomWidth: box.edges.bottom ? undefined : 0,
            borderLeftWidth: box.edges.left ? undefined : 0,
            borderRightWidth: box.edges.right ? undefined : 0,
          }}
        >
          {/* A new element for each write: its flash starts again. */}
          {agent && peer.activity === 'write' ? (
            <div key={peer.version} className="presence-flash" />
          ) : null}
        </div>
      ))}
      {tagHere ? (
        <div
          className="presence-tag"
          data-named={named ? 'true' : undefined}
          data-below={rows.offset(tagRow) - pane.shownTop < TAG_ROOM ? 'true' : undefined}
          style={{ left: at.left + cols.offset(cornerCol + 1), top: at.top + rows.offset(tagRow) }}
        >
          <span className="presence-tag-name">{shortName(peer.author)}</span>
        </div>
      ) : null}
      {pointerHere ? (
        <Pointer
          point={aim}
          pane={pane}
          at={at}
          name={shortName(peer.author)}
          brand={peer.brand}
          shown={agent ? !peer.idle : peer.pointing}
          mode={agent ? 'ease' : 'spring'}
        />
      ) : null}
    </div>
  );
}

/**
 * Where Claude's cursor goes on a range it works on: its bottom-right corner, so that the
 * cursor and its name are beside the cells, not on them.
 */
function agentAim(range: Range | undefined, active: { row: number; col: number }): GridPoint {
  return range === undefined
    ? { ...active, x: 1, y: 1 }
    : { row: range.endRow, col: range.endCol, x: 1, y: 1 };
}

/** A range as drawn in this pane: what of it the pane shows, and which of its edges are its own. */
function boxOf(range: Range, pane: Pane, at: Placed) {
  const { rows, cols, own } = pane;
  const { window } = at;
  const startRow = Math.max(range.startRow, own.startRow, window.startRow);
  const endRow = Math.min(range.endRow, own.endRow, window.endRow);
  const startCol = Math.max(range.startCol, own.startCol, window.startCol);
  const endCol = Math.min(range.endCol, own.endCol, window.endCol);
  if (startRow > endRow || startCol > endCol) return undefined;
  const x0 = cols.offset(startCol);
  const x1 = cols.offset(endCol + 1);
  const y0 = rows.offset(startRow);
  const y1 = rows.offset(endRow + 1);
  if (x1 <= x0 || y1 <= y0) return undefined;
  // Over the gridlines on either side, as the selection's own border is.
  return {
    left: at.left + x0 - 1,
    top: at.top + y0 - 1,
    width: x1 - x0 + 1,
    height: y1 - y0 + 1,
    edges: {
      top: startRow === range.startRow,
      bottom: endRow === range.endRow,
      left: startCol === range.startCol,
      right: endCol === range.endCol,
    },
  };
}

function Pointer({
  point,
  pane,
  at,
  name,
  brand,
  shown,
  mode,
}: {
  point: GridPoint;
  pane: Pane;
  at: Placed;
  name: string;
  /** Claude's or ChatGPT's name carries its mark. */
  brand: AgentBrand | undefined;
  shown: boolean;
  mode: 'spring' | 'ease';
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { x, y } = pointPixels(pane.rows, pane.cols, point);
  useGlide(ref, x, y, mode);
  return (
    <div
      ref={ref}
      className="presence-pointer"
      data-shown={shown ? 'true' : undefined}
      style={{ left: at.left + x, top: at.top + y }}
    >
      <svg width="13" height="19" viewBox="0 0 13 19">
        <path d="M1 1 L1 15.5 L4.6 12.3 L7.1 17.9 L9.6 16.8 L7.1 11.3 L11.9 11.3 Z" />
      </svg>
      <span className="presence-pointer-name" data-brand={brand}>
        {brand === undefined ? null : <BrandMark brand={brand} size={12} />}
        {name}
      </span>
    </div>
  );
}
