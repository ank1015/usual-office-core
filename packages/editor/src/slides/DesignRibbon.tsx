// The Design tab (SLIDES-RIBBON-005), as PowerPoint for the web has it without themes: Slide
// Layout, Slide Size and Background.
import { type ReactNode, useState } from 'react';

import { Group, MenuButton, RibbonDialog, RibbonTab } from '../editor/ribbon/controls.tsx';
import { openDialog } from '../editor/ribbon/hosts.tsx';
import { backgroundEntries } from './background.tsx';
import { run } from './commands.ts';
import { useDeckVersion } from './hooks.ts';
import { PX_PER_INCH } from './shapeCommands.ts';
import type { SlidesBook } from './slidesBook.ts';
import type { SlidesView } from './view.ts';

type Env = { book: SlidesBook; view: SlidesView };

const MM = PX_PER_INCH / 25.4;

/** Slide size for: PowerPoint's sizes in px (96 an inch), landscape, by group. */
const SIZES: { group: string; name: string; width: number; height: number }[] = [
  { group: 'Display', name: 'Widescreen', width: 1280, height: 720 },
  { group: 'Display', name: 'Overhead', width: 960, height: 720 },
  { group: 'Display', name: 'On-screen show (4:3)', width: 960, height: 720 },
  { group: 'Display', name: 'On-screen show (16:9)', width: 960, height: 540 },
  { group: 'Display', name: 'On-screen show (16:10)', width: 960, height: 600 },
  { group: 'Print', name: 'Letter paper (8.5x11 in)', width: 960, height: 720 },
  { group: 'Print', name: 'Ledger paper (11x17 in)', width: 1278.7, height: 959 },
  { group: 'Print', name: 'A3 paper (297x420 mm)', width: 1344, height: 1008 },
  { group: 'Print', name: 'A4 paper (210x297 mm)', width: 1039.7, height: 720 },
  { group: 'Print', name: 'B4 (ISO) paper (250x353 mm)', width: 1136.6, height: 852.5 },
  { group: 'Print', name: 'B5 (ISO) paper (176x250 mm)', width: 803.5, height: 602.9 },
  { group: 'Print', name: 'Banner', width: 768, height: 96 },
  { group: 'Other', name: '35mm slides', width: 1080, height: 720 },
];

const near = (a: number, b: number) => Math.abs(a - b) < 1;
const inches = (px: number) => `${Math.round((px / PX_PER_INCH) * 100) / 100} in`;
const fromInches = (text: string) => {
  const n = Number.parseFloat(text);
  return /mm/.test(text) ? n * MM : /cm/.test(text) ? n * MM * 10 : n * PX_PER_INCH;
};

function SlideSizeDialog({ book, close }: { book: SlidesBook; close: () => void }) {
  const context = book.deck.designContext();
  const found = SIZES.find(
    (s) =>
      (near(s.width, context.width) && near(s.height, context.height)) ||
      (near(s.height, context.width) && near(s.width, context.height)),
  );
  const [size, setSize] = useState(found?.name ?? 'Custom');
  const [width, setWidth] = useState(inches(context.width));
  const [height, setHeight] = useState(inches(context.height));
  const [portrait, setPortrait] = useState(context.height > context.width);
  const [scale, setScale] = useState<'fit' | 'none'>('fit');
  const pick = (name: string) => {
    setSize(name);
    const s = SIZES.find((x) => x.name === name);
    if (!s) return;
    const [w, h] = portrait ? [s.height, s.width] : [s.width, s.height];
    setWidth(inches(w));
    setHeight(inches(h));
  };
  const turn = (to: boolean) => {
    if (to === portrait) return;
    setPortrait(to);
    setWidth(height);
    setHeight(width);
  };
  return (
    <RibbonDialog
      title="Slide Size"
      close={close}
      submit={() => {
        const w = fromInches(width);
        const h = fromInches(height);
        if (w > 0 && h > 0) {
          run(book, [{ type: 'setSlideSize', width: w, height: h, scale }]);
          close();
        }
      }}
    >
      <div className="ribbon-dialog-fields sl-size-fields">
        <label className="sl-dialog-row">
          <span>Slide size for</span>
          <select value={size} onChange={(e) => pick(e.currentTarget.value)}>
            {['Display', 'Print', 'Other'].map((group) => (
              <optgroup key={group} label={group}>
                {SIZES.filter((s) => s.group === group).map((s) => (
                  <option key={s.name} value={s.name}>
                    {s.name}
                  </option>
                ))}
                {group === 'Other' && <option value="Custom">Custom</option>}
              </optgroup>
            ))}
          </select>
        </label>
        <label className="sl-dialog-row">
          <span>Width</span>
          <input
            value={width}
            onChange={(e) => {
              setWidth(e.currentTarget.value);
              setSize('Custom');
            }}
          />
        </label>
        <label className="sl-dialog-row">
          <span>Height</span>
          <input
            value={height}
            onChange={(e) => {
              setHeight(e.currentTarget.value);
              setSize('Custom');
            }}
          />
        </label>
        <fieldset className="sl-dialog-cards">
          <legend>Slide orientation</legend>
          <label>
            <input type="radio" checked={!portrait} onChange={() => turn(false)} />
            Landscape
          </label>
          <label>
            <input type="radio" checked={portrait} onChange={() => turn(true)} />
            Portrait
          </label>
        </fieldset>
        <fieldset className="sl-dialog-cards">
          <legend>Slide scale</legend>
          <label>
            <input type="radio" checked={scale === 'fit'} onChange={() => setScale('fit')} />
            Scale to fit
          </label>
          <label>
            <input type="radio" checked={scale === 'none'} onChange={() => setScale('none')} />
            Crop
          </label>
        </fieldset>
      </div>
    </RibbonDialog>
  );
}

function SlideSizeButton({ book }: Env) {
  useDeckVersion(book);
  const slideSize = book.deck.summary();
  const ratio = slideSize.width / slideSize.height;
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
          label: 'Custom Slide Size...',
          run: () =>
            openDialog((close) => <SlideSizeDialog book={book} close={close} />, book.editor),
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
        <MenuButton
          label="Background"
          icon="fill-color"
          text
          menu={() => backgroundEntries(book, view)}
        />
      </Group>
    </RibbonTab>
  );
}
