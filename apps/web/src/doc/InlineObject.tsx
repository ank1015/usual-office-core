import type { DocObject } from '@usual-office/core';
import type { CSSProperties } from 'react';

import { Field } from './parts/Fields.tsx';
import { PictureObject } from './picture/Picture.tsx';
import type { Place } from './model.ts';

export function InlineObject({
  object,
  showMarks,
  place,
  style,
}: {
  object: DocObject;
  showMarks?: boolean;
  place: Place;
  style: CSSProperties;
}) {
  const { at } = place;
  switch (object.kind) {
    case 'tab':
      return (
        <span
          data-at={at}
          data-tab="true"
          data-mark={showMarks ? '→' : undefined}
          data-doc-object="tab"
          contentEditable={false}
          style={{ display: 'inline-block', width: 0 }}
        >
          {'\u200b'}
        </span>
      );
    case 'picture':
      return (
        <span data-at={at} data-doc-object="picture" contentEditable={false} style={style}>
          <PictureObject picture={object} place={place} />
        </span>
      );
    case 'note':
    case 'reference':
    case 'sequence':
    case 'page':
    case 'sectionPages':
    case 'pages':
      return <Field paragraph={place.paragraph} object={object} at={at} style={style} />;
  }
}
