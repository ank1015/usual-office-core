// Where tables, pictures, charts and comments hook into the slides editor: the Review tab and the
// contextual Table, Picture and Graphics tabs, what is drawn over the slide, dropped pictures,
// and the right-click menus of a table's cells, a picture and a graphic.
import type { DisplayList, ObjectView } from '@usual-office/core/slides';
import { type ComponentType, memo, useEffect, useRef } from 'react';

import type { RibbonTabSpec } from '../../editor/ribbon/DocumentRibbon.tsx';
import type { MenuEntry } from '../../editor/ribbon/menu.tsx';
import { useChartLinks } from '../charts/charts.ts';
import type { selectedObjects } from '../commands.ts';
import { bulletMenu, numberingMenu } from '../menus.tsx';
import { openParagraph } from '../ParagraphDialog.tsx';
import { CommentMarker, newComment, ReviewTab } from '../comments/Comments.tsx';
import { setAsBackgroundEntries } from '../background.tsx';
import { openFormatShape } from '../FormatPane.tsx';
import { arrangeEntries, openAltText, openSelectionPane } from '../ShapeRibbon.tsx';
import { restack } from '../shapeCommands.ts';
import type { SlidesBook } from '../slidesBook.ts';
import { TableOverlay } from '../tables/TableOverlay.tsx';
import { clearCells, fitRows, tableSelected } from '../tables/tables.ts';
import { openFormatTable, splitMerged, TableTab } from '../tables/TableTab.tsx';
import type { SlidesView } from '../view.ts';
import { CropOverlay, useCropping } from './crop.tsx';
import { proofingLanguageEntry, spellingEntries } from '../review/Review.tsx';
import { Squiggles } from '../review/Squiggles.tsx';
import { canLink, openLink } from './dialogs.tsx';
import { openFormatPicture } from './FormatPicture.tsx';
import { GraphicsTab, selectedGraphic } from './GraphicsTab.tsx';
import {
  changePictureEntries,
  pictureBorderEntries,
  PictureTab,
  selectedPicture,
} from './PictureTab.tsx';
import { insertPictureFiles } from './pictures.ts';
import './insert.css';

type Env = { book: SlidesBook; view: SlidesView };

/** The Review tab and the contextual tabs, given the ribbon's way to its book and view. */
export function insertTabs(useEnv: () => Env) {
  const wrap = (Tab: ComponentType<Env>) =>
    // oxlint-disable-next-line unicorn/consistent-function-scoping -- a tab of this ribbon's env
    function Commands() {
      const { book, view } = useEnv();
      return <Tab book={book} view={view} />;
    };
  const table: RibbonTabSpec = { name: 'Table', Commands: wrap(TableTab) };
  const picture: RibbonTabSpec = { name: 'Picture', Commands: wrap(PictureTab) };
  const graphic: RibbonTabSpec = { name: 'Graphics', Commands: wrap(GraphicsTab) };
  const none: readonly RibbonTabSpec[] = [];
  const tables: readonly RibbonTabSpec[] = [table];
  const pictures: readonly RibbonTabSpec[] = [picture];
  const graphics: readonly RibbonTabSpec[] = [graphic];
  return {
    review: { name: 'Review', Commands: wrap(ReviewTab) } satisfies RibbonTabSpec,
    /** The contextual tabs the selection brings: the same arrays each time. */
    contextual(book: SlidesBook, view: SlidesView): readonly RibbonTabSpec[] {
      if (tableSelected(book, view)) return tables;
      if (selectedGraphic(book, view)) return graphics;
      if (selectedPicture(book, view)) return pictures;
      return none;
    },
  };
}

/** Over the slide: the tables' cells, crop mode and the selected comment's mark. Pictures
 * dropped on the slide are added where they fall. */
export const StageExtras = memo(function StageExtras({
  book,
  view,
  list,
  objects,
  z,
}: Env & { list: DisplayList | undefined; objects: readonly ObjectView[]; z: number }) {
  const cropping = useCropping(view);
  const anchor = useRef<HTMLSpanElement>(null);
  useChartLinks(book);
  useEffect(() => {
    const overlay = anchor.current?.closest<HTMLElement>('.sl-overlay');
    const slide = anchor.current?.closest<HTMLElement>('.sl-slide');
    if (!overlay || !slide) return;
    const over = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      const files = [...(e.dataTransfer?.files ?? [])];
      if (!files.length) return;
      e.preventDefault();
      const r = slide.getBoundingClientRect();
      void insertPictureFiles(book, view, files, {
        x: (e.clientX - r.left) / z,
        y: (e.clientY - r.top) / z,
      });
    };
    // Delete with cells selected clears their text, not the table.
    const key = (e: KeyboardEvent) => {
      if ((e.key === 'Delete' || e.key === 'Backspace') && clearCells(book, view)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    overlay.addEventListener('dragover', over);
    overlay.addEventListener('drop', drop);
    overlay.addEventListener('keydown', key, true);
    return () => {
      overlay.removeEventListener('dragover', over);
      overlay.removeEventListener('drop', drop);
      overlay.removeEventListener('keydown', key, true);
    };
  }, [book, view, z]);
  useEffect(() => fitRows(book, list, objects), [book, list, objects]);
  const cropped = cropping ? objects.find((o) => o.id === cropping) : undefined;
  return (
    <>
      <span ref={anchor} hidden />
      <TableOverlay book={book} view={view} list={list} objects={objects} z={z} />
      {cropped && <CropOverlay key={cropped.id} book={book} view={view} object={cropped} z={z} />}
      <CommentMarker book={book} view={view} objects={objects} z={z} />
      {list && <Squiggles book={book} list={list} z={z} />}
    </>
  );
});

/** Text's right-click menu: a marked word's Spelling › first, and after Paragraph Options,
 * Insert Link, Set Proofing Language and New Comment (`152-`). */
export function textMenu(book: SlidesBook, view: SlidesView, entries: MenuEntry[]): MenuEntry[] {
  return [
    ...spellingEntries(book, view),
    ...entries,
    { type: 'divider' },
    {
      label: 'Insert Link',
      icon: 'insert:link',
      shortcut: 'mod+k',
      disabled: !canLink(book, view),
      run: () => openLink(book, view),
    },
    { type: 'divider' },
    proofingLanguageEntry(book, view),
    { type: 'divider' },
    {
      label: 'New Comment',
      icon: 'insert:new-comment',
      shortcut: 'mod+shift+m',
      run: () => newComment(book, view),
    },
  ];
}

/** A table cell's or a picture's right-click menu, after the clipboard's items; `undefined`
 * for others. */
export function objectMenu(
  book: SlidesBook,
  view: SlidesView,
  picked: ReturnType<typeof selectedObjects>,
  clipboard: MenuEntry[],
): MenuEntry[] | undefined {
  const only = picked.length === 1 ? picked[0] : undefined;
  const link = () => openLink(book, view);
  if (only?.kind === 'table')
    return [
      ...clipboard,
      { label: 'Split', run: () => splitMerged(book, view) },
      { label: 'Format Table', run: () => openFormatTable(book, view) },
      { type: 'divider' },
      { label: 'Bullet', icon: 'doc:bullets', submenu: () => bulletMenu(book, view) },
      { label: 'Numbering', icon: 'doc:numbering', submenu: () => numberingMenu(book, view) },
      {
        label: 'Paragraph Options',
        icon: 'doc:paragraph-options',
        run: () => openParagraph(book, view),
      },
      { type: 'divider' },
      { label: 'Insert Link', icon: 'insert:link', shortcut: 'mod+k', run: link },
      { type: 'divider' },
      proofingLanguageEntry(book, view),
      { type: 'divider' },
      {
        label: 'New Comment',
        icon: 'insert:new-comment',
        shortcut: 'mod+shift+m',
        run: () => newComment(book, view),
      },
    ];
  // A graphic's (`201-`, `189-`); Add Animation comes with Phase 4.
  if (only?.kind === 'picture' && selectedGraphic(book, view) === only.id)
    return [
      ...clipboard,
      {
        label: 'Layers',
        icon: 'doc:select',
        shortcut: 'mod+F10',
        run: () => openSelectionPane(book, view),
      },
      {
        label: 'Change Graphic',
        icon: 'sinsert:change-picture',
        submenu: () => changePictureEntries(book, view, only.id),
      },
      { label: 'Format Options', run: () => openFormatShape(book, view) },
      {
        label: 'Bring to Front',
        icon: 'insert:bring-to-front',
        submenu: () => [
          {
            label: 'Bring to Front',
            icon: 'insert:bring-to-front',
            run: () => restack(book, view, 'front'),
          },
          {
            label: 'Bring Forward',
            icon: 'insert:bring-forward',
            run: () => restack(book, view, 'forward'),
          },
        ],
      },
      {
        label: 'Send to Back',
        icon: 'insert:send-to-back',
        submenu: () => [
          {
            label: 'Send to Back',
            icon: 'insert:send-to-back',
            run: () => restack(book, view, 'back'),
          },
          {
            label: 'Send Backward',
            icon: 'insert:send-backward',
            run: () => restack(book, view, 'backward'),
          },
        ],
      },
      { label: 'Alt Text', icon: 'picture:alt-text', run: () => openAltText(book, view) },
      { type: 'divider' },
      {
        label: 'New Comment',
        icon: 'insert:new-comment',
        shortcut: 'mod+shift+m',
        run: () => newComment(book, view),
      },
    ];
  if (only?.kind === 'picture')
    return [
      ...clipboard,
      {
        label: 'Layers',
        icon: 'doc:select',
        shortcut: 'mod+F10',
        run: () => openSelectionPane(book, view),
      },
      { type: 'divider' },
      {
        label: 'Picture Border',
        icon: 'border-color',
        submenu: () => pictureBorderEntries(book, view),
      },
      {
        label: 'Set as Background',
        icon: 'insert:pictures',
        submenu: () => setAsBackgroundEntries(book, view, only.id),
      },
      { label: 'Arrange', submenu: () => arrangeEntries({ book, view }) },
      { type: 'divider' },
      { label: 'Alt Text', icon: 'picture:alt-text', run: () => openAltText(book, view) },
      {
        label: 'Format Picture',
        icon: 'picture:format-picture',
        run: () => openFormatPicture(book, view),
      },
      { type: 'divider' },
      {
        label: 'New Comment',
        icon: 'insert:new-comment',
        shortcut: 'mod+shift+m',
        run: () => newComment(book, view),
      },
    ];
  return undefined;
}

const joined = new WeakMap<
  readonly RibbonTabSpec[],
  WeakMap<readonly RibbonTabSpec[], readonly RibbonTabSpec[]>
>();

/** The tabs with the contextual ones after them: the same array for the same two. */
export function withContextual(
  tabs: readonly RibbonTabSpec[],
  extra: readonly RibbonTabSpec[],
): readonly RibbonTabSpec[] {
  if (!extra.length) return tabs;
  let byExtra = joined.get(tabs);
  if (!byExtra) joined.set(tabs, (byExtra = new WeakMap()));
  let both = byExtra.get(extra);
  if (!both) byExtra.set(extra, (both = [...tabs, ...extra]));
  return both;
}
