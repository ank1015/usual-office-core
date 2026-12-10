// The Design tab (SLIDES-RIBBON-005): themes (the deck's and the built-in ones), the theme's
// variants with Colors, Fonts and Background Styles, Slide Layout, Slide Size and Background.
import { type ReactNode, useState } from 'react';

import { Group, MenuButton, RibbonDialog, RibbonTab } from '../editor/ribbon/controls.tsx';
import { openDialog } from '../editor/ribbon/hosts.tsx';
import { run, selectedSlides } from './commands.ts';
import { openFormatBackground } from './FormatPane.tsx';
import { useDeckVersion } from './hooks.ts';
import { PX_PER_INCH } from './shapeCommands.ts';
import type { SlidesBook } from './slidesBook.ts';
import { type SlidesView, useView } from './view.ts';

type Env = { book: SlidesBook; view: SlidesView };

function CustomSizeDialog({ book, close }: { book: SlidesBook; close: () => void }) {
  const context = book.deck.designContext();
  const [width, setWidth] = useState((context.width / PX_PER_INCH).toFixed(2));
  const [height, setHeight] = useState((context.height / PX_PER_INCH).toFixed(2));
  const [scale, setScale] = useState<'maximize' | 'fit'>('fit');
  return (
    <RibbonDialog
      title="Slide Size"
      close={close}
      submit={() => {
        const w = Number.parseFloat(width) * PX_PER_INCH;
        const h = Number.parseFloat(height) * PX_PER_INCH;
        if (w > 0 && h > 0) {
          run(book, [{ type: 'setSlideSize', width: w, height: h, scale }]);
          close();
        }
      }}
    >
      <label className="sl-dialog-row">
        <span>Width</span>
        <input aria-label="Width" value={width} onChange={(e) => setWidth(e.currentTarget.value)} />
      </label>
      <label className="sl-dialog-row">
        <span>Height</span>
        <input
          aria-label="Height"
          value={height}
          onChange={(e) => setHeight(e.currentTarget.value)}
        />
      </label>
      <label className="sl-dialog-row">
        <input type="radio" checked={scale === 'maximize'} onChange={() => setScale('maximize')} />
        <span>Maximize</span>
      </label>
      <label className="sl-dialog-row">
        <input type="radio" checked={scale === 'fit'} onChange={() => setScale('fit')} />
        <span>Ensure Fit</span>
      </label>
    </RibbonDialog>
  );
}

function SlideSizeButton({ book }: Env) {
  useDeckVersion(book);
  const context = book.deck.designContext();
  const ratio = context.width / context.height;
  const size = (width: number, height: number) =>
    run(book, [{ type: 'setSlideSize', width, height, scale: 'fit' }]);
  return (
    <MenuButton
      label="Slide Size"
      icon="layout:paper"
      text
      menu={() => [
        {
          label: 'Standard (4:3)',
          checked: Math.abs(ratio - 4 / 3) < 0.01,
          run: () => size(960, 720),
        },
        {
          label: 'Widescreen (16:9)',
          checked: Math.abs(ratio - 16 / 9) < 0.01,
          run: () => size(1280, 720),
        },
        { type: 'divider' },
        {
          label: 'Custom Slide Size…',
          run: () => openDialog((close) => <CustomSizeDialog book={book} close={close} />),
        },
      ]}
    />
  );
}

function BackgroundButton({ book, view }: Env) {
  useDeckVersion(book);
  const slide = useView(view, (s) => s.slide);
  let hidden = false;
  try {
    hidden = slide ? !book.deck.slide(slide).showMasterShapes : false;
  } catch {
    hidden = false;
  }
  return (
    <MenuButton
      label="Background"
      icon="fill-color"
      text
      menu={() => [
        { label: 'Format Background…', run: () => openFormatBackground(book, view) },
        {
          label: 'Hide Background Graphics',
          checked: hidden,
          run: () =>
            run(
              book,
              selectedSlides(book, view).map((s) => ({
                type: 'updateSlide',
                slide: s,
                set: { showMasterShapes: hidden },
              })),
            ),
        },
        {
          label: 'Reset Background',
          run: () =>
            run(book, [{ type: 'setBackground', targets: selectedSlides(book, view), fill: null }]),
        },
      ]}
    />
  );
}

export function DesignTab({ book, view, layoutButton }: Env & { layoutButton: ReactNode }) {
  return (
    <RibbonTab label="Design">
      <Group name="Customize">
        {layoutButton}
        <SlideSizeButton book={book} view={view} />
        <BackgroundButton book={book} view={view} />
      </Group>
    </RibbonTab>
  );
}
