// spec: CANVAS-EDIT-033 (an image file dropped on a picked image replaces it), CANVAS-IO-016
// (other files dropped on the stage are imported where they land).
import { useEffect } from 'react';

import { showToast } from '../../editor/toast.tsx';
import { replaceImage } from '../design/image.ts';
import { dropImport } from '../io/importCommands.ts';
import type { CanvasSession } from '../session.ts';
import { designAt } from '../stage/gestures.ts';
import { frameAt } from '../stage/frames.ts';
import { editOf, toLocal } from './controller.ts';

const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') === true;

export function useFileDrop(session: CanvasSession): void {
  const edit = editOf(session);
  useEffect(() => {
    const stage = edit.stage.element;
    if (!stage) return;
    const over = (e: DragEvent) => {
      if (!hasFiles(e) || session.viewing) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const drop = (e: DragEvent) => {
      const data = e.dataTransfer;
      if (!data || !hasFiles(e) || session.viewing) return;
      e.preventDefault();
      e.stopPropagation();
      const at = designAt(edit.stage, e);
      const files = Array.from(data.files);
      const [file] = files;
      // The import reads the dropped entries now, before anything is awaited.
      const planned = dropImport(session.canvas, session.view.page, data, at);
      const land = async () => {
        const plan = await planned;
        if (plan.ops.length > 0) session.apply(plan.ops, { select: plan.frames });
        if (plan.message) showToast(plan.message);
      };
      const picked = session.view.picked;
      const frame = frameAt(session, at);
      // One picture on the picked image under the pointer replaces it.
      if (
        file &&
        files.length === 1 &&
        file.type.startsWith('image/') &&
        picked &&
        frame?.id === picked.frame
      ) {
        void (async () => {
          const bus = edit.bus(frame.id);
          const hit = await bus.request('uo:hit', {
            ...toLocal(frame, at),
            mode: 'click',
            picked: [...picked.elements],
          });
          if (hit && picked.elements.includes(hit.id)) {
            const [info] = (await bus.request('uo:inspect', { elements: [hit.id] })) ?? [];
            if (info?.image) {
              await replaceImage(edit, frame.id, info, info.image, file);
              return;
            }
          }
          await land();
        })();
        return;
      }
      void land();
    };
    stage.addEventListener('dragover', over);
    stage.addEventListener('drop', drop);
    return () => {
      stage.removeEventListener('dragover', over);
      stage.removeEventListener('drop', drop);
    };
  }, [edit, session]);
}
