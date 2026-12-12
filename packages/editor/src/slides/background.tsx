// Format Background (SLIDES-RIBBON-005): Design › Background ⌄ and the slide's right-click
// Background ›, as PowerPoint for the web has them: Solid Fill, Insert Picture, Apply to All and
// Reset Background.
import type { Op } from '@usual-office/core/slides';

import type { MenuEntry } from '../editor/ribbon/menu.tsx';
import { run, selectedSlides } from './commands.ts';
import { colorMenu } from './menus.tsx';
import { drawnLook, themeSwatches } from './shapeCommands.ts';
import type { SlidesBook } from './slidesBook.ts';
import type { SlidesView } from './view.ts';

/** The shown slide's background colour, as drawn. */
function backgroundColor(book: SlidesBook, slide: string | undefined): string | undefined {
  const fill = slide ? drawnLook(book, slide, slide)?.fill : undefined;
  return fill?.type === 'solid' ? fill.color.slice(0, 7) : undefined;
}

/** Picks a picture file and makes it the selected slides' background. */
function pictureBackground(book: SlidesBook, view: SlidesView): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/png,image/jpeg,image/gif,image/bmp,image/svg+xml';
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (!file) return;
    void file.arrayBuffer().then((buffer) => {
      const taken = new Set(book.deck.assets().map((a) => a.id));
      let n = taken.size + 1;
      while (taken.has(`image${n}`)) n += 1;
      const asset = `image${n}`;
      const ops: Op[] = [
        { type: 'addAsset', id: asset, mime: file.type, bytes: new Uint8Array(buffer) },
        {
          type: 'setBackground',
          targets: selectedSlides(book, view),
          fill: { type: 'picture', asset },
        },
      ];
      run(book, ops);
    });
  });
  input.click();
}

/** A picture's right-click Set as Background › (`184-`): the picture, uncropped, becomes the
 * background of its slide or of every slide, and leaves the slide (`185-`), as one undo step. */
export function setAsBackgroundEntries(
  book: SlidesBook,
  view: SlidesView,
  id: string,
): MenuEntry[] {
  const to = (targets: string[] | 'all') => {
    let asset: string | undefined;
    try {
      asset = book.deck.picture(id)?.asset ?? undefined;
    } catch {
      return;
    }
    if (!asset) return;
    if (
      run(book, [
        { type: 'setBackground', targets, fill: { type: 'picture', asset } } as Op,
        { type: 'deleteShapes', shapes: [id] },
      ])
    )
      view.set({ objects: [] });
  };
  const slide = view.state.slide;
  return [
    {
      label: 'Apply to this slide',
      icon: 'insert:pictures',
      run: () => slide && to([slide]),
    },
    { label: 'Apply to all slides', icon: 'fill-color', run: () => to('all') },
  ];
}

export function backgroundEntries(book: SlidesBook, view: SlidesView): MenuEntry[] {
  const slide = view.state.slide;
  const value = backgroundColor(book, slide);
  const solid = (color: string | null) => {
    if (color === null) return;
    run(book, [
      {
        type: 'setBackground',
        targets: selectedSlides(book, view),
        fill: { type: 'solid', color },
      },
    ]);
  };
  return [
    { type: 'heading', label: 'Format Background' },
    {
      label: 'Solid Fill',
      icon: 'fill-color',
      run: () => solid(value ?? '#ffffff'),
      submenu: () => colorMenu({ value, theme: themeSwatches(book), onPick: solid }),
    },
    {
      label: 'Insert Picture',
      icon: 'insert:pictures',
      submenu: () => [
        { type: 'heading', label: 'Picture as Background' },
        { label: 'This Device...', run: () => pictureBackground(book, view) },
      ],
    },
    {
      label: 'Apply to All',
      run: () => {
        if (!slide) return;
        // The shown slide's background, as it has it, on every slide.
        const fill = drawnLook(book, slide, slide)?.fill;
        run(book, [
          {
            type: 'setBackground',
            targets: 'all',
            fill:
              fill?.type === 'solid'
                ? // The drawn colour carries its alpha (#rrggbbaa); a background's is #rrggbb.
                  { type: 'solid', color: fill.color.slice(0, 7) }
                : fill?.type === 'image' && fill.asset
                  ? { type: 'picture', asset: fill.asset }
                  : null,
          } as Op,
        ]);
      },
    },
    {
      label: 'Reset Background',
      // On only when a selected slide has a background of its own.
      disabled: !selectedSlides(book, view).some((id) => {
        try {
          return book.deck.slide(id).ownBackground;
        } catch {
          return false;
        }
      }),
      run: () =>
        run(book, [{ type: 'setBackground', targets: selectedSlides(book, view), fill: null }]),
    },
  ];
}
