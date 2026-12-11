// Present (CANVAS-STAGE-030, CANVAS-PROTO-019): the player full screen over the editor, which
// the shell's Present opens through `setPresenter`, and the present window the shell shows for
// an address with `present`.

import { lazy, Suspense } from 'react';

import { openDialog } from '../../editor/ribbon/hosts.tsx';
import type { CanvasSession } from '../session.ts';
import { presentStart, type PlayerHistory } from './playerRules.ts';

const LazyPlayer = lazy(() => import('./Player.tsx').then((m) => ({ default: m.Player })));

/** Opens the player over the editor; false when there is no frame to present. */
export function present(session: CanvasSession, frame?: string): boolean {
  const start = frame ?? presentStart(session.canvas, session.view.page, session.view.selection);
  if (!start) return false;
  openDialog(
    (close) => (
      <Suspense fallback={null}>
        <LazyPlayer session={session} start={start} onClose={close} />
      </Suspense>
    ),
    session.editor,
  );
  return true;
}

/**
 * The present window (`…?present&frame=<frame>` or `?present&page=<page>`): only the player,
 * live with the tab's edits, each screen an entry of the `history` its host gives (the page's,
 * in a window of its own). Shows nothing when neither names a frame to start on.
 */
export function PresentWindow({
  session,
  frame,
  page,
  history,
}: {
  session: CanvasSession;
  frame?: string | undefined;
  page?: string | undefined;
  history: PlayerHistory;
}) {
  const { canvas } = session;
  const start =
    frame && canvas.frames().some((f) => f.id === frame)
      ? frame
      : canvas.flowStart(page ?? canvas.pages()[0]?.id ?? '')?.frame;
  if (!start) return null;
  return (
    <Suspense fallback={null}>
      <LazyPlayer session={session} start={start} history={history} />
    </Suspense>
  );
}
