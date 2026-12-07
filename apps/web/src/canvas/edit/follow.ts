// Following a link in a frame (CANVAS-EDIT-006): Cmd+click, from the stage or inside a frame whose
// text is edited (`uo:follow`). An address of this canvas shows its page or frame, `#anchor`
// scrolls the frame, and `http:`, `https:` and `mailto:` open in a new browser tab. Every other
// scheme is never followed (`followTarget`).
import { parseRoute } from '../../route.ts';
import { followTarget } from '../runtime/links.ts';
import type { CanvasSession } from '../session.ts';
import { fit, fitBoxOf } from '../stage/camera.ts';
import { stageOf } from '../stage/controller.ts';
import { frameHost } from '../frames/host.ts';

/** Whether `href` is an address of the canvas shown in this tab (CANVAS-IO-002). */
export function isCanvasAddress(href: string): boolean {
  let url: URL;
  try {
    url = new URL(href, window.location.href);
  } catch {
    return false;
  }
  if (url.origin !== window.location.origin || url.pathname !== window.location.pathname)
    return false;
  const here = parseRoute(window.location.hash);
  const there = parseRoute(url.hash);
  return (
    here.page === 'doc' && there.page === 'doc' && here.book === there.book && here.id === there.id
  );
}

/** Follows `href` from a link in `frame`. Returns whether anything was followed. */
export function followLink(session: CanvasSession, frame: string, href: string): boolean {
  const target = followTarget(href, isCanvasAddress);
  if (!target) return false;
  if (target.kind === 'anchor') {
    frameHost(session).bus(frame).send({ type: 'uo:view', anchor: target.anchor });
    return true;
  }
  if (target.kind === 'external') {
    window.open(target.url, '_blank', 'noopener,noreferrer');
    return true;
  }
  const route = parseRoute(new URL(target.href, window.location.href).hash);
  if (route.page !== 'doc') return false;
  const canvas = session.canvas;
  const anchor = route.at ? canvas.anchors().find((a) => a.id === route.at) : undefined;
  const named = route.frame ?? anchor?.frame;
  const shown = named ? canvas.frames().find((f) => f.id === named) : undefined;
  const page = shown?.page ?? canvas.pages().find((p) => p.id === route.canvasPage)?.id;
  if (!page) return false;
  session.showPage(page);
  if (!shown) return true;
  if (anchor?.frame === shown.id) session.pick({ frame: shown.id, elements: [anchor.element] });
  else session.select([shown.id]);
  const stage = stageOf(session);
  stage.flyToCamera(fit(fitBoxOf(shown, !shown.standalone), stage.area(), 1));
  return true;
}
