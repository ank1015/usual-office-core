import type { DocObject } from '@usual-office/core';
import type { CSSProperties } from 'react';

import { Field } from './parts/Fields.tsx';
import { ShapeObject } from './picture/Shapes.tsx';
import { drawingPlacement } from './picture/placement.ts';
import { PictureObject } from './picture/Picture.tsx';
import type { Place } from './model.ts';

export function InlineObject({
  object,
  place,
  style,
}: {
  object: DocObject;
  place: Place;
  style: CSSProperties;
}) {
  const { at } = place;
  const drawing =
    (object.kind === 'picture' || object.kind === 'shape') && object.anchor
      ? {
          'data-drawing-anchor': JSON.stringify(object.anchor),
          'data-drawing-width': object.width,
          'data-drawing-height': object.height,
        }
      : {};
  switch (object.kind) {
    case 'picture':
      return (
        <span
          data-at={at}
          data-doc-object="picture"
          contentEditable={false}
          {...drawing}
          data-wrap={object.anchor?.wrap}
          style={{ ...style, ...drawingPlacement(object.anchor) }}
        >
          <PictureObject picture={object} place={place} />
        </span>
      );
    case 'shape':
      return (
        <span
          data-at={at}
          data-doc-object="shape"
          {...drawing}
          data-wrap={object.anchor?.wrap}
          contentEditable={false}
          style={{ ...style, ...drawingPlacement(object.anchor) }}
        >
          <ShapeObject shape={object} place={place} />
        </span>
      );
    case 'note':
    case 'page':
    case 'pages':
      return <Field object={object} at={at} style={style} />;
  }
}
