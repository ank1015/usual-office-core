// Slide Sorter's right-click menus, as PowerPoint for the web's (SLIDES-EDIT-009): a slide's
// Cut, Copy, Paste | New Slide, Duplicate Slide, Delete Slide | Hide Slide | Link to this Slide
// | Add Section, on the selected slides; a section header's Rename Section, Remove Section, Move
// Section Up and Move Section Down. Slide Master view's pane has the slide's items, off but Paste.
import type { SectionView } from '@usual-office/core/slides';

import { newComment } from '../comments/Comments.tsx';
import { layoutGallery } from '../menus.tsx';

import type { MenuEntry } from '../../editor/ribbon/menu.tsx';
import { showToast } from '../../editor/toast.tsx';
import { linkTo } from '../../host.tsx';
import {
  copySelection,
  clipKind,
  cutSelection,
  deleteSlides,
  duplicateSlides,
  hasClip,
  newSlide,
  paste,
  run,
  selectedSlides,
  setHidden,
  setLayout,
} from '../commands.ts';
import { addSection, renameSection } from '../sections.ts';
import type { SlidesBook } from '../slidesBook.ts';
import type { SlidesView } from '../view.ts';

/** The address of the shown slide, put on the clipboard (SLIDES-TAB-004). */
function copySlideLink(view: SlidesView): void {
  const route = view.host?.route;
  const slide = view.state.slide;
  if (!route || !slide) return;
  const { page: _page, ...address } = route;
  const url = linkTo(view.host, { ...address, slide });
  void navigator.clipboard.writeText(url).then(
    () => showToast('Link copied.', view.editor),
    () => showToast('The link could not be copied.', view.editor),
  );
}

/** A slide's menu; the thumbnails pane's has Slide Layout and New Comment too. */
export function slideMenu(
  book: SlidesBook,
  view: SlidesView,
  off = false,
  { thumbnails = false }: { thumbnails?: boolean } = {},
): MenuEntry[] {
  const summary = book.deck.summary();
  const slides = selectedSlides(book, view);
  const allHidden = slides.every((id) => summary.slides.find((s) => s.id === id)?.hidden);
  const thumbs = () => view.set({ focus: 'thumbnails' });
  const entries: MenuEntry[] = [
    {
      label: 'Cut',
      icon: 'cut',
      shortcut: 'mod+x',
      disabled: off,
      run: () => {
        thumbs();
        cutSelection(book, view);
      },
    },
    {
      label: 'Copy',
      icon: 'copy',
      shortcut: 'mod+c',
      disabled: off,
      run: () => {
        thumbs();
        copySelection(book, view);
      },
    },
    {
      label: 'Paste',
      icon: 'paste',
      shortcut: 'mod+v',
      // Slide Master view's pane pastes copied objects on the shown master or layout.
      disabled: off ? clipKind() !== 'objects' : !hasClip(),
      run: () => paste(book, view),
    },
    { type: 'divider' },
    {
      label: 'New Slide',
      icon: 'slides:new-slide',
      disabled: off,
      run: () => newSlide(book, view),
    },
    {
      label: 'Duplicate Slide',
      icon: 'slides:duplicate-slide',
      shortcut: 'mod+d',
      disabled: off,
      run: () => duplicateSlides(book, view),
    },
    {
      label: 'Delete Slide',
      icon: 'slides:delete-slide',
      disabled: off || slides.length >= summary.slideCount,
      run: () => deleteSlides(book, view),
    },
    { type: 'divider' },
    ...(thumbnails
      ? ([
          {
            label: 'Slide Layout',
            icon: 'slides:layout',
            submenu: () =>
              layoutGallery(
                book,
                view.state.slide,
                (layout) => setLayout(book, view, layout),
                summary.slides.find((s) => s.id === view.state.slide)?.layout,
              ),
          },
          { type: 'divider' },
        ] as MenuEntry[])
      : []),
    {
      label: allHidden && !off ? 'Show Slide' : 'Hide Slide',
      icon: 'slides:hide-slide',
      disabled: off,
      run: () => setHidden(book, view, !allHidden),
    },
    { type: 'divider' },
    {
      label: 'Link to this Slide',
      icon: 'insert:link',
      disabled: off,
      run: () => copySlideLink(view),
    },
    { type: 'divider' },
    {
      label: 'Add Section',
      icon: 'slides:section',
      disabled: off,
      run: () => addSection(book, view),
    },
    ...(thumbnails
      ? ([
          { type: 'divider' },
          {
            label: 'New Comment',
            icon: 'insert:new-comment',
            shortcut: 'mod+shift+m',
            run: () => newComment(book, view),
          },
        ] as MenuEntry[])
      : []),
  ];
  // Viewing (`191-viewing-thumbnail-menu.png`): only Copy and Link to this Slide.
  return book.viewing
    ? entries.map((e) => ('label' in e && KEPT_VIEWING.has(e.label) ? e : disable(e)))
    : entries;
}

const KEPT_VIEWING = new Set(['Copy', 'Link to this Slide']);
const disable = (e: MenuEntry): MenuEntry =>
  e.type === undefined || e.type === 'item' ? { ...e, disabled: true } : e;

export function sectionMenu(
  book: SlidesBook,
  view: SlidesView,
  section: SectionView | undefined,
): MenuEntry[] {
  const sections = book.deck.sections();
  const index = section ? sections.findIndex((s) => s.id === section.id) : -1;
  const move = (to: number) =>
    section && run(book, [{ type: 'moveSection', section: section.id, to }]);
  const entries: MenuEntry[] = [
    {
      label: 'Rename Section',
      disabled: !section,
      run: () => section && renameSection(view, section),
    },
    {
      label: 'Remove Section',
      disabled: !section,
      run: () =>
        section && run(book, [{ type: 'deleteSection', section: section.id, slides: 'keep' }]),
    },
    { label: 'Move Section Up', disabled: index <= 0, run: () => move(index - 1) },
    {
      label: 'Move Section Down',
      disabled: index < 0 || index >= sections.length - 1,
      run: () => move(index + 1),
    },
  ];
  return book.viewing ? entries.map(disable) : entries;
}
