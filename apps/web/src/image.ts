import { assetBytes, type ImageFormat } from '@usual-office/core';

export const IMAGE_MIME: Record<ImageFormat, string> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  emf: 'image/x-emf',
  wmf: 'image/x-wmf',
  bmp: 'image/bmp',
  tiff: 'image/tiff',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
};

const dataUrls = new Map<string, string>();

/**
 * A picture as a `data:` URL, from the bytes of the asset it names (CHANGE-ASSET-001), which the
 * page was given when its document or workbook was opened or the picture added. Without them,
 * an empty image, which fails to load as a broken one does.
 */
export function dataUrlForImage({ format, asset }: { format: ImageFormat; asset: string }) {
  const mime = IMAGE_MIME[format];
  const key = mime + ' ' + asset;
  const known = dataUrls.get(key);
  if (known !== undefined) return known;
  const bytes = assetBytes(asset);
  if (bytes === undefined) return `data:${mime};base64,`;
  const url = `data:${mime};base64,${base64(bytes)}`;
  dataUrls.set(key, url);
  return url;
}

/** A picture's bytes as the engine keeps them: base64. */
export function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let at = 0; at < bytes.length; at += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  }
  return btoa(binary);
}
