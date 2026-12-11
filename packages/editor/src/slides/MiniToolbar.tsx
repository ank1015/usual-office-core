// The mini toolbar (SLIDES-EDIT-003), as PowerPoint for the web shows it: over text selected
// with a drag, by a selected object, and with the right-click menu (above it in text, below it
// on objects). Text has the font's controls, Format Painter and Align; a shape Quick Styles,
// Shape Fill, Shape Outline and Arrange; a picture Crop, Change Picture and Arrange; a graphic
// Styles, Graphics Fill and Graphics Outline (`201-`); each ends with New Comment.
import { useEffect, useLayoutEffect, useRef } from 'react';

import { Button, MenuButton } from '../editor/ribbon/controls.tsx';
import { newComment } from './comments/Comments.tsx';
import { selectedObjects } from './commands.ts';
import { toggleCrop } from './insert/crop.tsx';
import {
  GraphicsFillButton,
  GraphicsOutlineButton,
  GraphicStylesGallery,
  selectedGraphic,
} from './insert/GraphicsTab.tsx';
import { changePictureEntries } from './insert/PictureTab.tsx';
import {
  ArrangeButton,
  ShapeFillButton,
  ShapeOutlineButton,
  ShapeStylesGallery,
} from './ShapeRibbon.tsx';
import type { SlidesBook } from './slidesBook.ts';
import { MiniTextControls } from './SlidesRibbon.tsx';
import type { SlidesView } from './view.ts';
import { BuiltIn } from '../extensions/BuiltIn.tsx';
import { isEventIn, listenInShadow } from '../shadow.ts';

export type MiniKind = 'text' | 'shape' | 'picture' | 'graphic';

/** Where the toolbar goes, in window px: over `top` or under `bottom`, from `x`. With `menu`,
 * it is the right-click menu's, which it sits above (text) or below (objects). */
export type MiniAt = { kind: MiniKind; x: number; top: number; bottom: number; menu?: boolean };

/** The toolbar the selection has: text while it is edited, a shape's or a picture's. */
export function miniKind(book: SlidesBook, view: SlidesView): MiniKind | undefined {
  if (view.state.editing) return 'text';
  const picked = selectedObjects(book, view);
  if (!picked.length) return undefined;
  if (picked.length === 1 && picked[0]?.kind === 'picture')
    return selectedGraphic(book, view) ? 'graphic' : 'picture';
  return picked.every(
    (o) =>
      o.kind === 'shape' || o.kind === 'textBox' || o.kind === 'connector' || o.kind === 'group',
  )
    ? 'shape'
    : undefined;
}

export function MiniToolbar({
  book,
  view,
  at,
  close,
}: {
  book: SlidesBook;
  view: SlidesView;
  at: MiniAt;
  close: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const bar = ref.current;
    if (!bar) return;
    if (!bar.matches(':popover-open')) bar.showPopover();
    const place = () => {
      const menu = at.menu
        ? bar.parentElement?.closest<HTMLElement>('[popover]')?.getBoundingClientRect()
        : undefined;
      const h = bar.offsetHeight;
      let top: number;
      if (menu) top = at.kind === 'text' ? menu.top - h - 6 : menu.bottom + 6;
      else top = at.top - h - 8 >= 4 ? at.top - h - 8 : at.bottom + 8;
      bar.style.left = `${Math.max(4, Math.min(at.x, innerWidth - bar.offsetWidth - 4))}px`;
      bar.style.top = `${Math.max(4, Math.min(top, innerHeight - h - 4))}px`;
    };
    place();
    const frame = requestAnimationFrame(place);
    return () => cancelAnimationFrame(frame);
  }, [at]);
  // On its own (not with a menu), a click elsewhere, a key or a scroll takes it away.
  useEffect(() => {
    if (at.menu) return;
    const abort = new AbortController();
    const options = { signal: abort.signal, capture: true };
    const inside = (e: Event) => isEventIn(ref.current, e);
    const away = (e: Event) => {
      if (!inside(e)) close();
    };
    document.addEventListener('pointerdown', away, options);
    document.addEventListener('keydown', away, options);
    document.addEventListener('scroll', away, options);
    listenInShadow(ref.current, 'scroll', away, options);
    document.addEventListener('wheel', away, options);
    return () => abort.abort();
  }, [at, close]);
  return (
    <div
      ref={ref}
      className="sl-mini"
      role="toolbar"
      aria-label="Mini toolbar"
      popover="manual"
      onClick={(e) => {
        // A command chosen with the right-click menu closes both.
        const button = e.target instanceof Element ? e.target.closest('button') : null;
        if (at.menu && button && !button.matches('[aria-haspopup], [aria-expanded]'))
          queueMicrotask(close);
      }}
    >
      {at.kind === 'text' ? (
        <MiniTextControls book={book} view={view} />
      ) : at.kind === 'shape' ? (
        <div className="x-group" role="group" aria-label="Drawing">
          <ShapeStylesGallery
            book={book}
            view={view}
            inline={0}
            label="Quick Styles"
            text={false}
          />
          <ShapeFillButton book={book} view={view} />
          <ShapeOutlineButton book={book} view={view} />
          <ArrangeButton book={book} view={view} />
        </div>
      ) : at.kind === 'graphic' ? (
        <div className="x-group" role="group" aria-label="Graphics">
          <GraphicStylesGallery book={book} view={view} inline={0} />
          <GraphicsFillButton book={book} view={view} />
          <GraphicsOutlineButton book={book} view={view} />
        </div>
      ) : (
        <PictureControls book={book} view={view} />
      )}
      <BuiltIn name="usual-office.comments">
        <div className="x-group" role="group" aria-label="Comments">
          <Button
            label="New Comment"
            icon="insert:new-comment"
            shortcut="mod+shift+m"
            onClick={() => newComment(book, view)}
          />
        </div>
      </BuiltIn>
    </div>
  );
}

function PictureControls({ book, view }: { book: SlidesBook; view: SlidesView }) {
  const id = view.state.objects[0];
  return (
    <div className="x-group" role="group" aria-label="Picture">
      <Button label="Crop" icon="picture:crop" onClick={() => toggleCrop(view, id)} />
      {id && (
        <MenuButton
          label="Change Picture"
          icon="sinsert:change-picture"
          menu={() => changePictureEntries(book, view, id)}
        />
      )}
      <ArrangeButton book={book} view={view} />
    </div>
  );
}
