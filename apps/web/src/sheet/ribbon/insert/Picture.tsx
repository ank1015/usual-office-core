// A picture's image, from the bytes the engine keeps (base64): in a cell or over the cells.

import type { DrawingContent } from '@usual-office/core/sheets';
import { useEffect, useRef } from 'react';

const MIME = {
  png: 'png',
  jpeg: 'jpeg',
  gif: 'gif',
  webp: 'webp',
  bmp: 'bmp',
  tiff: 'tiff',
  ico: 'x-icon',
};

export function Picture({ content }: { content: Extract<DrawingContent, { type: 'picture' }> }) {
  const picture = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const image = picture.current;
    if (!image) return;
    image.src = `data:image/${MIME[content.format]};base64,${content.bytes}`;
  }, [content]);
  return (
    <img
      ref={picture}
      className="sheet-object-picture"
      alt={content.altText ?? ''}
      draggable={false}
    />
  );
}
