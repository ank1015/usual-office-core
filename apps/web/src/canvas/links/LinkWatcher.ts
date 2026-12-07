// Links kept live (CANVAS-LINK-004): the links the frames on the shown page use are watched
// through the app's resolver while the page is shown, and resolved when it is shown. A source's
// update is a `refreshLink` applied outside the undo stack; in Viewing it is shown and not saved.
// Updates that come in together are one batch.

import type { Op } from '@usual-office/core/canvas';
import { useEffect } from 'react';

import { resolver, setCanvasAnchors } from '../../dataLinks/resolver.ts';
import type { Resolution } from '../../dataLinks/sources.ts';
import { type CanvasSession, useCanvasView } from '../session.ts';
import type { SlotProps } from '../slots.tsx';
import { elementAnchor, shownTab } from './anchors.ts';
import { changes, pageLinks, referenceOf, refreshOp } from './logic.ts';

/** The watched links of a page as one key: `[id, reference]` pairs, in order. */
function watchedKey(session: CanvasSession, page: string): string {
  return JSON.stringify(
    pageLinks(session.canvas, page).flatMap((l) => {
      const ref = referenceOf(l);
      return ref ? [[l.id, ref]] : [];
    }),
  );
}

/** Applies resolutions that change their links, as one batch out of the undo history. */
export function applyUpdates(session: CanvasSession, results: Map<string, Resolution>) {
  const views = new Map(session.canvas.links().map((l) => [l.id, l]));
  const ops: Op[] = [];
  for (const [id, r] of results) {
    const view = views.get(id);
    if (view && changes(view, r)) ops.push(refreshOp(view, r));
  }
  if (ops.length) session.apply(ops, { undo: false, viewing: true });
}

export function LinkWatcher({ session }: SlotProps) {
  const page = useCanvasView(session, (v) => v.page);
  // Read again on each revision: links made or broken change what is watched.
  useCanvasView(session, (v) => v.generation);
  const key = watchedKey(session, page);

  // The resolver makes this tab's element anchors through it while it shows (CANVAS-LINK-008).
  useEffect(() => {
    const tab = shownTab();
    if (!tab) return;
    setCanvasAnchors(tab, (place) => elementAnchor(session, place));
    return () => setCanvasAnchors(tab, undefined);
  }, [session]);

  useEffect(() => {
    const watched = JSON.parse(key) as [string, Parameters<typeof resolver.watch>[0]][];
    const pending = new Map<string, Resolution>();
    let queued = false;
    const stops = watched.map(([id, ref]) =>
      resolver.watch(ref, (r) => {
        pending.set(id, r);
        if (queued) return;
        queued = true;
        queueMicrotask(() => {
          queued = false;
          const results = new Map(pending);
          pending.clear();
          applyUpdates(session, results);
        });
      }),
    );
    return () => stops.forEach((stop) => stop());
  }, [session, key]);

  return null;
}
