// What the Export dialog runs (CANVAS-IO-003 … -009): the ticked frames as PNG, JPG, SVG or HTML
// files, or as One Image, then downloaded as one file or one zip.

import { saveBlob } from '../../editor/ribbon/download.ts';
import {
  type ExportFormat,
  clipToFrame,
  exportFileName,
  fitScale,
  scaleLabel,
  unionBounds,
  uniqueNames,
  unreadMessage,
  zipName,
} from './exportNames.ts';
import {
  type ExportSource,
  type Inlined,
  type Unread,
  drawFrame,
  drawOneImage,
  frameHtmlFile,
  inlineDocument,
  noneUnread,
  oneImageSvg,
  snapshotFrame,
} from './frameImage.ts';
import { zipFiles } from './zip.ts';

export type FileFormat = Exclude<ExportFormat, 'pdf'>;

export type ExportRequest = {
  source: ExportSource;
  /** Frame ids, in the dialog's (reading) order. */
  frames: readonly string[];
  format: FileFormat;
  scale: number;
  oneImage?: boolean | undefined;
  /** The page, for One Image's name and background. */
  page: { name: string; background?: string | null | undefined };
  signal?: AbortSignal | undefined;
};

export type ExportedFile = { name: string; blob: Blob };
export type ExportResult = {
  files: ExportedFile[];
  /** What to say when done: a lowered scale, what could not be read. */
  notes: string[];
  unread: Unread;
};

export class ExportRefused extends Error {}
export const TOO_LARGE = 'This is too large to export as one image.';
export const OUTSIDE = 'This layer is outside its frame.';

function merge(into: Unread, from: Unread) {
  for (const kind of ['pictures', 'stylesheets', 'fonts'] as const) {
    for (const url of from[kind]) if (!into[kind].includes(url)) into[kind].push(url);
  }
}

const loweredNote = (scale: number) => `Exported at ${scaleLabel(scale)} to fit.`;

/** The files of one export. Throws `ExportRefused` with the message to show. */
export async function exportFrames(request: ExportRequest): Promise<ExportResult> {
  const { source, format, signal } = request;
  const unread = noneUnread();
  const notes: string[] = [];
  const files: ExportedFile[] = [];
  const entries = request.frames.map((id) => source.canvas.frame(id));
  const raster = format === 'png' || format === 'jpg';

  if (format === 'html') {
    for (const entry of entries) {
      const file = await frameHtmlFile(source, entry.id, signal);
      merge(unread, file.unread);
      files.push({
        name: exportFileName(entry.name, 'html'),
        blob: new Blob([file.html], { type: 'text/html;charset=utf-8' }),
      });
    }
  } else if (request.oneImage && entries.length > 1) {
    // Stack order: the page's frames as the engine lists them, bottom first.
    const order = new Map(
      source.canvas.frames({ page: entries[0]?.page ?? '' }).map((f, i) => [f.id, i]),
    );
    const stacked = entries.toSorted((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
    let scale = 1;
    if (raster) {
      const fitted = fitScale(unionBounds(stacked), request.scale);
      if ('refused' in fitted) throw new ExportRefused(TOO_LARGE);
      scale = fitted.scale;
      if (fitted.lowered) notes.push(loweredNote(scale));
    }
    const placed: { inlined: Inlined; box: (typeof stacked)[number] }[] = [];
    for (const entry of stacked) {
      const inlined = await inlineDocument(await snapshotFrame(source, entry.id, { signal }), {
        signal,
      });
      merge(unread, inlined.unread);
      placed.push({ inlined, box: entry });
    }
    const background = request.page.background ?? undefined;
    const blob = raster
      ? await drawOneImage(placed, { scale, type: format, background, signal })
      : new Blob([oneImageSvg(placed, background)], { type: 'image/svg+xml;charset=utf-8' });
    files.push({ name: exportFileName(request.page.name, format, scale), blob });
  } else {
    for (const entry of entries) {
      let scale = 1;
      if (raster) {
        const fitted = fitScale(entry, request.scale);
        if ('refused' in fitted) throw new ExportRefused(TOO_LARGE);
        scale = fitted.scale;
        if (fitted.lowered && !notes.includes(loweredNote(scale))) notes.push(loweredNote(scale));
      }
      const snapshot = await snapshotFrame(source, entry.id, { signal });
      const inlined = await inlineDocument(snapshot, { signal });
      merge(unread, inlined.unread);
      const blob = raster
        ? await drawFrame(inlined, snapshot, { scale, type: format, signal })
        : new Blob([inlined.svg], { type: 'image/svg+xml;charset=utf-8' });
      // spec: a lowered scale names the file by the scale it was drawn at.
      files.push({ name: exportFileName(entry.name, format, scale), blob });
    }
  }
  const said = unreadMessage({
    pictures: unread.pictures.length,
    stylesheets: unread.stylesheets.length,
    fonts: unread.fonts.length,
  });
  if (said) notes.push(said);
  return { files, notes, unread };
}

/**
 * One element of a frame (CANVAS-IO-008): the frame's export image cropped to the element's box
 * as the frame measures it, rounded outward and cut to the frame.
 */
export async function exportElement(request: {
  source: ExportSource;
  frame: string;
  element: string;
  /** The element's layer name. */
  name: string;
  format: 'png' | 'jpg' | 'svg';
  scale: number;
  signal?: AbortSignal | undefined;
}): Promise<ExportResult> {
  const { source, format, signal } = request;
  const entry = source.canvas.frame(request.frame);
  const snapshot = await snapshotFrame(source, request.frame, { element: request.element, signal });
  const clip = snapshot.rect ? clipToFrame(snapshot.rect, entry) : null;
  if (!clip) throw new ExportRefused(OUTSIDE);
  const inlined = await inlineDocument(snapshot, { signal });
  const notes: string[] = [];
  const base = `${entry.name} - ${request.name}`;
  let blob: Blob;
  let scale = 1;
  if (format === 'svg') {
    const svg = inlined.svg.replace(
      / width="[^"]*" height="[^"]*" viewBox="[^"]*"/,
      ` width="${clip.width}" height="${clip.height}" viewBox="${clip.x} ${clip.y} ${clip.width} ${clip.height}"`,
    );
    blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  } else {
    const fitted = fitScale(clip, request.scale);
    if ('refused' in fitted) throw new ExportRefused(TOO_LARGE);
    scale = fitted.scale;
    if (fitted.lowered) notes.push(loweredNote(scale));
    blob = await drawFrame(inlined, snapshot, { scale, type: format, clip, signal });
  }
  const said = unreadMessage({
    pictures: inlined.unread.pictures.length,
    stylesheets: inlined.unread.stylesheets.length,
    fonts: inlined.unread.fonts.length,
  });
  if (said) notes.push(said);
  return {
    files: [{ name: exportFileName(base, format, scale), blob }],
    notes,
    unread: inlined.unread,
  };
}

/** The files as one download: a file as itself, several as "<tab> - <page>.zip". */
export async function downloadFiles(files: readonly ExportedFile[], tab: string, page: string) {
  const [only] = files;
  if (only && files.length === 1) {
    saveBlob(only.blob, only.name);
    return only.name;
  }
  const names = uniqueNames(files.map((f) => f.name));
  const entries = await Promise.all(
    files.map(async (file, i) => ({
      name: names[i] ?? file.name,
      bytes: new Uint8Array(await file.blob.arrayBuffer()),
    })),
  );
  const name = zipName(tab, page);
  saveBlob(new Blob([zipFiles(entries) as BlobPart], { type: 'application/zip' }), name);
  return name;
}
