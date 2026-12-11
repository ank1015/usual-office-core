// The file features' commands (CANVAS-IO): Export…, Print, Copy as PNG, and the imports.

import { lazy, Suspense } from 'react';

import { openDialog } from '../../editor/ribbon/hosts.tsx';
import { preferencesOf } from '../../host.tsx';
import { showToast } from '../../editor/toast.tsx';
import { actions } from '../actions.ts';
import { pageMedia } from '../edit/clipboard.ts';
import type { CanvasSession } from '../session.ts';
import { exportSource } from './context.ts';
import type { ExportFormat } from './exportNames.ts';
import { ExportRefused, exportElement, exportFrames } from './exportFrames.ts';
import { exportSettings } from './exportSettings.ts';
import {
  insertImport,
  insertPicture,
  insertVideo,
  pickPictures,
  pickVideos,
} from './importCommands.ts';

const LazyExportDialog = lazy(() =>
  import('./ExportDialog.tsx').then((m) => ({ default: m.ExportDialog })),
);

/** Opens the Export dialog lazily, with a format chosen or the last one. */
export function openExport(session: CanvasSession, format?: ExportFormat) {
  openDialog(
    (close) => (
      <Suspense fallback={null}>
        <LazyExportDialog session={session} format={format} close={close} />
      </Suspense>
    ),
    session.editor,
  );
}

/** Opens the Print preview lazily without pulling PrintPreview into CanvasChunk. */
export function openPrintPage(session: CanvasSession) {
  void import('./PrintPreview.tsx').then(({ printPage }) => printPage(session));
}

/**
 * Copy as PNG (CANVAS-IO-008): the picked element, else the one selected frame, else One Image
 * of the selected frames, at the remembered scale. The clipboard is written at once with an
 * image still being made, so Safari allows it.
 */
export function copyAsPng(session: CanvasSession): Promise<void> {
  const { view } = session;
  const source = exportSource(session);
  const scale = exportSettings(preferencesOf(session.editor)).scale;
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
      showToast(failure instanceof Error ? failure.message : String(failure), session.editor);
    });
}

export function register() {
  actions.register({
    id: 'file.export',
    label: 'Export…',
    group: 'File',
    keys: ['Mod+Shift+e'],
    keywords: ['png', 'jpg', 'svg', 'pdf', 'html', 'download'],
    enabled: ({ session }) => session.mirror.framesOnPage(session.view.page).length > 0,
    run: ({ session }) => openExport(session),
  });
  actions.register({
    id: 'file.print',
    label: 'Print',
    group: 'File',
    keys: ['Mod+p'],
    anywhere: true,
    enabled: ({ session }) => session.mirror.framesOnPage(session.view.page).length > 0,
    run: ({ session }) => openPrintPage(session),
  });
  actions.register({
    id: 'edit.copyPng',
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
    // An HTML tab's pictures go into its page (HTML-MODEL-001).
    run: async ({ session }) =>
      session.page ? pageMedia(session, await pickPictures()) : insertPicture(session),
  });
  actions.register({
    id: 'insert.video',
    label: 'Video…',
    menu: 'insert',
    section: 'files',
    order: 205,
    group: 'Insert',
    edits: true,
    keywords: ['movie', 'mp4', 'webm'],
    run: async ({ session }) =>
      session.page ? pageMedia(session, await pickVideos()) : insertVideo(session),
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
  actions.register({
    id: 'insert.storybook',
    label: 'Storybook…',
    menu: 'insert',
    section: 'files',
    order: 220,
    group: 'Insert',
    edits: true,
    keywords: ['components', 'design system', 'import'],
    run: ({ session }) =>
      void import('./storybook/StorybookDialog.tsx').then(({ openStorybook }) =>
        openStorybook(session),
      ),
  });
}
