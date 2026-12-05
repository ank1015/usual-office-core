// A picture's image, from the bytes the engine keeps (base64): in a cell or over the cells.

import type { DrawingContent } from '@usual-office/core';
import { useEffect, useRef } from 'react';

import { dataUrlForImage } from '../../../image.ts';

export function Picture({ content }: { content: Extract<DrawingContent, { type: 'picture' }> }) {
  const picture = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const image = picture.current;
    if (!image) return;
    image.src = dataUrlForImage(content);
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
