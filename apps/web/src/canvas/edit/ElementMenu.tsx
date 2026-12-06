// The element context menu (CANVAS-EDIT-043): a right-click inside the selected frame asks the
// runtime what is under it (hit `context`, which reaches locked elements) and opens the element
// commands there. Items that would change a locked element are off.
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

/** A right-click passed back to the stage (nothing under it): marked so it is let through. */
const PASSED = new WeakSet<Event>();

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
    const show = async (frame: FrameEntry, local: { x: number; y: number }, at: MouseEvent) => {
      const picked = session.view.picked;
      const hit = await edit.bus(frame.id).request('uo:hit', {
        ...local,
        mode: 'context',
        picked: picked?.frame === frame.id ? [...picked.elements] : [],
      });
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
      open.current(
        at,
        contextEntries(
          ELEMENT_MENU.map((id) => (id === '-' ? '|' : id)),
          cx,
        ),
      );
    };
    const context = (e: MouseEvent) => {
      if (PASSED.has(e) || session.view.tool !== 'select') return;
      const p = designAt(edit.stage, e);
      const frame = frameAt(session, p, { locked: true });
      const view = session.view;
      const owns =
        frame &&
        (view.picked?.frame === frame.id ||
          (view.selection.length === 1 && view.selection[0] === frame.id));
      if (!frame || !owns) return;
      e.preventDefault();
      e.stopPropagation();
      void show(frame, toLocal(frame, p), e);
    };
    stage.addEventListener('contextmenu', context, true);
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
      stopContext();
    };
  }, [edit, session]);

  return menu.element;
}
