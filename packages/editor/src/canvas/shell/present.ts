// Present (CANVAS-STAGE-030): the prototype player (CANVAS-PROTO-019) opens full screen over the
// editor on the one selected frame, else the page's flow start. The prototype part sets the
// player with `setPresenter`.
import { pageViewOf } from '../page/pageView.ts';
import type { CanvasSession } from '../session.ts';

type Presenter = (
  session: CanvasSession,
  start: { page: string; frame: string | undefined },
) => void;

// Shared by every editor on the page: the function that opens the player, set once at load.
let presenter: Presenter | undefined;

export function setPresenter(next: Presenter | undefined): void {
  presenter = next;
}

export function present(session: CanvasSession): void {
  if (session.page) return pageViewOf(session).present();
  const view = session.view;
  const frame =
    view.selection.length === 1
      ? view.selection[0]
      : session.canvas.pages().find((p) => p.id === view.page)?.flowStart;
  presenter?.(session, { page: view.page, frame });
}
