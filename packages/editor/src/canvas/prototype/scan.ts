// A frame's hotspots for the connectors (CANVAS-PROTO-021): where each element with
// interactions is, in frame px, hidden ones left out. A frame live on the stage is asked through
// its bus; another is drawn aside, unseen, with the player's runtime, and asked `uo:proto-scan`.

import type { CanvasSession } from '../session.ts';
import { frameHost } from '../frames/host.ts';
import { exportSource } from '../io/context.ts';
import { renderWithData, snapshotFrame } from '../io/frameImage.ts';
import type { Interaction } from './interactions.ts';
import { protoRuntimeSlot, type ScannedHotspot } from './protoRuntime.ts';

export type Hotspot = {
  element: string;
  rect: { x: number; y: number; width: number; height: number };
  interactions: Interaction[];
};

const unpointed = (list: Interaction[]) =>
  list.some((i) => i.trigger === 'key' || i.trigger === 'delay');

/** Drawn aside with the player's runtime. */
async function scanAside(session: CanvasSession, frame: string): Promise<ScannedHotspot[]> {
  const entry = session.canvas.frame(frame);
  const rendered = await renderWithData(exportSource(session), frame, protoRuntimeSlot());
  const iframe = document.createElement('iframe');
  iframe.setAttribute('sandbox', 'allow-scripts');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.tabIndex = -1;
  iframe.style.cssText = `position:fixed;left:0;top:0;border:0;width:${entry.width}px;height:${entry.height}px;opacity:0;pointer-events:none;z-index:-2147483647`;
  try {
    return await new Promise<ScannedHotspot[]>((resolve) => {
      let port: MessagePort | undefined;
      const timer = setTimeout(() => finish([]), 5000);
      function finish(items: ScannedHotspot[]) {
        clearTimeout(timer);
        removeEventListener('message', onReady);
        port?.close();
        resolve(items);
      }
      function onReady(event: MessageEvent) {
        if (event.source !== iframe.contentWindow) return;
        if ((event.data as { type?: unknown } | null)?.type !== 'uo:ready') return;
        // The runtime's is the first, with its port; a later one is from a document a design
        // script put there.
        removeEventListener('message', onReady);
        port = event.ports[0];
        if (!port) return;
        const given = port;
        given.addEventListener('message', (message) => {
          const data = message.data as { type?: string; result?: { items?: ScannedHotspot[] } };
          if (data?.type === 'uo:proto-scan-result') finish(data.result?.items ?? []);
        });
        given.start();
        given.postMessage({ type: 'uo:port', unmarked: rendered.unmarked, basis: 0 }, []);
        // After its load, so pictures have their size.
        void loaded.then(() => given.postMessage({ type: 'uo:proto-scan', reqId: 1 }, []));
      }
      addEventListener('message', onReady);
      const loaded = new Promise<void>((done) =>
        iframe.addEventListener('load', () => done(), { once: true }),
      );
      iframe.srcdoc = rendered.html;
      document.body.append(iframe);
    });
  } finally {
    iframe.remove();
  }
}

/** The frame's hotspots, in frame px. */
export async function scanHotspots(session: CanvasSession, frame: string): Promise<Hotspot[]> {
  const { canvas } = session;
  const host = frameHost(session);
  if (host.mounted().includes(frame)) {
    const linked = canvas.prototype().interactions.filter((i) => i.frame === frame);
    const elements = [...new Set(linked.map((i) => i.element))];
    if (elements.length === 0) return [];
    const located = await host.bus(frame).request('uo:locate', { elements });
    const out: Hotspot[] = [];
    for (const spot of located ?? []) {
      if (!spot.rect) continue;
      const interactions = canvas.interactions(frame, spot.id) as Interaction[];
      // spec: the stage's runtime reports boxes, not CSS visibility: an element with no size
      // (a collapsed menu's item) is the hidden one here.
      if ((!spot.rect.width || !spot.rect.height) && !unpointed(interactions)) continue;
      out.push({ element: spot.id, rect: spot.rect, interactions });
    }
    return out;
  }
  const items = await scanAside(session, frame);
  return items
    .filter((item) => item.id !== null)
    .map((item) => ({ element: item.id ?? '', rect: item.rect, interactions: item.interactions }));
}

/** One element's box in frame px: from the stage's frame when live, else drawn aside. */
export async function locateElement(
  session: CanvasSession,
  frame: string,
  element: string,
): Promise<Hotspot['rect'] | undefined> {
  const host = frameHost(session);
  if (host.mounted().includes(frame)) {
    const located = await host.bus(frame).request('uo:locate', { elements: [element] });
    return located?.[0]?.rect ?? undefined;
  }
  try {
    const shot = await snapshotFrame(exportSource(session), frame, { element });
    return shot.rect ?? undefined;
  } catch {
    return undefined;
  }
}
