// A sheet's part in presence (presence/presence.ts): its selection published as the person
// moves, and everyone else's ranges outlined over the cells, each in their colour with their
// name. The outlines take no pointer and change nothing of the sheet or its selection.

import { memo, useEffect, useMemo } from 'react';

import type { FileInfo } from '../editor/fileInfo.ts';
import { useFileInfo } from '../editor/fileInfo.ts';
import { useEditorInstance } from '../host.tsx';
import { PeerMarks, PeerTag } from '../presence/marks.tsx';
import { usePeersOn } from '../presence/presence.ts';
import { publishSelection, withdrawSelection } from '../selection.ts';
import { type Editor, type EditorStore, useEditor } from './editor.tsx';
import type { GridAxis } from './gridGeometry.ts';
import { cellA1, peerRanges, rangeA1 } from './peerAreas.ts';
import type { useGridViewport } from './useGridViewport.ts';

/** The tab that shows a sheet: the workbook's tab for it, or the file shown. */
function tabOf(info: FileInfo | undefined, sheet: string): string | undefined {
  return info?.docs.find((d) => d.sheet === sheet)?.id ?? info?.id;
}

/** Publishes the sheet's selection into its editor's store while a sheet is shown. */
export function useSheetSelection(store: EditorStore | null) {
  const editor = useEditorInstance();
  const info = useFileInfo();
  useEffect(() => {
    if (!store) return;
    let told: { selection: Editor['selection']; sheet: string } | undefined;
    let tab: string | undefined;
    const tell = () => {
      const { selection, sheet } = store.get();
      if (told?.selection === selection && told.sheet === sheet) return;
      told = { selection, sheet };
      const next = tabOf(info, sheet);
      if (tab !== undefined && tab !== next) withdrawSelection(editor, tab);
      tab = next;
      if (tab === undefined) return;
      publishSelection(editor, {
        kind: 'sheet',
        tab,
        sheet,
        active: cellA1(selection.active),
        ranges: [...selection.prior, selection.last].map(rangeA1),
      });
    };
    tell();
    const stop = store.subscribe(tell);
    return () => {
      stop();
      if (tab !== undefined) withdrawSelection(editor, tab);
    };
  }, [store, editor, info]);
}

/** How far past the shown cells an outline may reach: its far sides are then out of sight. */
const MARGIN = 8;

/** Everyone else's selection on the sheet shown. */
export const PeerRanges = memo(function PeerRanges(props: {
  rows: GridAxis;
  cols: GridAxis;
  view: ReturnType<typeof useGridViewport>['view'];
  headingWidth: number;
  headingHeight: number;
}) {
  const info = useFileInfo();
  const { sheet } = useEditor();
  const peers = usePeersOn('sheet', tabOf(info, sheet));
  const here = useMemo(() => peers.filter((p) => p.selection.sheet === sheet), [peers, sheet]);
  if (here.length === 0) return null;
  return here.map((peer) => (
    <PeerMarks key={peer.author.id} peer={peer}>
      {peerRanges(peer.selection.ranges).map((range, i, all) => (
        <PeerRange
          key={i}
          {...props}
          range={range}
          name={i === all.length - 1 ? peer : undefined}
        />
      ))}
    </PeerMarks>
  ));
});

function PeerRange({
  rows,
  cols,
  view,
  headingWidth,
  headingHeight,
  range,
  name,
}: Parameters<typeof PeerRanges>[0] & {
  range: ReturnType<typeof peerRanges>[number];
  /** The peer whose name it carries: the active range's. */
  name: Parameters<typeof PeerTag>[0]['peer'] | undefined;
}) {
  if (range.startRow >= rows.count || range.startCol >= cols.count) return null;
  const { x, y } = view;
  const left = headingWidth + cols.offset(range.startCol) + x.native - x.logical;
  const right =
    headingWidth + cols.offset(Math.min(range.endCol + 1, cols.count)) + x.native - x.logical;
  const top = headingHeight + rows.offset(range.startRow) + y.native - y.logical;
  const bottom =
    headingHeight + rows.offset(Math.min(range.endRow + 1, rows.count)) + y.native - y.logical;
  // Kept to what is shown: a whole column is taller than a browser draws an element.
  const l = Math.max(left - 1, x.native - MARGIN);
  const r = Math.min(right, x.native + x.size + MARGIN);
  const t = Math.max(top - 1, y.native - MARGIN);
  const b = Math.min(bottom, y.native + y.size + MARGIN);
  if (r <= l || b <= t) return null;
  return (
    <div
      className="uo-peer-outline"
      style={{ left: l, top: t, width: r - l + 1, height: b - t + 1 }}
    >
      {name && <PeerTag peer={name} below={t - y.native < 16} />}
    </div>
  );
}
