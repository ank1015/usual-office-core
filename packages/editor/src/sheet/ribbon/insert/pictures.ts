// Insert › Pictures › Place in Cell / Place over Cells › This Device: the browser's file picker,
// then the picture in the active cell, or over the cells at it at its own size (made smaller to
// fit, keeping its shape, as Excel does), selected, its aspect ratio locked.

import type { ImageFormat } from '@usual-office/core/sheets';

import type { Editor } from '../../editor.tsx';
import { newDrawingName } from './drawingActions.ts';
import { selectDrawing } from './objectStore.ts';

const ACCEPT = '.png,.jpg,.jpeg,.gif,.webp,.bmp,.tiff,.tif,.ico';
/** The largest a picture comes in, either way, before it is resized. */
const MAX_SIDE = 480;

export function formatOf(name: string): ImageFormat | undefined {
  const ext = name.split('.').at(-1)?.toLowerCase();
  switch (ext) {
    case 'jpg':
    case 'jpeg':
      return 'jpeg';
    case 'tif':
    case 'tiff':
      return 'tiff';
    case 'png':
    case 'gif':
    case 'webp':
    case 'bmp':
    case 'ico':
      return ext;
    default:
      return undefined;
  }
}

/** The picture's size, made to fit `MAX_SIDE`; a guess when the browser cannot read it. */
async function sizeOf(file: File) {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const size = {
      width: Math.max(1, Math.round(bitmap.width * scale)),
      height: Math.max(1, Math.round(bitmap.height * scale)),
    };
    bitmap.close();
    return size;
  } catch (error) {
    // TIFF and some icons are not images a browser draws: they come in at a usual size.
    if (error instanceof DOMException || error instanceof TypeError)
      return { width: 260, height: 180 };
    throw error;
  }
}

export async function insertPicture(editor: Editor, file: File, inCell: boolean) {
  const format = formatOf(file.name);
  if (format === undefined || file.size > 4 * 1024 * 1024) {
    editor.setError({
      operation: 'setDrawing',
      message:
        'This picture can’t be inserted: choose a PNG, JPEG, GIF, WebP, BMP, TIFF or ICO file up to 4 MB.',
    });
    return;
  }
  // The drawing names its bytes, added first (CHANGE-ASSET-001).
  let asset: string;
  try {
    asset = editor.workbook.addAsset(new Uint8Array(await file.arrayBuffer()), format);
  } catch {
    editor.setError({
      operation: 'setDrawing',
      message: 'This picture can’t be inserted: its file is not a ' + format.toUpperCase() + '.',
    });
    return;
  }
  const at = editor.selection.active;
  const id = crypto.randomUUID();
  const content = { type: 'picture' as const, format, asset, altText: '' };
  const size = inCell ? undefined : await sizeOf(file);
  const applied = editor.apply({
    type: 'setDrawing',
    sheet: editor.sheet,
    drawing: {
      id,
      placement:
        size === undefined
          ? { type: 'inCell', cell: at }
          : { type: 'overCells', anchor: { ...at, dx: 0, dy: 0 }, ...size },
      content,
      details: { name: newDrawingName(content, editor.workbook.drawings(editor.sheet)) },
      ...(inCell ? {} : { lockAspect: true }),
    },
  });
  if (applied && !inCell) selectDrawing(editor, id);
}

/** Opens the browser's file picker for a picture; it is inserted once chosen. */
export function pickPicture(editor: Editor, inCell: boolean) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = ACCEPT;
  input.hidden = true;
  input.setAttribute('aria-label', 'Picture from this device');
  input.addEventListener('change', () => {
    input.remove();
    const file = input.files?.[0];
    if (file !== undefined) void insertPicture(editor, file, inCell);
  });
  input.addEventListener('cancel', () => input.remove());
  document.body.append(input);
  input.click();
}
