// Pictures from the device (SLIDES-RIBBON-003): each added as an asset and a picture at its own
// size in CSS px, fitted to the slide when larger, centred or at a drop point, in one batch.
import type { Op } from '@usual-office/core/slides';

import { idMaker, run } from '../commands.ts';
import type { SlidesBook } from '../slidesBook.ts';
import type { SlidesView } from '../view.ts';

export const PICTURE_TYPES = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/svg+xml',
  'image/bmp',
];

/** A picture's size in CSS px; SVG through an image element (bitmaps do not decode it). */
export async function pictureSize(blob: Blob): Promise<{ width: number; height: number }> {
  if (blob.type !== 'image/svg+xml') {
    try {
      const bitmap = await createImageBitmap(blob);
      const size = { width: bitmap.width, height: bitmap.height };
      bitmap.close();
      return size;
    } catch {
      // Below, as an image element.
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { width: img.naturalWidth || 300, height: img.naturalHeight || 150 };
  } catch {
    return { width: 300, height: 150 };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** A free asset id. */
export function assetIds(book: SlidesBook) {
  const taken = new Set(book.deck.assets().map((a) => a.id));
  return () => {
    let n = 1;
    while (taken.has(`image${n}`)) n++;
    taken.add(`image${n}`);
    return `image${n}`;
  };
}

/** Sized to fit `room` (90% of the slide), keeping its shape. */
export function fitted(
  size: { width: number; height: number },
  room: { width: number; height: number },
) {
  const scale = Math.min(1, room.width / size.width, room.height / size.height);
  return { width: Math.round(size.width * scale), height: Math.round(size.height * scale) };
}

export type Picture = { bytes: Uint8Array; mime: string; width: number; height: number };

/** The ops that add pictures, side by side around `at` (the slide's middle by default). */
export function pictureOps(
  book: SlidesBook,
  slide: string,
  pictures: readonly Picture[],
  at?: { x: number; y: number },
): { ops: Op[]; ids: string[] } {
  const { width, height } = book.deck.summary();
  const make = idMaker(book);
  const asset = assetIds(book);
  const ops: Op[] = [];
  const ids: string[] = [];
  const sized = pictures.map((p) => ({
    ...p,
    ...fitted(p, { width: width * 0.9, height: height * 0.9 }),
  }));
  const gap = 10;
  const total = sized.reduce((sum, p) => sum + p.width, 0) + gap * (sized.length - 1);
  let x = at ? at.x : (width - total) / 2;
  for (const p of sized) {
    const id = make.object(slide);
    const assetId = asset();
    ops.push({ type: 'addAsset', id: assetId, mime: p.mime, bytes: p.bytes });
    ops.push({
      type: 'addShape',
      id,
      on: slide,
      kind: 'picture',
      asset: assetId,
      x: Math.round(x),
      y: Math.round(at ? at.y : (height - p.height) / 2),
      width: p.width,
      height: p.height,
    });
    ids.push(id);
    x += p.width + gap;
  }
  return { ops, ids };
}

/** Adds picture files to the shown slide, as one undo step, and selects them. */
export async function insertPictureFiles(
  book: SlidesBook,
  view: SlidesView,
  files: readonly File[],
  at?: { x: number; y: number },
): Promise<void> {
  const { slide } = view.state;
  const chosen = files.filter((f) => PICTURE_TYPES.includes(f.type));
  if (!slide || !chosen.length) return;
  const pictures = await Promise.all(
    chosen.map(async (f) => ({
      bytes: new Uint8Array(await f.arrayBuffer()),
      mime: f.type,
      ...(await pictureSize(f)),
    })),
  );
  const { ops, ids } = pictureOps(book, slide, pictures, at);
  if (run(book, ops)) view.set({ objects: ids, focus: 'slide' });
}

/** Opens the file picker for pictures; `pick` gets what was chosen. */
export function choosePictures(pick: (files: File[]) => void, multiple = true): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = PICTURE_TYPES.join(',');
  input.multiple = multiple;
  input.addEventListener('change', () => pick([...(input.files ?? [])]));
  input.click();
}

/** Change Picture › This Device: swaps the picture's asset, keeping its size, crop and look. */
export async function changePictureFile(book: SlidesBook, shape: string, file: File) {
  if (!PICTURE_TYPES.includes(file.type)) return;
  const id = assetIds(book)();
  const bytes = new Uint8Array(await file.arrayBuffer());
  run(book, [
    { type: 'addAsset', id, mime: file.type, bytes },
    { type: 'changePicture', shape, asset: id },
  ]);
}

/** A picture asset's own size in CSS px. */
export async function assetSize(book: SlidesBook, asset: string) {
  const bytes = book.deck.assetBytes(asset);
  const type = book.deck.assets().find((a) => a.id === asset)?.type ?? '';
  return bytes ? pictureSize(new Blob([bytes.slice()], { type })) : undefined;
}
