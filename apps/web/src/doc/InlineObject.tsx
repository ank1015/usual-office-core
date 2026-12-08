import { LinkedContent } from '../dataLinks/LinkedContent.tsx';
import { assetBytes, type DocObject } from '@usual-office/core';
import type { CSSProperties } from 'react';

import { base64 } from '../image.ts';
import { MathPreview, openEquation } from './insert/Equation.tsx';
import { Field, type FieldLabels } from './parts/Fields.tsx';
import { ShapeObject } from './picture/Shapes.tsx';
import { drawingPlacement } from './picture/placement.ts';
import { PictureObject } from './picture/Picture.tsx';
import type { Place } from './model.ts';

export function InlineObject({
  object,
  showMarks,
  field,
  place,
  style,
}: {
  object: DocObject;
  field?: FieldLabels[number] | undefined;
  showMarks?: boolean;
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
    case 'link':
      return <LinkedContent state={object} target={{ object: place }} style={style} />;
    case 'attachment': {
      const preview = object.parts?.find(
        (p) =>
          p.relation === 'image' &&
          /^image\/(png|jpeg|gif|webp|bmp|svg\+xml)$/i.test(p.contentType),
      );
      return (
        <span
          data-at={at}
          data-doc-object="attachment"
          contentEditable={false}
          style={style}
          className="doc-attachment"
        >
          {preview ? (
            <img alt="" src={partUrl(preview.contentType, preview.asset)} />
          ) : (
            <span aria-hidden="true">📎</span>
          )}{' '}
          {object.name}
        </span>
      );
    }
    case 'equation':
      return (
        <span
          data-at={at}
          data-doc-object="equation"
          contentEditable={false}
          aria-label="Equation"
          style={style}
          onDoubleClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            openEquation(object, place);
          }}
        >
          <MathPreview omml={object.omml} namespaces={object.namespaces} />
        </span>
      );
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
    case 'reference':
    case 'sequence':
    case 'page':
    case 'sectionPages':
    case 'pages':
      return <Field display={field} object={object} at={at} style={style} />;
  }
}

/** An embedded part's bytes as a `data:` URL, from the asset it names (CHANGE-ASSET-001). */
function partUrl(contentType: string, asset: string) {
  const bytes = assetBytes(asset);
  return 'data:' + contentType + ';base64,' + (bytes ? base64(bytes) : '');
}
