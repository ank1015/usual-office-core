// A picture's image, from the bytes of the asset it names: in a cell or over the cells.

import type { DrawingContent } from '@usual-office/core/sheets';
import { useEffect, useRef } from 'react';

import { dataUrlForImage } from '../../../image.ts';

export function Picture({
  content,
  crop,
}: {
  content: Extract<DrawingContent, { type: 'picture' }>;
  crop?: readonly number[] | undefined;
}) {
  const [top = 0, right = 0, bottom = 0, left = 0] = crop ?? [];
  const width = 100 - right - left;
  const height = 100 - top - bottom;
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
      style={
        crop
          ? {
              position: 'absolute',
              maxWidth: 'none',
              maxHeight: 'none',
              left: `${(-100 * left) / width}%`,
              top: `${(-100 * top) / height}%`,
              width: `${10000 / width}%`,
              height: `${10000 / height}%`,
            }
          : undefined
      }
    />
  );
}
