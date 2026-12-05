import type { DocObject, Marks } from '@usual-office/core';
import type { CSSProperties } from 'react';

import { Field } from './parts/Fields.tsx';
import { CellValue } from './insert/CellValue.tsx';
import type { CellValues } from './insert/cellValues.ts';
import { PictureObject } from './picture/Picture.tsx';
import type { Place } from './model.ts';

export function InlineObject({
  object,
  marks,
  place,
  style,
  cellValues,
  cellCaret,
}: {
  object: DocObject;
  marks: Marks;
  place: Place;
  style: CSSProperties;
  cellValues?: CellValues | undefined;
  cellCaret?: number | undefined;
}) {
  const { at } = place;
  switch (object.kind) {
    case 'picture':
      return (
        <span data-at={at} data-doc-object="picture" contentEditable={false} style={style}>
          <PictureObject picture={object} place={place} />
        </span>
      );
    case 'cell':
      return (
        <CellValue
          at={at}
          reference={object.ref}
          value={cellValues?.get(object.ref) ?? '#REF!'}
          active={cellCaret === at || cellCaret === at + 1}
          style={style}
          link={marks.link}
        />
      );
    case 'note':
    case 'page':
    case 'pages':
      return <Field object={object} at={at} style={style} />;
  }
}
