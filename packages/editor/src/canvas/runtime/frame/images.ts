// Pictures: an `img`, or one CSS background image (CANVAS-EDIT-033).

import type { ImageFill } from '../protocol.ts';

/** The one `url()` of a background image, or null for none, gradients and stacked images. */
export function backgroundUrl(backgroundImage: string): string | null {
  const m = /^url\((?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^)"'\s]*))\)$/.exec(
    backgroundImage.trim(),
  );
  if (!m) return null;
  return (m[1] ?? m[2] ?? m[3] ?? '').replace(/\\(.)/g, '$1');
}

export function imageFill(element: Element, cs = getComputedStyle(element)): ImageFill | null {
  if (element instanceof HTMLImageElement) {
    return {
      kind: 'img',
      src: element.currentSrc || element.src,
      fit: cs.objectFit,
      position: cs.objectPosition,
      viewBox: cs.getPropertyValue('object-view-box') || 'none',
    };
  }
  const src = backgroundUrl(cs.backgroundImage);
  if (src === null) return null;
  return {
    kind: 'background',
    src,
    size: cs.backgroundSize,
    position: cs.backgroundPosition,
    repeat: cs.backgroundRepeat,
  };
}
