// A canvas tab's address (CANVAS-IO-002): `?page=` shows a page and `&frame=` selects and flies
// to a frame; while the canvas shows, the address follows the shown page, replacing the
// history entry. Copy Link puts the address of a frame or page on the clipboard.
import { useEffect, useLayoutEffect } from 'react';

import { showToast } from '../../editor/toast.tsx';
import { hrefOf, parseRoute } from '../../route.ts';
import type { CanvasSession } from '../session.ts';
import { fit, fitBoxOf } from '../stage/camera.ts';
import { stageOf } from '../stage/controller.ts';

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

/** Opens the address's page and frame once, then keeps the address on the shown page. */
export function useCanvasAddress(session: CanvasSession, tab: string): void {
  useLayoutEffect(() => {
    const route = parseRoute(window.location.hash);
    if (route.page !== 'doc' || route.id !== tab) return;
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
    if (frame) {
      if (anchor?.frame === frame.id) session.pick({ frame: frame.id, elements: [anchor.element] });
      else session.select([frame.id]);
      requestAnimationFrame(() =>
        stage.flyToCamera(fit(fitBoxOf(frame, !frame.standalone), stage.area(), 1), false),
      );
    }
  }, [session, tab]);

  useEffect(() => {
    const follow = () => {
      const route = parseRoute(window.location.hash);
      if (route.page !== 'doc' || route.id !== tab) return;
      const page = session.view.page;
      if (route.canvasPage === page && !route.frame) return;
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
