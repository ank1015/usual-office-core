// A canvas tab's address (CANVAS-IO-002): `?page=` shows a page, `&frame=` selects and flies
// to a frame and `?at=` picks and flies to an anchored element (CANVAS-LINK-008); while the
// canvas shows, the address follows the shown page, replacing the history entry, and a link to
// it followed then goes there too. Copy Link puts the address of a frame or page on the clipboard.
// The address is the editor's host's (`host.route`, `navigate`, `linkTo`), not the page's URL.
import { useEffect, useLayoutEffect, useRef } from 'react';

import { showToast } from '../../editor/toast.tsx';
import { linkTo, useOptionalEditorHost } from '../../host.tsx';
import { hrefOf, type Route } from '../../route.ts';
import { editOf } from '../edit/controller.ts';
import type { CanvasSession } from '../session.ts';
import { fit, fitBoxOf } from '../stage/camera.ts';
import { stageOf } from '../stage/controller.ts';

/** How long an anchored element's frame has to load and say where the element is. */
const LOCATE_MS = 5000;

/** The address of the tab shown now with a page and frame, as its editor's host makes it. */
export function canvasAddress(
  session: CanvasSession,
  place: {
    page?: string | undefined;
    frame?: string | undefined;
    comment?: string | undefined;
  },
): string {
  const route = session.host?.route;
  if (!route) return '';
  return linkTo(session.host, {
    book: route.book,
    ...(route.id && { id: route.id }),
    ...(place.page && { canvasPage: place.page }),
    ...(place.frame && { frame: place.frame }),
    ...(place.comment && { comment: place.comment }),
  });
}

export async function copyCanvasLink(
  session: CanvasSession,
  place: { page?: string; frame?: string },
): Promise<void> {
  try {
    await navigator.clipboard.writeText(canvasAddress(session, place));
    showToast('Link copied', session.editor);
  } catch {
    showToast("The link couldn't be copied.", session.editor);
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
  const host = useOptionalEditorHost();
  const route = host?.route;
  const routeKey = route ? hrefOf(route) : '';
  // The editor's route as this hook last set it (the shown page), which goes nowhere new.
  const kept = useRef<string | undefined>(undefined);
  const latest = useRef(route);
  useLayoutEffect(() => {
    latest.current = route;
  });
  useLayoutEffect(() => {
    const now = latest.current;
    if (!now || now.id !== tab || routeKey === kept.current) return;
    return goTo(session, now);
  }, [session, tab, routeKey]);

  useEffect(() => {
    const follow = () => {
      const here = latest.current;
      if (!here || here.id !== tab) return;
      const page = session.view.page;
      // A followed link stays in the address while its frame's page shows.
      const canvas = session.canvas;
      const named = here.frame ?? canvas.anchors().find((a) => a.id === here.at)?.frame;
      if (named && canvas.frames().find((f) => f.id === named)?.page === page) return;
      if (here.canvasPage === page && !here.frame && !here.at) return;
      const { frame: _frame, at: _at, ...rest } = here;
      const next: Route = { ...rest, canvasPage: page };
      kept.current = hrefOf(next);
      session.navigate(next, { replace: true });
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
