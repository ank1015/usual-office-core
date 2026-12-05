import type { DocPictureSize, MarkChanges, Op, Paragraph } from '@usual-office/core';

import { deleteRange, type Edit } from '../edits.ts';
import {
  caretAt,
  type DocIndex,
  type DocSelection,
  type Place,
  runsIn,
  shownParagraph,
  styleOf,
  type Styles,
} from '../model.ts';
import type { Picture } from './files.ts';

export const pictureSelection = (place: Place): DocSelection => ({
  anchor: place,
  focus: { ...place, at: place.at + 1 },
});

export function pictureAt(paragraph: Paragraph, at: number): Picture | undefined {
  const object = runsIn(paragraph, at, at + 1)[0]?.marks.object;
  return object?.kind === 'picture' ? object : undefined;
}

/** Only the exact one-character range is an object selection, in either direction. */
export function selectedPictureEnd(index: DocIndex, at: DocSelection): Place | undefined {
  if (at.anchor.paragraph !== at.focus.paragraph || Math.abs(at.anchor.at - at.focus.at) !== 1)
    return undefined;
  const { start, end } = index.ordered(at);
  const paragraph = index.paragraph(start.paragraph);
  return paragraph && pictureAt(paragraph, start.at) ? end : undefined;
}

/** An inline picture fits within the paragraph and a whole line fits on a page. */
export function pictureLimits(
  index: DocIndex,
  paragraph: Paragraph,
  styles: Styles,
  at: number,
): DocPictureSize {
  const { width, height, margins } = index.doc.page;
  const { indentLeft, indentRight, indentFirst } = shownParagraph(
    styleOf(styles, paragraph),
    paragraph,
  );
  const firstLine = at === 0 ? Math.max(0, indentFirst) : 0;
  const innerWidth = Math.max(
    1,
    width - margins.left - margins.right - indentLeft - indentRight - firstLine,
  );
  const innerHeight = Math.max(1, height - margins.top - margins.bottom);
  return { width: innerWidth, height: innerHeight };
}

export function fitPicture(size: DocPictureSize, limit: DocPictureSize): DocPictureSize {
  const scale = Math.min(1, limit.width / size.width, limit.height / size.height);
  return { width: size.width * scale, height: size.height * scale };
}

export function insertPictures(
  index: DocIndex,
  sheet: string,
  selection: DocSelection,
  styles: Styles,
  pictures: readonly Picture[],
): Edit | undefined {
  const { start, end } = index.ordered(selection);
  const paragraph = index.paragraph(start.at === 0 ? end.paragraph : start.paragraph);
  if (paragraph === undefined || pictures.length === 0) return undefined;
  const ops: Op[] = deleteRange(index, sheet, start, end);
  for (const [offset, picture] of pictures.entries()) {
    ops.push({
      type: 'insertText',
      sheet,
      paragraph: start.paragraph,
      at: start.at + offset,
      text: '\uFFFC',
      marks: {
        object: {
          ...picture,
          ...fitPicture(picture, pictureLimits(index, paragraph, styles, start.at + offset)),
        },
      },
    });
  }
  return { ops, selection: caretAt({ ...start, at: start.at + pictures.length }) };
}

export type PictureChange = { size: DocPictureSize } | { alt: string } | { replacement: Picture };

export function editPicture(
  index: DocIndex,
  sheet: string,
  place: Place,
  styles: Styles,
  change: PictureChange,
): Edit | undefined {
  const paragraph = index.paragraph(place.paragraph);
  if (paragraph === undefined) return undefined;
  const run = runsIn(paragraph, place.at, place.at + 1)[0];
  const picture = run?.marks.object;
  if (!run || picture?.kind !== 'picture') return undefined;
  if ('replacement' in change) {
    const object = {
      ...picture,
      ...change.replacement,
      ...fitPicture(change.replacement, pictureLimits(index, paragraph, styles, place.at)),
    };
    return {
      ops: [
        { type: 'deleteText', sheet, paragraph: place.paragraph, from: place.at, to: place.at + 1 },
        {
          type: 'insertText',
          sheet,
          paragraph: place.paragraph,
          at: place.at,
          text: run.text,
          marks: { ...run.marks, object },
        },
      ],
      selection: pictureSelection(place),
    };
  }
  let marks: MarkChanges;
  if ('size' in change) {
    const size = fitPicture(change.size, pictureLimits(index, paragraph, styles, place.at));
    if (size.width === picture.width && size.height === picture.height) return undefined;
    marks = { pictureSize: size };
  } else {
    if (change.alt === (picture.alt ?? '')) return undefined;
    marks = { pictureAlt: change.alt === '' ? null : change.alt };
  }
  return {
    ops: [
      {
        type: 'formatText',
        sheet,
        paragraph: place.paragraph,
        from: place.at,
        to: place.at + 1,
        marks,
      },
    ],
    selection: pictureSelection(place),
  };
}

/** The cursor's movement, projected onto the handle's direction at the picture's aspect ratio. */
export function resized(
  size: DocPictureSize,
  dx: number,
  dy: number,
  x: number,
  y: number,
  limit: DocPictureSize,
  proportional = false,
): DocPictureSize {
  const minWidth = Math.min(size.width, 15);
  const minHeight = Math.min(size.height, 15);
  if (!proportional && y === 0.5) {
    return {
      ...size,
      width: Math.min(limit.width, Math.max(minWidth, size.width + (x === 0 ? -dx : dx))),
    };
  }
  if (!proportional && x === 0.5) {
    return {
      ...size,
      height: Math.min(limit.height, Math.max(minHeight, size.height + (y === 0 ? -dy : dy))),
    };
  }
  const horizontal = (x - 0.5) * 2 * size.width;
  const vertical = (y - 0.5) * 2 * size.height;
  const factor = Math.min(
    limit.width / size.width,
    limit.height / size.height,
    Math.max(
      minWidth / size.width,
      minHeight / size.height,
      1 + (dx * horizontal + dy * vertical) / (horizontal ** 2 + vertical ** 2),
    ),
  );
  return { width: size.width * factor, height: size.height * factor };
}
