import type { AssetStore } from '@usual-office/core';
import type { DocObject } from '@usual-office/core/docs';

import { dataUrlForImage, IMAGE_MIME } from '../../image.ts';

export type Picture = Extract<DocObject, { kind: 'picture' }>;

const FORMATS = ['png', 'jpeg', 'gif', 'webp', 'svg'] as const;
const ACCEPT = '.png,.jpg,.jpeg,.gif,.webp,.svg';
const MAX_BYTES = 4 * 1024 * 1024;

export const isPictureMime = (type: string) =>
  FORMATS.some((format) => IMAGE_MIME[format] === type);

function formatOf(file: File) {
  const extension = file.name.split('.').at(-1)?.toLowerCase();
  return (
    FORMATS.find((format) => IMAGE_MIME[format] === file.type) ??
    FORMATS.find((format) => format === (extension === 'jpg' ? 'jpeg' : extension))
  );
}

export function pictureFiles(data: DataTransfer): File[] {
  return [...data.files].filter((file) => formatOf(file) !== undefined);
}

/** A clipboard image may be embedded in HTML or supplied as a separate file. */
export function embeddedPicture(src: string): File | undefined {
  const match = /^data:([^;,]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(src);
  const type = match?.[1]?.toLowerCase(),
    bytes = match?.[2];
  if (!type || !isPictureMime(type) || !bytes || bytes.length > Math.ceil(MAX_BYTES / 3) * 4)
    return;
  try {
    return new File([Uint8Array.from(atob(bytes), (byte) => byte.charCodeAt(0))], '', { type });
  } catch {
    // A malformed data URL may still have a usable file representation.
    return undefined;
  }
}

/** Decode as an image, including for SVG, so image scripts and external resources stay inert.
 * The picture's bytes are kept in `assets`, the document's store. */
export async function readPicture(file: File, assets: AssetStore): Promise<Picture> {
  const format = formatOf(file);
  if (format === undefined || file.size > MAX_BYTES) {
    throw new Error(
      'This picture can’t be inserted: choose a PNG, JPEG, GIF, WebP or SVG file up to 4 MB.',
    );
  }
  const image = new Image();
  const url = URL.createObjectURL(new Blob([file], { type: IMAGE_MIME[format] }));
  try {
    image.src = url;
    await image.decode();
    const { naturalWidth, naturalHeight } = image;
    if (naturalWidth <= 0 || naturalHeight <= 0)
      throw new Error('This picture has no intrinsic size.');
    // The picture names its bytes, added first (CHANGE-ASSET-001).
    return {
      kind: 'picture',
      format,
      asset: assets.put(new Uint8Array(await file.arrayBuffer()), format),
      width: (naturalWidth * 72) / 96,
      height: (naturalHeight * 72) / 96,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function choosePicture(onFile: (file: File) => void) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = ACCEPT;
  input.hidden = true;
  input.setAttribute('aria-label', 'Picture from this device');
  input.addEventListener('change', () => {
    input.remove();
    const file = input.files?.[0];
    if (file !== undefined) onFile(file);
  });
  input.addEventListener('cancel', () => input.remove());
  document.body.append(input);
  input.click();
}

export type Crop = { left: number; top: number; right: number; bottom: number };

/** The picture cropped, rotated or flipped; its new bytes are kept in `assets`. */
export async function transformPicture(
  picture: Picture,
  transform: Crop | number | 'flipHorizontal' | 'flipVertical' | 'rotateRight',
  assets: AssetStore,
): Promise<Picture> {
  const image = new Image();
  image.src = dataUrlForImage(picture);
  await image.decode();
  const { naturalWidth: w, naturalHeight: h } = image;
  const canvas = document.createElement('canvas');
  const crop = typeof transform === 'object' ? transform : { left: 0, top: 0, right: 0, bottom: 0 };
  const angle =
    ((typeof transform === 'number' ? transform : transform === 'rotateRight' ? 90 : 0) * Math.PI) /
    180;
  const extent = (width: number, height: number) => ({
    width: Math.abs(width * Math.cos(angle)) + Math.abs(height * Math.sin(angle)),
    height: Math.abs(width * Math.sin(angle)) + Math.abs(height * Math.cos(angle)),
  });
  const sw = w * (1 - (crop.left + crop.right) / 100),
    sh = h * (1 - (crop.top + crop.bottom) / 100);
  const output = extent(sw, sh);
  canvas.width = Math.max(1, Math.round(output.width));
  canvas.height = Math.max(1, Math.round(output.height));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot draw the picture.');
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(angle);
  ctx.scale(transform === 'flipHorizontal' ? -1 : 1, transform === 'flipVertical' ? -1 : 1);
  ctx.drawImage(
    image,
    (w * crop.left) / 100,
    (h * crop.top) / 100,
    sw,
    sh,
    -sw / 2,
    -sh / 2,
    sw,
    sh,
  );
  const format = picture.format === 'jpeg' || picture.format === 'webp' ? picture.format : 'png';
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, IMAGE_MIME[format], 0.95),
  );
  if (!blob || blob.size > MAX_BYTES) throw new Error('The edited picture must fit in 4 MB.');
  const made = blob.type === IMAGE_MIME[format] ? format : 'png';
  return {
    ...picture,
    format: made,
    asset: assets.put(new Uint8Array(await blob.arrayBuffer()), made),
    original: picture.original ?? {
      format: picture.format,
      asset: picture.asset,
      width: picture.width,
      height: picture.height,
    },
    ...extent((picture.width * sw) / w, (picture.height * sh) / h),
  };
}
