// A canvas tab's address (CANVAS-IO-002): `?page=` shows a page, `&frame=` selects and flies
// to a frame and `?at=` picks and flies to an anchored element (CANVAS-LINK-008); while the
// canvas shows, the address follows the shown page, replacing the history entry, and a link to
// it followed then goes there too. Copy Link puts the address of a frame or page on the clipboard.
import { useEffect, useLayoutEffect } from 'react';

import { showToast } from '../../editor/toast.tsx';
import { hrefOf, parseRoute, type Route } from '../../route.ts';
import { editOf } from '../edit/controller.ts';
import type { CanvasSession } from '../session.ts';
import { fit, fitBoxOf } from '../stage/camera.ts';
import { stageOf } from '../stage/controller.ts';

/** How long an anchored element's frame has to load and say where the element is. */
const LOCATE_MS = 5000;

/** The address of the tab shown now with a page and frame. */
export function canvasAddress(place: {
  page?: string | undefined;
  frame?: string | undefined;
}): string {
  const route = parseRoute(window.location.hash);
  if (route.page !== 'doc') return window.location.href;
  const url = new URL(window.location.href);
  url.hash = hrefOf({
    page: 'doc',
    book: route.book,
    ...(route.id && { id: route.id }),
    ...(place.page && { canvasPage: place.page }),
    ...(place.frame && { frame: place.frame }),
  });
  return url.href;
}

export async function copyCanvasLink(place: { page?: string; frame?: string }): Promise<void> {
  try {
    await navigator.clipboard.writeText(canvasAddress(place));
    showToast('Link copied');
  } catch {
    showToast("The link couldn't be copied.");
  }
}

/** Goes to what an address names: its page, and its frame or anchored element. */
function goTo(session: CanvasSession, route: Extract<Route, { page: 'doc' }>): () => void {
  const canvas = session.canvas;
  // `?at=` names an element's anchor (CANVAS-LINK-008): its frame, with the element picked.
  const anchor = route.at ? canvas.anchors().find((a) => a.id === route.at) : undefined;
  const named = route.frame ?? anchor?.frame;
  const frame = named ? canvas.frames().find((f) => f.id === named) : undefined;
  const page = frame?.page ?? canvas.pages().find((p) => p.id === route.canvasPage)?.id;
  const stage = stageOf(session);
  if (page) {
    // An address that names a frame is not fitted as a first entry (CANVAS-STAGE-003).
    if (frame) stage.fittedOnce = true;
    session.showPage(page);
  }
  if (!frame) return () => undefined;
  const element = anchor?.frame === frame.id ? anchor.element : undefined;
  if (element) session.pick({ frame: frame.id, elements: [element] });
  else session.select([frame.id]);
  let gone = false;
  requestAnimationFrame(() => {
    if (gone) return;
    // The frame first, so that it mounts and can say where the element is.
    stage.flyToCamera(fit(fitBoxOf(frame, !frame.standalone), stage.area(), 1), false);
    if (!element) return;
    void editOf(session)
      .bus(frame.id)
      .request('uo:locate', { elements: [element] }, LOCATE_MS)
      .then((located) => {
        const rect = located?.find((l) => l.id === element)?.rect;
        const picked = session.view.picked;
        if (gone || !rect || picked?.frame !== frame.id || !picked.elements.includes(element))
          return;
        // spec: IO-002 and LINK-008 fly to the element; in a rotated frame this is the box of
        // its unrotated place (the frame's own fit stays when the frame cannot say).
        stage.flyTo({ ...rect, x: rect.x + frame.x, y: rect.y + frame.y });
      });
  });
  return () => {
    gone = true;
  };
}

/**
 * Opens the address's page and frame, and again whenever a link to this canvas is followed while
 * it shows; keeps the address on the shown page.
 */
export function useCanvasAddress(session: CanvasSession, tab: string): void {
  useLayoutEffect(() => {
    const ours = () => {
      const route = parseRoute(window.location.hash);
      return route.page === 'doc' && route.id === tab ? route : undefined;
    };
    const first = ours();
    let stop = first ? goTo(session, first) : () => undefined;
    const followed = () => {
      const route = ours();
      if (!route) return;
      stop();
      stop = goTo(session, route);
    };
    window.addEventListener('hashchange', followed);
    return () => {
      window.removeEventListener('hashchange', followed);
      stop();
    };
  }, [session, tab]);

  useEffect(() => {
    const follow = () => {
      const route = parseRoute(window.location.hash);
      if (route.page !== 'doc' || route.id !== tab) return;
      const page = session.view.page;
      // A followed link stays in the address while its frame's page shows.
      const canvas = session.canvas;
      const named = route.frame ?? canvas.anchors().find((a) => a.id === route.at)?.frame;
      if (named && canvas.frames().find((f) => f.id === named)?.page === page) return;
      if (route.canvasPage === page && !route.frame && !route.at) return;
      const { frame: _frame, at: _at, ...rest } = route;
      history.replaceState(history.state, '', hrefOf({ ...rest, canvasPage: page }));
    };
    let shown = session.view.page;
    const stop = session.subscribe(() => {
      if (session.view.page === shown) return;
      shown = session.view.page;
      follow();
    });
    return stop;
  }, [session, tab]);
}
