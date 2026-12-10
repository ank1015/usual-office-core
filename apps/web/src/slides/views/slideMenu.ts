// The slides' right-click menu in Slide Sorter: the thumbnails pane's (SLIDES-EDIT-002, -009),
// acting on the selected slides.
import type { MenuEntry } from '../../editor/ribbon/menu.tsx';
import {
  copySelection,
  cutSelection,
  deleteSlides,
  duplicateSlides,
  hasClip,
  layoutsFor,
  newSlide,
  paste,
  selectedSlides,
  setHidden,
  setLayout,
} from '../commands.ts';
import type { SlidesBook } from '../slidesBook.ts';
import type { SlidesView } from '../view.ts';

export function slideMenu(book: SlidesBook, view: SlidesView): MenuEntry[] {
  const summary = book.deck.summary();
  const slides = selectedSlides(book, view);
  const allHidden = slides.every((id) => summary.slides.find((s) => s.id === id)?.hidden);
  const thumbs = () => view.set({ focus: 'thumbnails' });
  return [
    {
      label: 'Cut',
      icon: 'cut',
      shortcut: 'mod+x',
      run: () => {
        thumbs();
        cutSelection(book, view);
      },
    },
    {
      label: 'Copy',
      icon: 'copy',
      shortcut: 'mod+c',
      run: () => {
        thumbs();
        copySelection(book, view);
      },
    },
    {
      label: 'Paste',
      icon: 'paste',
      shortcut: 'mod+v',
      disabled: !hasClip(),
      run: () => paste(book, view),
    },
    { type: 'divider' },
    { label: 'New Slide', icon: 'slides:new-slide', run: () => newSlide(book, view) },
    {
      label: 'Duplicate Slide',
      icon: 'slides:duplicate-slide',
      shortcut: 'mod+d',
      run: () => duplicateSlides(book, view),
    },
    {
      label: 'Delete Slide',
      icon: 'slides:delete-slide',
      disabled: slides.length >= summary.slideCount,
      run: () => deleteSlides(book, view),
    },
    { type: 'divider' },
    {
      label: 'Slide Layout',
      icon: 'slides:layout',
      submenu: () =>
        layoutsFor(book, view.state.slide).map((l) => ({
          label: l.name,
          checked: slides.every((id) => summary.slides.find((s) => s.id === id)?.layout === l.id),
          run: () => setLayout(book, view, l.id),
        })),
    },
    { type: 'divider' },
    {
      label: allHidden ? 'Show Slide' : 'Hide Slide',
      icon: 'slides:hide-slide',
      run: () => setHidden(book, view, !allHidden),
    },
  ];
}
