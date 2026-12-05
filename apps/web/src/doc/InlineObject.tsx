import type { DocObject } from '@usual-office/core';
import type { CSSProperties } from 'react';

import { Field } from './parts/Fields.tsx';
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
  switch (object.kind) {
    case 'picture':
      return (
        <span data-at={at} data-doc-object="picture" contentEditable={false} style={style}>
          <PictureObject picture={object} place={place} />
        </span>
      );
    case 'note':
    case 'page':
    case 'pages':
      return <Field object={object} at={at} style={style} />;
  }
}
