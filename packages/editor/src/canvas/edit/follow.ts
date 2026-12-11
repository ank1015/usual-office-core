// Following a link in a frame (CANVAS-EDIT-006): Cmd+click, from the stage or inside a frame whose
// text is edited (`uo:follow`). An address of this canvas shows its page or frame, `#anchor`
// scrolls the frame, and `http:`, `https:` and `mailto:` open in a new browser tab. Every other
// scheme is never followed (`followTarget`).
import { linkTo, openLink } from '../../host.tsx';
import { parseRoute } from '../../route.ts';
import { followTarget } from '../runtime/links.ts';
import type { CanvasSession } from '../session.ts';
import { fit, fitBoxOf } from '../stage/camera.ts';
import { stageOf } from '../stage/controller.ts';
import { frameHost } from '../frames/host.ts';

// What a link relative to the workbook (`#/book/…`, `linkTo`'s default) is read against: a URL
// no page has, so that the editor never reads the page's own address.
const WORKBOOK_BASE = 'https://workbook.invalid/';

/**
 * The address of the canvas `session` is (its editor's route, as its host makes links), which a
 * link's `href` is read against; none outside an editor.
 */
function canvasBase(session: CanvasSession): URL | undefined {
  const here = session.host?.route;
  if (!here) return undefined;
  try {
    return new URL(
      linkTo(session.host, { book: here.book, ...(here.id && { id: here.id }) }),
      WORKBOOK_BASE,
    );
  } catch {
    return undefined;
  }
}

/** Whether `href` is an address of the canvas `session` is (CANVAS-IO-002). */
export function isCanvasAddress(session: CanvasSession, href: string): boolean {
  const base = canvasBase(session);
  if (!base) return false;
  let url: URL;
  try {
    url = new URL(href, base);
  } catch {
    return false;
  }
  if (url.origin !== base.origin || url.pathname !== base.pathname) return false;
  const here = parseRoute(base.hash);
  const there = parseRoute(url.hash);
  return (
    here.page === 'doc' && there.page === 'doc' && here.book === there.book && here.id === there.id
  );
}

/** Follows `href` from a link in `frame`. Returns whether anything was followed. */
export function followLink(session: CanvasSession, frame: string, href: string): boolean {
  const target = followTarget(href, (h) => isCanvasAddress(session, h));
  if (!target) return false;
  if (target.kind === 'anchor') {
    frameHost(session).bus(frame).send({ type: 'uo:view', anchor: target.anchor });
    return true;
  }
  if (target.kind === 'external') {
    openLink(session.host, target.url);
    return true;
  }
  const base = canvasBase(session);
  if (!base) return false;
  const route = parseRoute(new URL(target.href, base).hash);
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
