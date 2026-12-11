// spec: CANVAS-EDIT-033 (an image file dropped on a picked image replaces it, a video file on a
// picked video too; videos pasted go into the frame), CANVAS-IO-012 (other files dropped on the
// stage are imported where they land), CANVAS-IO-013 (font files become canvas fonts).
import { useEffect } from 'react';

import { showToast } from '../../editor/toast.tsx';
import { replaceImage, replaceSvg } from '../design/image.ts';
import { replaceVideo } from '../design/video.ts';
import { dropImport } from '../io/importCommands.ts';
import type { CanvasSession } from '../session.ts';
import { designAt } from '../stage/gestures.ts';
import { frameAt } from '../stage/frames.ts';
import { dropMedia, isVideoFile, pasteVideos } from './clipboard.ts';
import { editOf, toLocal } from './controller.ts';
import { inEditorOf } from '../inEditor.ts';
import { eventElement } from '../../shadow.ts';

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
        // Fonts alone (CANVAS-IO-013) insert nothing on the page and keep the selection.
        if (plan.ops.length > 0)
          session.apply(plan.ops, plan.frames.length ? { select: plan.frames } : {});
        if (plan.message) showToast(plan.message, session.editor);
      };
      const picked = session.view.picked;
      const frame = frameAt(session, at);
      // Pictures dropped on a page's frame go into it, where they land, as a paste would.
      const into = frame && !frame.standalone ? frame : undefined;
      const media =
        files.length > 0 && files.every((f) => f.type.startsWith('image/') || isVideoFile(f));
      const fallback = () => (into && media ? dropMedia(session, into.id, files, at) : land());
      const video = !!file && isVideoFile(file);
      // One picture on a picked image under the pointer replaces it, and one video a picked
      // video. The picked boxes say which: a caption or shade drawn over the picture does not
      // turn the drop into an insert.
      if (
        file &&
        files.length === 1 &&
        (file.type.startsWith('image/') || video) &&
        picked &&
        frame?.id === picked.frame
      ) {
        void (async () => {
          const bus = edit.bus(frame.id);
          const local = toLocal(frame, at);
          const under = picked.elements.filter((id) => {
            const r = edit.state.boxes.get(id)?.rect;
            return (
              !!r &&
              local.x >= r.x &&
              local.x <= r.x + r.width &&
              local.y >= r.y &&
              local.y <= r.y + r.height
            );
          });
          if (under.length === 0) {
            const hit = await bus.request('uo:hit', {
              ...local,
              mode: 'click',
              picked: [...picked.elements],
            });
            if (hit && picked.elements.includes(hit.id)) under.push(hit.id);
          }
          const infos =
            under.length > 0 ? ((await bus.request('uo:inspect', { elements: under })) ?? []) : [];
          if (video) {
            const shown = infos.findLast((i) => i.tag === 'video');
            if (shown) {
              try {
                await replaceVideo(edit, frame.id, shown.id, file);
              } catch (error) {
                showToast(error instanceof Error ? error.message : String(error), session.editor);
              }
              return;
            }
            await fallback();
            return;
          }
          const info = infos.findLast((i) => i.image || i.tag === 'svg');
          if (info?.image) {
            await replaceImage(edit, frame.id, info, info.image, file);
            return;
          }
          if (info) {
            await replaceSvg(edit, frame.id, info, file);
            return;
          }
          await fallback();
        })();
        return;
      }
      void fallback();
    };
    // A paste event with video files (the Async Clipboard API reads no video): into the
    // picked or selected frame, as pictures paste.
    const paste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.files ?? []);
      const target = eventElement(e);
      if (session.viewing || files.length === 0 || !files.every(isVideoFile)) return;
      // A paste in another editor is that editor's.
      if (!inEditorOf(stage, e)) return;
      if (target?.closest('input, textarea, [contenteditable]')) return;
      const view = session.view;
      const at =
        view.picked?.frame ?? (view.selection.length === 1 ? view.selection[0] : undefined);
      const into = at ? session.canvas.frames().find((f) => f.id === at) : undefined;
      if (!into || into.standalone) return;
      e.preventDefault();
      void pasteVideos(session, into.id, files);
    };
    stage.addEventListener('dragover', over);
    stage.addEventListener('drop', drop);
    window.addEventListener('paste', paste);
    return () => {
      stage.removeEventListener('dragover', over);
      stage.removeEventListener('drop', drop);
      window.removeEventListener('paste', paste);
    };
  }, [edit, session]);
}
