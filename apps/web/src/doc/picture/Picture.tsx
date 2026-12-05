import type { DocPictureSize as Size } from '@usual-office/core';
import { createContext, type PointerEvent, useContext, useRef, useState } from 'react';

import { dataUrlForImage } from '../../image.ts';
import { useObjectMenu } from '../../editor/ribbon/insert/ObjectMenu.tsx';
import { useDocView, zoomOf } from '../docState.ts';
import { type Place, samePlace } from '../model.ts';
import { pixels } from '../pages.ts';
import { fitPicture, pictureSelection, resized, type PictureChange } from './edits.ts';
import type { Picture } from './files.ts';
import { PictureOptions } from './PictureOptions.tsx';
import './picture.css';

type Commit = (change: PictureChange) => void;
type Editing = {
  limits: (place: Place) => Size | undefined;
  select: (place: Place) => void;
  begin: (place: Place) => Commit;
};

export const PictureEditing = createContext<Editing | undefined>(undefined);

export function PictureObject({ picture, place }: { picture: Picture; place: Place }) {
  const editing = useContext(PictureEditing);
  const image = (
    <img
      src={dataUrlForImage(picture)}
      alt={picture.alt ?? ''}
      aria-label={picture.alt || 'Picture'}
      style={{ aspectRatio: picture.width / picture.height }}
    />
  );
  const width = `${picture.width}pt`;
  return editing === undefined ? (
    <span className="doc-picture" style={{ width }}>
      {image}
    </span>
  ) : (
    <EditablePicture place={place} picture={picture} editing={editing}>
      {image}
    </EditablePicture>
  );
}

const HANDLES = [
  { name: 'top left', x: 0, y: 0, cursor: 'nwse-resize' },
  { name: 'top', x: 0.5, y: 0, cursor: 'ns-resize' },
  { name: 'top right', x: 1, y: 0, cursor: 'nesw-resize' },
  { name: 'left', x: 0, y: 0.5, cursor: 'ew-resize' },
  { name: 'right', x: 1, y: 0.5, cursor: 'ew-resize' },
  { name: 'bottom left', x: 0, y: 1, cursor: 'nesw-resize' },
  { name: 'bottom', x: 0.5, y: 1, cursor: 'ns-resize' },
  { name: 'bottom right', x: 1, y: 1, cursor: 'nwse-resize' },
] as const;

type Drag = {
  pointer: number;
  x: number;
  y: number;
  handle: (typeof HANDLES)[number];
  pointsPerPixel: number;
  size: Size;
  limit: Size;
  commit: Commit;
};

function EditablePicture({
  place,
  picture,
  editing,
  children,
}: {
  place: Place;
  picture: Picture;
  editing: Editing;
  children: React.ReactNode;
}) {
  const view = useDocView();
  const menu = useObjectMenu();
  const frame = useRef<HTMLSpanElement>(null);
  const drag = useRef<Drag | undefined>(undefined);
  const [preview, setPreview] = useState<{ size: Size; handle: Drag['handle'] }>();
  const at = view.selection;
  const { anchor, focus } = pictureSelection(place);
  const selected =
    at !== undefined &&
    ((samePlace(at.anchor, anchor) && samePlace(at.focus, focus)) ||
      (samePlace(at.anchor, focus) && samePlace(at.focus, anchor)));

  function sizeAt(event: PointerEvent<HTMLButtonElement>, start: Drag) {
    return resized(
      start.size,
      (event.clientX - start.x) * start.pointsPerPixel,
      (event.clientY - start.y) * start.pointsPerPixel,
      start.handle.x,
      start.handle.y,
      start.limit,
      event.shiftKey,
    );
  }

  function limits() {
    const limit = editing.limits(place);
    const paragraph = frame.current?.closest('p');
    if (!limit || !paragraph) return;
    // The rendered paragraph can be narrower than the page, e.g. in a table or column.
    const css = getComputedStyle(paragraph);
    const width =
      parseFloat(css.width) - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
    const firstIndent = place.at === 0 ? Math.max(0, parseFloat(css.textIndent)) : 0;
    return {
      ...limit,
      width: Math.min(limit.width, Math.max(1, (width - firstIndent) / pixels(1))),
    };
  }

  function startResize(event: PointerEvent<HTMLButtonElement>, handle: Drag['handle']) {
    event.preventDefault();
    event.stopPropagation();
    if (event.button !== 0 || drag.current !== undefined || frame.current === null) return;
    const limit = limits();
    if (!limit) return;
    const { width, height } = frame.current.getBoundingClientRect();
    editing.select(place);
    const pointsPerPixel = 100 / (pixels(1) * zoomOf(view, view.documentId ?? ''));
    drag.current = {
      pointer: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      handle,
      pointsPerPixel,
      limit,
      size: fitPicture({ width: width * pointsPerPixel, height: height * pointsPerPixel }, limit),
      commit: editing.begin(place),
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveResize(event: PointerEvent<HTMLButtonElement>) {
    const start = drag.current;
    if (start?.pointer === event.pointerId)
      setPreview({ size: sizeAt(event, start), handle: start.handle });
  }

  function stopResize(event: PointerEvent<HTMLButtonElement>, commit: boolean) {
    const start = drag.current;
    if (start?.pointer !== event.pointerId) return;
    drag.current = undefined;
    setPreview(undefined);
    if (commit && (event.clientX !== start.x || event.clientY !== start.y)) {
      // Shift can be released after the last movement. Keep the size the person saw.
      start.commit({ size: preview?.size ?? sizeAt(event, start) });
    }
  }

  function openOptions(event: React.MouseEvent) {
    event.preventDefault();
    editing.select(place);
    menu.open(event.clientX, event.clientY);
  }

  return (
    <span
      ref={frame}
      className="doc-picture"
      style={{ width: `${picture.width}pt` }}
      data-selected={selected || undefined}
      data-caret={
        at && samePlace(at.anchor, at.focus)
          ? samePlace(at.focus, anchor)
            ? 'before'
            : samePlace(at.focus, focus)
              ? 'after'
              : undefined
          : undefined
      }
      onClick={(event) => {
        if (event.shiftKey || (event.target instanceof Element && event.target.closest('button')))
          return;
        editing.select(place);
      }}
      onDoubleClick={openOptions}
      onContextMenu={openOptions}
    >
      {children}
      {preview === undefined ? null : (
        <span
          className="doc-picture-preview"
          role="status"
          aria-label="Picture resize preview"
          aria-description={`${Math.round(preview.size.width)} by ${Math.round(preview.size.height)} points`}
          style={{
            width: `${preview.size.width}pt`,
            height: `${preview.size.height}pt`,
            left: `${(1 - preview.handle.x) * 100}%`,
            top: `${(1 - preview.handle.y) * 100}%`,
            translate: `${(preview.handle.x - 1) * 100}% ${(preview.handle.y - 1) * 100}%`,
          }}
        />
      )}
      {selected
        ? HANDLES.map((handle) => (
            <button
              key={handle.name}
              type="button"
              className="doc-picture-handle"
              aria-label={`Resize picture from ${handle.name}`}
              tabIndex={-1}
              style={{
                left: `${handle.x * 100}%`,
                top: `${handle.y * 100}%`,
                cursor: handle.cursor,
              }}
              onPointerDown={(event) => startResize(event, handle)}
              onPointerMove={moveResize}
              onPointerUp={(event) => stopResize(event, true)}
              onLostPointerCapture={(event) => stopResize(event, false)}
            />
          ))
        : null}
      <PictureOptions
        menu={menu}
        picture={picture}
        begin={() => editing.begin(place)}
        limits={limits}
      />
    </span>
  );
}
