import { pictureLook } from './styles.tsx';
import type { DocPictureSize as Size } from '@usual-office/core/docs';
import { createContext, type PointerEvent, useContext, useRef, useState } from 'react';

import { useEditorCommands } from '../../editor/editor.tsx';
import { dataUrlForImage } from '../../image.ts';
import { useObjectMenu } from '../../editor/ribbon/insert/ObjectMenu.tsx';
import { useDocView, useDocState } from '../docState.ts';
import { type Place, samePlace } from '../model.ts';
import { pixels } from '../pages.ts';
import { fitPicture, pictureSelection, resized, type PictureChange } from './edits.ts';
import { transformPicture, type Crop, type Picture } from './files.ts';
import { PictureOptions } from './PictureOptions.tsx';
import './picture.css';

type Commit = (change: PictureChange) => void;
export type Editing = {
  limits: (place: Place) => Size | undefined;
  select: (place: Place) => void;
  begin: (place: Place) => Commit;
};

export const PictureEditing = createContext<Editing | undefined>(undefined);

export function PictureObject({ picture, place }: { picture: Picture; place: Place }) {
  const editing = useContext(PictureEditing);
  const [failed, setFailed] = useState<string>();
  const unavailable =
    picture.format === 'wmf' || picture.format === 'emf' || failed === picture.asset;
  const label = picture.alt || picture.format.toUpperCase() + ' picture';
  const image = unavailable ? (
    <span
      className="doc-picture-placeholder"
      role={picture.decorative ? 'presentation' : 'img'}
      aria-label={label}
      style={{ aspectRatio: picture.width / picture.height }}
    >
      {label} · Preview unavailable
    </span>
  ) : (
    <img
      src={dataUrlForImage(picture)}
      draggable={false}
      onError={() => setFailed(picture.asset)}
      alt={picture.decorative ? '' : (picture.alt ?? '')}
      aria-label={picture.decorative ? undefined : picture.alt || 'Picture'}
      style={{
        aspectRatio: picture.width / picture.height,
        ...pictureLook(picture),
      }}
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

const percent = (value: number) => Math.min(98, Math.max(0, value));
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
  const docState = useDocState();
  const menu = useObjectMenu();
  const [layoutOnly, setLayoutOnly] = useState(false);
  const frame = useRef<HTMLSpanElement>(null);
  const drag = useRef<Drag | undefined>(undefined);
  const [preview, setPreview] = useState<{ size: Size; handle: Drag['handle'] }>();
  const { anchor, focus } = pictureSelection(place);
  const cursor = useDocView(({ selection }) => {
    if (!selection) return;
    if (samePlace(selection.anchor, selection.focus)) {
      if (samePlace(selection.focus, anchor)) return 'before';
      if (samePlace(selection.focus, focus)) return 'after';
    }
    if (
      (samePlace(selection.anchor, anchor) && samePlace(selection.focus, focus)) ||
      (samePlace(selection.anchor, focus) && samePlace(selection.focus, anchor))
    )
      return 'selected';
  });
  const selected = cursor === 'selected';
  const cropping = useDocView((v) => selected && v.cropping);

  const { setError, model } = useEditorCommands();
  const [trim, setTrim] = useState<Crop>();
  const [angle, setAngle] = useState<number>();
  const gesture = useRef<
    { box: DOMRect; x: number; y: number; handle?: Drag['handle']; commit: Commit } | undefined
  >(undefined);
  function startTransform(event: PointerEvent<HTMLButtonElement>, handle?: Drag['handle']) {
    const bounds = frame.current?.getBoundingClientRect();
    if (!bounds || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    gesture.current = {
      box: bounds,
      x: event.clientX,
      y: event.clientY,
      ...(handle && { handle }),
      commit: editing.begin(place),
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function transformAt(event: PointerEvent<HTMLButtonElement>) {
    const start = gesture.current;
    if (!start) return;
    const { box, handle } = start;
    if (!handle) {
      const direction = (x: number, y: number) =>
        Math.atan2(y - box.y - box.height / 2, x - box.x - box.width / 2);
      return Math.round(
        ((direction(event.clientX, event.clientY) - direction(start.x, start.y)) * 180) / Math.PI,
      );
    }
    const dx = (100 * (event.clientX - start.x)) / box.width,
      dy = (100 * (event.clientY - start.y)) / box.height;

    return {
      left: handle.x === 0 ? percent(dx) : 0,
      right: handle.x === 1 ? percent(-dx) : 0,
      top: handle.y === 0 ? percent(dy) : 0,
      bottom: handle.y === 1 ? percent(-dy) : 0,
    };
  }
  function moveTransform(event: PointerEvent<HTMLButtonElement>) {
    const value = transformAt(event);
    if (typeof value === 'number') setAngle(value);
    else setTrim(value);
  }
  function endTransform(event: PointerEvent<HTMLButtonElement>, apply: boolean) {
    const commit = gesture.current?.commit;
    const value = transformAt(event);
    gesture.current = undefined;
    setAngle(undefined);
    setTrim(undefined);
    if (!apply || !commit || !value) return;
    void transformPicture(picture, value, model.assetStore)
      .then((replacement) => commit({ replacement }))
      .catch(() =>
        setError({ operation: 'formatText', message: 'This picture could not be transformed.' }),
      );
  }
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
    const view = docState.view();
    const pointsPerPixel = 100 / (pixels(1) * view.zoom);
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
    setLayoutOnly(false);
    menu.open(event.clientX, event.clientY);
  }

  return (
    <span
      ref={frame}
      className="doc-picture"
      style={{
        width: `${picture.width}pt`,
        transform: angle === undefined ? undefined : 'rotate(' + angle + 'deg)',
      }}
      data-selected={selected || undefined}
      data-caret={selected ? undefined : cursor}
      onClick={(event) => {
        if (event.shiftKey || (event.target instanceof Element && event.target.closest('button')))
          return;
        if (!selected) docState.set({ cropping: false });
        editing.select(place);
      }}
      onDoubleClick={openOptions}
      onContextMenu={openOptions}
    >
      {children}
      {trim && (
        <span
          className="doc-trim-preview"
          style={{
            inset: [trim.top, trim.right, trim.bottom, trim.left].map((v) => v + '%').join(' '),
          }}
        />
      )}
      {selected && !cropping && (
        <button
          type="button"
          className="doc-rotation-handle"
          aria-label="Rotate picture"
          onPointerDown={(e) => startTransform(e)}
          onPointerMove={moveTransform}
          onPointerUp={(e) => endTransform(e, true)}
          onLostPointerCapture={(e) => endTransform(e, false)}
        />
      )}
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
              data-crop={cropping || undefined}
              aria-label={`${cropping ? 'Crop' : 'Resize'} picture from ${handle.name}`}
              tabIndex={-1}
              style={{
                left: `${handle.x * 100}%`,
                top: `${handle.y * 100}%`,
                cursor: handle.cursor,
              }}
              onPointerDown={(event) =>
                cropping ? startTransform(event, handle) : startResize(event, handle)
              }
              onPointerMove={cropping ? moveTransform : moveResize}
              onPointerUp={(event) =>
                cropping ? endTransform(event, true) : stopResize(event, true)
              }
              onLostPointerCapture={(event) =>
                cropping ? endTransform(event, false) : stopResize(event, false)
              }
            />
          ))
        : null}
      {selected && (
        <button
          type="button"
          className="doc-layout-options"
          aria-label="Layout Options"
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            e.stopPropagation();
            setLayoutOnly(true);
            const b = e.currentTarget.getBoundingClientRect();
            menu.open(b.right, b.bottom);
          }}
        />
      )}
      <PictureOptions
        layoutOnly={layoutOnly}
        menu={menu}
        picture={picture}
        begin={() => editing.begin(place)}
        limits={limits}
      />
    </span>
  );
}
