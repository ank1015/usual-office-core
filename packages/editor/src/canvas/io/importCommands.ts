// How files reach `importFiles` (CANVAS-IO-012): Insert › Picture…, Video… and Import…, a drop
// on the stage (folders included), and a paste. The stage calls `importDropped` and
// `importPasted`. Font files among them ask for the faces not read (CANVAS-IO-013).

import { showToast } from '../../editor/toast.tsx';
import type { CanvasSession } from '../session.ts';
import { stageCenter } from './context.ts';
import { askFontFaces } from './FontFaceDialog.tsx';
import type { Canvas, Op } from '@usual-office/core/canvas';

import {
  type Incoming,
  importFiles,
  importMessage,
  planImport,
  incomingFile,
  incomingText,
  isHtmlText,
  isSvgText,
} from './importFiles.ts';

const PICTURES =
  'image/png,image/jpeg,image/gif,image/webp,image/avif,.png,.jpg,.jpeg,.gif,.webp,.avif';
const SVG = 'image/svg+xml,.svg';
const HTML = 'text/html,.html,.htm';
export const VIDEOS = 'video/mp4,video/webm,.mp4,.m4v,.webm';
const FONTS = 'font/woff2,font/woff,font/ttf,font/otf,.woff2,.woff,.ttf,.otf';

async function land(
  session: CanvasSession,
  files: Incoming[],
  center: { x: number; y: number },
  unnamed: string,
) {
  if (files.length === 0) return;
  try {
    const result = await importFiles(session, files, {
      center,
      unnamed,
      askFaces: (asks) => askFontFaces(asks, session.editor),
    });
    if (result.message) showToast(result.message, session.editor);
  } catch (error) {
    showToast(importError(error), session.editor);
  }
}

/** The toast of an import that failed as a whole (a file system or engine error). */
const importError = (error: unknown) =>
  `The import failed: ${error instanceof Error ? error.message : String(error)}`;

/** The picker's input while it is open, in the document so a test driver can set its files. */
// Per page by nature: the browser shows one file picker at a time.
let picking: { input: HTMLInputElement; done: (files: File[]) => void } | null = null;

/** Opens the system's file picker; `accept` as an input takes it. */
function pick(accept: string, multiple: boolean, label: string): Promise<File[]> {
  // One picker at a time: an earlier one left open without a cancel event ends empty.
  picking?.done([]);
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.setAttribute('aria-label', label);
    // Out of sight and of the layout, but attached (not `display: none`), as a driver needs.
    input.style.cssText =
      'position: fixed; left: 0; top: 0; width: 1px; height: 1px; opacity: 0; pointer-events: none;';
    input.tabIndex = -1;
    const done = (files: File[]) => {
      input.remove();
      if (picking?.input === input) picking = null;
      resolve(files);
    };
    input.addEventListener('change', () => done(Array.from(input.files ?? [])), { once: true });
    input.addEventListener('cancel', () => done([]), { once: true });
    document.body.append(input);
    picking = { input, done };
    input.click();
  });
}

/** Insert › Picture…'s picker: pictures and SVG. */
export const pickPictures = () => pick(`${PICTURES},${SVG}`, true, 'Picture');

/** Insert › Video…'s picker: MP4 and WebM files. */
export const pickVideos = () => pick(VIDEOS, true, 'Video');

/** Insert › Picture… (⇧⌘K): pictures and SVG. */
export async function insertPicture(session: CanvasSession) {
  const files = await pickPictures();
  await land(session, files.map(incomingFile), stageCenter(session), 'Pasted image');
}

/** Insert › Video…: MP4 and WebM files. */
export async function insertVideo(session: CanvasSession) {
  const files = await pickVideos();
  await land(session, files.map(incomingFile), stageCenter(session), 'Video');
}

/** Opens the system's file picker for one file (Replace…, a poster), attached as Insert's is. */
export async function pickFile(accept: string, label: string): Promise<File | undefined> {
  return (await pick(accept, false, label))[0];
}

/** Insert › Import…: pictures, videos, SVG, HTML and font files, several at once. */
export async function insertImport(session: CanvasSession) {
  const files = await pick(`${PICTURES},${VIDEOS},${SVG},${HTML},${FONTS}`, true, 'Import');
  await land(session, files.map(incomingFile), stageCenter(session), 'Pasted image');
}

/** Every file of a drop, folders read through, each with its path inside the drop. */
export async function droppedFiles(data: DataTransfer): Promise<Incoming[]> {
  const entries = Array.from(data.items)
    .map((item) => (item.kind === 'file' ? item.webkitGetAsEntry?.() : null))
    .filter((entry): entry is FileSystemEntry => !!entry);
  if (entries.length === 0) return Array.from(data.files, incomingFile);
  const out: Incoming[] = [];
  const read = async (entry: FileSystemEntry, path: string): Promise<void> => {
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) =>
        (entry as FileSystemFileEntry).file(resolve, reject),
      );
      out.push({ ...incomingFile(file), path: `${path}${file.name}` });
      return;
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
        reader.readEntries(resolve, reject),
      );
      if (batch.length === 0) break;
      for (const child of batch) await read(child, `${path}${entry.name}/`);
    }
  };
  for (const entry of entries) await read(entry, '');
  return out;
}

/** Files dropped on the stage at a design point (pictures into frames are CANVAS-EDIT's). */
export async function importDropped(
  session: CanvasSession,
  data: DataTransfer,
  at: { x: number; y: number },
) {
  let files: Incoming[];
  try {
    files = await droppedFiles(data);
  } catch (error) {
    showToast(importError(error), session.editor);
    return;
  }
  await land(session, files, at, 'Dropped image');
}

/** The batch an import makes, for a caller that applies it itself (one undo step). */
export type ImportPlan = {
  ops: Op[];
  /** The new frames, to select once applied. */
  frames: string[];
  /** The fonts added and the files that failed, for a toast; undefined when none. */
  message: string | undefined;
};

/** What a paste holds to import: files, else SVG text, else an HTML file's text. */
function pastedFiles(data: DataTransfer): { files: Incoming[]; unnamed: string } | undefined {
  const files = Array.from(data.files);
  if (files.length) return { files: files.map(incomingFile), unnamed: 'Pasted image' };
  const text = data.getData('text/plain');
  if (text && isSvgText(text))
    return { files: [incomingText(text, '', 'image/svg+xml')], unnamed: 'Vector' };
  if (text && isHtmlText(text))
    return { files: [incomingText(text, '', 'text/html')], unnamed: 'Pasted HTML' };
  return undefined;
}

async function plan(
  canvas: Canvas,
  page: string,
  files: Incoming[],
  center: { x: number; y: number },
  unnamed: string,
): Promise<ImportPlan> {
  try {
    const planned = await planImport(canvas, page, files, {
      center,
      unnamed,
      askFaces: askFontFaces,
    });
    return {
      ops: planned.ops,
      frames: planned.frames,
      message: importMessage(planned.failures, planned.fonts),
    };
  } catch (error) {
    return { ops: [], frames: [], message: importError(error) };
  }
}

/**
 * Clipboard data as an import (CANVAS-IO-012, -016): pictures, SVG and HTML files, SVG text (a
 * vector named "Vector") or an HTML file's text ("Pasted HTML"), as one batch of frames and
 * assets centred on `center` (design px) on `page`. Reads `data` before it returns (call it in
 * the paste event); undefined when the data holds none of these.
 */
export function clipboardImport(
  canvas: Canvas,
  page: string,
  data: DataTransfer,
  center: { x: number; y: number },
): Promise<ImportPlan> | undefined {
  const pasted = pastedFiles(data);
  return pasted ? plan(canvas, page, pasted.files, center, pasted.unnamed) : undefined;
}

/**
 * Dropped files (folders read through) as an import centred on the drop point. Reads `data`'s
 * entries before its first await (call it in the drop event).
 */
export function dropImport(
  canvas: Canvas,
  page: string,
  data: DataTransfer,
  at: { x: number; y: number },
): Promise<ImportPlan> {
  const files = droppedFiles(data);
  return files.then(
    (list) => plan(canvas, page, list, at, 'Dropped image'),
    (error: unknown) => ({ ops: [], frames: [], message: importError(error) }),
  );
}

/**
 * A paste on the page: files, else SVG text (a vector named "Vector"), else the text of an HTML
 * file ("Pasted HTML"). Returns whether it took the paste.
 */
export function importPasted(session: CanvasSession, data: DataTransfer): boolean {
  const pasted = pastedFiles(data);
  if (!pasted) return false;
  void land(session, pasted.files, stageCenter(session), pasted.unnamed);
  return true;
}
