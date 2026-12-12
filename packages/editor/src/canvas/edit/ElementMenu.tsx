// The element context menu (CANVAS-EDIT-043): a right-click on a frame asks the runtime what is
// under it (hit `context`, which reaches locked elements) and opens the element commands there,
// whether or not the frame was selected; with nothing under it, the frame's menu opens. The
// menu waits for the frame's answer (a frame still loading answers once it is ready), and a
// press made meanwhile drops it. Items that would change a locked element are off.
import type { FrameEntry } from '@usual-office/core/canvas';
import { useEffect, useRef } from 'react';

import type { ActionContext } from '../actions.ts';
import type { CanvasSession } from '../session.ts';
import { contextEntries } from '../shell/CanvasEditor.tsx';
import { useContextMenu } from '../shell/ContextMenu.tsx';
import { designAt } from '../stage/gestures.ts';
import { frameAt } from '../stage/frames.ts';
import { ELEMENT_MENU } from './actions.ts';
import { editOf, toLocal } from './controller.ts';
import { extensionEntries } from '../../extensions/registry.ts';

/** A right-click passed back to the stage (nothing under it): marked so it is let through. */
// By event: each event is one editor's.
const PASSED = new WeakSet<Event>();

/** How long a right-click waits for the frame to say what is under it. */
export const HIT_MS = 5000;

/** Resolves when the frame's runtime is connected, or after `ms`. */
function ready(bus: { ready: boolean; onReady: (f: () => void) => () => void }, ms: number) {
  if (bus.ready) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const stop = bus.onReady(() => {
      clearTimeout(timer);
      stop();
      resolve();
    });
    const timer = setTimeout(() => {
      stop();
      resolve();
    }, ms);
  });
}

export function useElementMenu(session: CanvasSession) {
  const menu = useContextMenu();
  const edit = editOf(session);
  const open = useRef(menu.open);
  useEffect(() => {
    open.current = menu.open;
  });

  useEffect(() => {
    const stage = edit.stage.element;
    if (!stage) return;
    // Each right-click and press counts; an answer for an older one is dropped.
    let asked = 0;
    const show = async (frame: FrameEntry, local: { x: number; y: number }, at: MouseEvent) => {
      const ask = ++asked;
      const bus = edit.bus(frame.id);
      const started = performance.now();
      await ready(bus, HIT_MS);
      const picked = session.view.picked;
      const hit = await bus.request(
        'uo:hit',
        {
          ...local,
          mode: 'context',
          picked: picked?.frame === frame.id ? [...picked.elements] : [],
        },
        Math.max(0, HIT_MS - (performance.now() - started)),
      );
      if (ask !== asked) return;
      if (!hit) {
        const again = new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          clientX: at.clientX,
          clientY: at.clientY,
        });
        PASSED.add(again);
        (at.target instanceof Element ? at.target : stage).dispatchEvent(again);
        return;
      }
      if (!(picked?.frame === frame.id && picked.elements.includes(hit.id)))
        edit.pick(frame.id, [hit.id]);
      const cx: ActionContext = { session, source: 'context' };
      const added = extensionEntries(session.editor, 'canvas.element');
      open.current(at, [
        ...contextEntries(
          ELEMENT_MENU.map((id) => (id === '-' ? '|' : id)),
          cx,
        ),
        ...(added.length > 0 ? [{ type: 'divider' as const }, ...added] : []),
      ]);
    };
    const context = (e: MouseEvent) => {
      if (PASSED.has(e) || session.view.tool !== 'select') return;
      const p = designAt(edit.stage, e);
      const frame = frameAt(session, p, { locked: true });
      if (!frame) return;
      const view = session.view;
      const owns =
        view.picked?.frame === frame.id ||
        (view.selection.length === 1 && view.selection[0] === frame.id);
      // One of several selected frames, or a locked frame not chosen: the frame menu
      // (CANVAS-STAGE-031).
      if (
        !owns &&
        (frame.locked || (view.selection.length > 1 && view.selection.includes(frame.id)))
      )
        return;
      e.preventDefault();
      e.stopPropagation();
      void show(frame, toLocal(frame, p), e);
    };
    const press = () => {
      asked += 1;
    };
    stage.addEventListener('contextmenu', context, true);
    stage.addEventListener('pointerdown', press, true);
    // A right-click while text is edited ends it in the frame, which says where.
    const stopContext = edit.setContextHandler((frame, local) => {
      const rect = edit.stage.element?.getBoundingClientRect();
      const camera = session.view.camera;
      const turn = ((frame.rotation || 0) * Math.PI) / 180;
      const dx = local.x - frame.width / 2;
      const dy = local.y - frame.height / 2;
      const design = {
        x: frame.x + frame.width / 2 + dx * Math.cos(turn) - dy * Math.sin(turn),
        y: frame.y + frame.height / 2 + dx * Math.sin(turn) + dy * Math.cos(turn),
      };
      const at = new MouseEvent('contextmenu', {
        clientX: (rect?.left ?? 0) + camera.x + design.x * camera.zoom,
        clientY: (rect?.top ?? 0) + camera.y + design.y * camera.zoom,
      });
      void show(frame, local, at);
    });
    return () => {
      stage.removeEventListener('contextmenu', context, true);
      stage.removeEventListener('pointerdown', press, true);
      stopContext();
    };
  }, [edit, session]);

  return menu.element;
}
