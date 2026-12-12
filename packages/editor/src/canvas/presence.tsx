// A canvas's part in presence (presence/presence.ts): its selection published as the person
// moves, and everyone else's frames and elements outlined over the stage (the `stage.overlay`
// slot), each in their colour with their name. Elements' boxes are asked of their frame's
// runtime (`uo:locate`), which reads and changes nothing.

import type { FrameEntry } from '@usual-office/core/canvas';
import { memo, useEffect, useState } from 'react';

import type { EditorInstance } from '../host.tsx';
import { PeerMarks, PeerTag } from '../presence/marks.tsx';
import { type PeerOf, usePeersOn } from '../presence/presence.ts';
import { publishSelection, withdrawSelection } from '../selection.ts';
import { FrameSpace, outlineStyle } from './edit/Overlay.tsx';
import { frameHost } from './frames/host.ts';
import { usePageFrames } from './mirror.ts';
import type { Located } from './runtime/protocol.ts';
import { type CanvasSession, type CanvasView, useCanvasCamera, useCanvasView } from './session.ts';
import { registerSlot, type SlotProps } from './slots.tsx';
import { toScreen } from './stage/camera.ts';

/** Publishes the canvas's selection into its editor's store while its tab is shown. */
export function useCanvasSelection(
  session: CanvasSession | undefined,
  editor: EditorInstance,
  tab: string,
  shown: boolean,
) {
  useEffect(() => {
    if (!session || !shown) return;
    let told: Pick<CanvasView, 'page' | 'selection' | 'picked'> | undefined;
    const tell = () => {
      const { page, selection, picked } = session.view;
      if (told?.page === page && told.selection === selection && told.picked === picked) return;
      told = { page, selection, picked };
      publishSelection(editor, {
        kind: 'canvas',
        tab,
        page,
        frames: [...selection],
        elements: picked ? [...picked.elements] : [],
      });
    };
    tell();
    const stop = session.subscribe(tell);
    return () => {
      stop();
      withdrawSelection(editor, tab);
    };
  }, [session, editor, tab, shown]);
}

/** Everyone else's selection on the page shown: the stage's overlay. */
export const PeerOutlines = memo(function PeerOutlines({ session }: SlotProps) {
  const page = useCanvasView(session, (v) => v.page);
  const peers = usePeersOn('canvas', session.tab);
  const here = peers.filter((p) => p.selection.page === page && p.selection.frames.length > 0);
  if (here.length === 0) return null;
  return <Outlines session={session} page={page} peers={here} />;
});

function Outlines({
  session,
  page,
  peers,
}: {
  session: CanvasSession;
  page: string;
  peers: PeerOf<'canvas'>[];
}) {
  const camera = useCanvasCamera(session);
  const frames = usePageFrames(session, page);
  return peers.map((peer) => {
    const chosen = peer.selection.frames.flatMap((id) => frames.find((f) => f.id === id) ?? []);
    const [first] = chosen;
    if (!first) return null;
    const picking = peer.selection.elements.length > 0;
    return (
      <PeerMarks key={peer.author.id} peer={peer}>
        {picking ? (
          <PickedOutlines session={session} frame={first} peer={peer} camera={camera} />
        ) : (
          chosen.map((frame, i) => (
            <FrameOutline key={frame.id} frame={frame} peer={peer} camera={camera} tag={i === 0} />
          ))
        )}
      </PeerMarks>
    );
  });
}

function FrameOutline({
  frame,
  peer,
  camera,
  tag,
}: {
  frame: FrameEntry;
  peer: PeerOf<'canvas'>;
  camera: ReturnType<typeof useCanvasCamera>;
  tag: boolean;
}) {
  const at = toScreen(camera, { x: frame.x, y: frame.y });
  return (
    <div
      className="uo-peer-outline"
      style={{
        left: at.x - 2,
        top: at.y - 2,
        width: frame.width * camera.zoom + 4,
        height: frame.height * camera.zoom + 4,
        ...(frame.rotation ? { transform: `rotate(${frame.rotation}deg)` } : {}),
      }}
    >
      {tag && <PeerTag peer={peer} />}
    </div>
  );
}

/** The boxes of a peer's picked elements, as the frame's runtime finds them. */
function useLocated(session: CanvasSession, frame: FrameEntry, elements: readonly string[]) {
  const [located, setLocated] = useState<readonly Located[]>([]);
  const [loads, setLoads] = useState(0);
  const key = elements.join('\0');
  useEffect(
    () =>
      frameHost(session)
        .bus(frame.id)
        .onReady(() => setLoads((n) => n + 1)),
    [session, frame.id],
  );
  useEffect(() => {
    let live = true;
    // `loads` and the frame's revision ask again: the frame loaded, or what is in it moved.
    if (loads < 0 || frame.revision < 0) return;
    void frameHost(session)
      .bus(frame.id)
      .request('uo:locate', { elements: key.split('\0') })
      .then(
        (found) => live && setLocated((found ?? []).filter((l) => l.rect)),
        () => undefined,
      );
    return () => {
      live = false;
    };
  }, [session, frame.id, frame.revision, key, loads]);
  return located;
}

function PickedOutlines({
  session,
  frame,
  peer,
  camera,
}: {
  session: CanvasSession;
  frame: FrameEntry;
  peer: PeerOf<'canvas'>;
  camera: ReturnType<typeof useCanvasCamera>;
}) {
  const located = useLocated(session, frame, peer.selection.elements);
  // Until the frame says where they are (or when it cannot), the frame they are in.
  if (located.length === 0) return <FrameOutline frame={frame} peer={peer} camera={camera} tag />;
  return (
    <FrameSpace frame={frame} camera={camera}>
      {located.map((l, i) => (
        <div key={l.id} className="uo-peer-outline" style={outlineStyle(l, camera.zoom)}>
          {i === 0 && <PeerTag peer={peer} />}
        </div>
      ))}
    </FrameSpace>
  );
}

/** Draws others' selections over the stage. */
export function register() {
  registerSlot('stage.overlay', PeerOutlines);
}
