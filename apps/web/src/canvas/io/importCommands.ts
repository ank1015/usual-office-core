// How files reach `importFiles` (CANVAS-IO-012): Insert › Picture… and Import…, a drop on the
// stage (folders included), and a paste. The stage calls `importDropped` and `importPasted`.

import { showToast } from '../../editor/toast.tsx';
import type { CanvasSession } from '../session.ts';
import { stageCenter } from './context.ts';
import {
  type Incoming,
  importFiles,
  incomingFile,
  incomingText,
  isHtmlText,
  isSvgText,
} from './importFiles.ts';

const PICTURES =
  'image/png,image/jpeg,image/gif,image/webp,image/avif,.png,.jpg,.jpeg,.gif,.webp,.avif';
const SVG = 'image/svg+xml,.svg';
const HTML = 'text/html,.html,.htm';

async function land(
  session: CanvasSession,
  files: Incoming[],
  center: { x: number; y: number },
  unnamed: string,
) {
  if (files.length === 0) return;
  const result = await importFiles(session, files, { center, unnamed });
  if (result.message) showToast(result.message);
}

/** Opens the system's file picker; `accept` as an input takes it. */
function pick(accept: string, multiple: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.addEventListener('change', () => resolve(Array.from(input.files ?? [])), { once: true });
    input.addEventListener('cancel', () => resolve([]), { once: true });
    input.click();
  });
}

/** Insert › Picture… (⇧⌘K): pictures and SVG. */
export async function insertPicture(session: CanvasSession) {
  const files = await pick(`${PICTURES},${SVG}`, true);
  await land(session, files.map(incomingFile), stageCenter(session), 'Pasted image');
}

/** Insert › Import…: pictures, SVG and HTML files, several at once. */
export async function insertImport(session: CanvasSession) {
  const files = await pick(`${PICTURES},${SVG},${HTML}`, true);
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
  await land(session, await droppedFiles(data), at, 'Dropped image');
}

/**
 * A paste on the page: files, else SVG text (a vector named "Vector"), else the text of an HTML
 * file ("Pasted HTML"). Returns whether it took the paste.
 */
export function importPasted(session: CanvasSession, data: DataTransfer): boolean {
  const files = Array.from(data.files);
  if (files.length) {
    void land(session, files.map(incomingFile), stageCenter(session), 'Pasted image');
    return true;
  }
  const text = data.getData('text/plain');
  if (text && isSvgText(text)) {
    void land(session, [incomingText(text, '', 'image/svg+xml')], stageCenter(session), 'Vector');
    return true;
  }
  if (text && isHtmlText(text)) {
    void land(session, [incomingText(text, '', 'text/html')], stageCenter(session), 'Pasted HTML');
    return true;
  }
  return false;
}
