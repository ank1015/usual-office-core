// The file features' commands (CANVAS-IO): Export…, Print, Copy as PNG, and the imports.

import { openDialog } from '../../editor/ribbon/hosts.tsx';
import { showToast } from '../../editor/toast.tsx';
import { actions } from '../actions.ts';
import { copyCommand, pasteCommand } from './clipboard.ts';
import type { CanvasSession } from '../session.ts';
import { exportSource } from './context.ts';
import { ExportDialog } from './ExportDialog.tsx';
import type { ExportFormat } from './exportNames.ts';
import { ExportRefused, exportElement, exportFrames } from './exportFrames.ts';
import { exportSettings } from './exportSettings.ts';
import { insertImport, insertPicture } from './importCommands.ts';
import { printPage } from './PrintPreview.tsx';

/** Opens the Export dialog, with a format chosen ("Download as PNG Image") or the last one. */
export function openExport(session: CanvasSession, format?: ExportFormat) {
  openDialog((close) => <ExportDialog session={session} format={format} close={close} />);
}

/**
 * Copy as PNG (CANVAS-IO-008): the picked element, else the one selected frame, else One Image
 * of the selected frames, at the remembered scale. The clipboard is written at once with an
 * image still being made, so Safari allows it.
 */
export function copyAsPng(session: CanvasSession): Promise<void> {
  const { view } = session;
  const source = exportSource(session);
  const scale = exportSettings().scale;
  const picked = view.picked?.elements.length === 1 ? view.picked : null;
  const made = (async () => {
    const result = picked
      ? await exportElement({
          source,
          frame: picked.frame,
          element: picked.elements[0] ?? '',
          name: 'Element',
          format: 'png',
          scale,
        })
      : await exportFrames({
          source,
          frames: view.selection,
          format: 'png',
          scale,
          oneImage: view.selection.length > 1,
          page: {
            name: 'Page',
            background: session.canvas.pages().find((p) => p.id === view.page)?.background,
          },
        });
    const blob = result.files[0]?.blob;
    if (!blob) throw new ExportRefused('Nothing to copy.');
    return blob;
  })();
  return navigator.clipboard
    .write([new ClipboardItem({ 'image/png': made })])
    .catch((error: unknown) =>
      made.then(
        () => {
          throw error;
        },
        (failure: unknown) => {
          throw failure;
        },
      ),
    )
    .catch((failure: unknown) => {
      showToast(failure instanceof Error ? failure.message : String(failure));
    });
}

const somethingChosen = ({ session }: { session: CanvasSession }) =>
  session.view.selection.length > 0 || (session.view.picked?.elements.length ?? 0) > 0;

export function register() {
  actions.register({
    id: 'file.export',
    label: 'Export…',
    group: 'File',
    keys: ['Mod+Shift+e'],
    keywords: ['png', 'jpg', 'svg', 'pdf', 'html', 'download'],
    enabled: ({ session }) => session.canvas.frames({ page: session.view.page }).length > 0,
    run: ({ session }) => openExport(session),
  });
  actions.register({
    id: 'file.print',
    label: 'Print',
    group: 'File',
    keys: ['Mod+p'],
    anywhere: true,
    enabled: ({ session }) => session.canvas.frames({ page: session.view.page }).length > 0,
    run: ({ session }) => printPage(session),
  });
  actions.register(
    {
      id: 'edit.cut',
      label: 'Cut',
      menu: 'edit',
      section: 'clipboard',
      order: 200,
      group: 'Edit',
      keys: ['Mod+x'],
      edits: true,
      enabled: somethingChosen,
      run: (cx) => copyCommand(cx, 'cut'),
    },
    {
      id: 'edit.copy',
      label: 'Copy',
      menu: 'edit',
      section: 'clipboard',
      order: 210,
      group: 'Edit',
      keys: ['Mod+c'],
      enabled: somethingChosen,
      run: (cx) => copyCommand(cx, 'copy'),
    },
    {
      id: 'edit.paste',
      label: 'Paste',
      menu: 'edit',
      section: 'clipboard',
      order: 220,
      group: 'Edit',
      keys: ['Mod+v'],
      edits: true,
      run: (cx) => pasteCommand(cx, 'paste'),
    },
    {
      id: 'edit.pasteOver',
      label: 'Paste Over',
      menu: 'edit',
      section: 'clipboard',
      order: 230,
      group: 'Edit',
      keys: ['Mod+Shift+v'],
      edits: true,
      enabled: ({ session }) => session.view.selection.length > 0,
      run: (cx) => pasteCommand(cx, 'over'),
    },
    {
      id: 'edit.pasteReplace',
      label: 'Paste to Replace',
      menu: 'edit',
      section: 'clipboard',
      order: 240,
      group: 'Edit',
      keys: ['Mod+Shift+r'],
      edits: true,
      enabled: ({ session }) => session.view.selection.length > 0,
      run: (cx) => pasteCommand(cx, 'replace'),
    },
  );
  actions.register({
    id: 'edit.copyAsPng',
    label: 'Copy as PNG',
    menu: 'edit',
    section: 'clipboard',
    order: 250,
    group: 'Edit',
    keys: ['Mod+Shift+c'],
    enabled: ({ session }) =>
      session.view.selection.length > 0 || (session.view.picked?.elements.length ?? 0) === 1,
    run: ({ session }) => copyAsPng(session),
  });
  actions.register({
    id: 'insert.picture',
    label: 'Picture…',
    menu: 'insert',
    section: 'files',
    order: 200,
    group: 'Insert',
    keys: ['Mod+Shift+k'],
    edits: true,
    keywords: ['image', 'svg', 'photo'],
    run: ({ session }) => insertPicture(session),
  });
  actions.register({
    id: 'insert.import',
    label: 'Import…',
    menu: 'insert',
    section: 'files',
    order: 210,
    group: 'Insert',
    edits: true,
    keywords: ['html', 'svg', 'picture', 'file'],
    run: ({ session }) => insertImport(session),
  });
}
