// What the Design pane shows (CANVAS-EDIT-011): the picked elements read with `uo:inspect`
// 120 ms after the pick changes, and again after each batch, load or text change. While a new
// pick is read, the previous values stay for up to 400 ms.
import { useEffect, useRef, useState } from 'react';

import type { EditController } from '../edit/controller.ts';
import type { ElementInfo, Rect } from '../runtime/protocol.ts';

export const INSPECT_DELAY_MS = 120;
export const KEEP_PREVIOUS_MS = 400;

/** The picked elements' infos, and their parents' boxes (X and Y read from them). */
export type Reading = { infos: ElementInfo[]; parents: ReadonlyMap<string, Rect> };

type Read = Reading & { key: string };

/** The box X and Y are measured from: the parent's, or the frame's for a `body` child. */
export function parentOrigin(info: ElementInfo, parents: ReadonlyMap<string, Rect>): Rect | null {
  const p = info.parent;
  if (!p || p.id === null || p.tag === 'body' || p.tag === 'html') return null;
  return parents.get(p.id) ?? null;
}

export function useInspect(
  edit: EditController,
  frame: string,
  ids: readonly string[],
): Reading | null {
  const key = `${frame}:${ids.join(',')}`;
  const [read, setRead] = useState<Read | null>(null);
  const [expired, setExpired] = useState<string | null>(null);
  const lastChangeAt = useRef(0);

  useEffect(() => {
    let live = true;
    let seq = 0;
    const list = key
      .slice(frame.length + 1)
      .split(',')
      .filter(Boolean);
    if (!frame || list.length === 0) return;
    const request = async () => {
      seq += 1;
      const mine = seq;
      const bus = edit.bus(frame);
      const infos = await bus.request('uo:inspect', { elements: list });
      if (!live || mine !== seq || !infos) return;
      const parents = new Map<string, Rect>();
      const missing: string[] = [];
      for (const i of infos) {
        const p = i.parent;
        if (!p?.id || p.tag === 'body' || p.tag === 'html') continue;
        if (p.rect) parents.set(p.id, p.rect);
        else if (!missing.includes(p.id)) missing.push(p.id);
      }
      if (missing.length > 0) {
        const located = await bus.request('uo:locate', { elements: missing });
        if (!live || mine !== seq) return;
        for (const l of located ?? []) if (l.rect) parents.set(l.id, l.rect);
      }
      setRead({ key, infos, parents });
    };
    // Single-click picks inspect immediately (0ms lag); rapid scrubbing (marquee/arrow keys) debounces.
    const now = performance.now();
    const rapid = now - lastChangeAt.current < INSPECT_DELAY_MS;
    lastChangeAt.current = now;
    const first = rapid ? setTimeout(() => void request(), INSPECT_DELAY_MS) : undefined;
    if (!rapid) void request();
    const keep = setTimeout(() => setExpired(key), KEEP_PREVIOUS_MS);
    const off = edit.onLayout(() => void request());
    return () => {
      live = false;
      clearTimeout(first);
      clearTimeout(keep);
      off();
    };
  }, [edit, frame, key]);

  if (read?.key === key) return read;
  return expired === key ? null : read;
}
