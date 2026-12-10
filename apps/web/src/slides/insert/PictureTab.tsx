// The contextual Picture tab as PowerPoint for the web has it (SLIDES-RIBBON-009,
// `131-picture-ribbon.png`), with the parts the deck can do: Change Picture, Reset Picture,
// Picture Border, Format Picture, Alt Text, Arrange, Crop and the ⋯ size. Edit Picture, Remove
// Background, Upscale, Erase and the Picture Styles gallery are left out.
import type { PictureView } from '@usual-office/core/slides';
import { useState } from 'react';

import {
  Button,
  Group,
  MenuButton,
  openDialog,
  openPane,
  RibbonTab,
  SplitButton,
} from '../../editor/ribbon/controls.tsx';
import { colorEntries } from '../../editor/ribbon/home/colors.tsx';
import type { MenuEntry } from '../../editor/ribbon/menu.tsx';
import { run, selectedObjects } from '../commands.ts';
import { useDeckVersion } from '../hooks.ts';
import { ArrangeButton, openAltText } from '../ShapeRibbon.tsx';
import { PX_PER_INCH, resize, setLine, setLineColor, themeSwatches } from '../shapeCommands.ts';
import { shapeEntries } from '../ShapesGallery.tsx';
import type { SlidesBook } from '../slidesBook.ts';
import { type SlidesView, useView } from '../view.ts';
import { toggleCrop, useCropping } from './crop.tsx';
import { IconsDialog } from './dialogs.tsx';
import { assetSize, changePictureFile, choosePictures } from './pictures.ts';

type Env = { book: SlidesBook; view: SlidesView };

export function pictureOf(book: SlidesBook, id: string | undefined): PictureView | null {
  if (!id) return null;
  try {
    return book.deck.picture(id);
  } catch {
    return null;
  }
}

/** The one picture selected. */
export function selectedPicture(book: SlidesBook, view: SlidesView): string | undefined {
  const objects = selectedObjects(book, view);
  return objects.length === 1 && objects[0]?.kind === 'picture' ? objects[0].id : undefined;
}

const WEIGHTS = [0.25, 0.5, 0.75, 1, 1.5, 2.25, 3, 4.5, 6];
const DASHES: [string, string][] = [
  ['solid', 'Solid'],
  ['sysDot', 'Round Dot'],
  ['sysDash', 'Square Dot'],
  ['dash', 'Dash'],
  ['dashDot', 'Dash Dot'],
  ['lgDash', 'Long Dash'],
  ['lgDashDot', 'Long Dash Dot'],
  ['lgDashDotDot', 'Long Dash Dot Dot'],
];

/** Picture Border ⌄, also the picture's right-click Picture Border ›. */
export function pictureBorderEntries(book: SlidesBook, view: SlidesView): MenuEntry[] {
  return [
    ...colorEntries({
      value: undefined,
      none: 'No Fill',
      theme: themeSwatches(book),
      onPick: (color) => setLineColor(book, view, color),
    }).map((e) =>
      e.type === undefined && e.label === 'No Fill'
        ? { ...e, label: 'No Outline' }
        : e.type === undefined && e.label === 'More Colors…'
          ? { ...e, label: 'More Picture Outline Colors…' }
          : e,
    ),
    { type: 'divider' },
    {
      label: 'Weight',
      submenu: () =>
        WEIGHTS.map((pt) => ({ label: `${pt} pt`, run: () => setLine(book, view, { width: pt }) })),
    },
    {
      label: 'Dashes',
      submenu: () =>
        DASHES.map(([dash, label]) => ({ label, run: () => setLine(book, view, { dash }) })),
    },
  ];
}

/** Reset Picture (no crop, line, effects or adjustments), and with its own size. */
async function resetPicture(book: SlidesBook, id: string, size: boolean) {
  const picture = pictureOf(book, id);
  const own = size && picture?.asset ? await assetSize(book, picture.asset) : undefined;
  book.seal();
  run(book, [
    {
      type: 'updateShape',
      shape: id,
      set: {
        crop: null,
        line: null,
        effects: null,
        adjust: { transparency: null },
        ...(own ? { width: own.width, height: own.height } : {}),
      },
    },
  ]);
  book.seal();
}

const pct = (v: number) => Math.round(v * 100);

const field = (label: string, px: number, commit: (px: number) => void) => {
  const value = `${(px / PX_PER_INCH).toFixed(2)}"`;
  return (
    <label className="sl-pane-row">
      <span>{label}</span>
      <input
        key={value}
        defaultValue={value}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        onBlur={(e) => {
          const next = Number.parseFloat(e.currentTarget.value.replace(/["in\s]/g, ''));
          if (Number.isFinite(next) && e.currentTarget.value !== value) commit(next * PX_PER_INCH);
        }}
      />
    </label>
  );
};

function FormatPicturePane({ book, view }: Env) {
  useDeckVersion(book);
  useView(view, (s) => s.objects);
  const id = selectedPicture(book, view);
  const picture = pictureOf(book, id);
  const object = selectedObjects(book, view)[0];
  const [draft, setDraft] = useState<number>();
  if (!id || !picture || !object) return null;
  const transparency = draft ?? pct(picture.transparency);
  const setTransparency = (value: number, key?: string) =>
    run(
      book,
      [{ type: 'updateShape', shape: id, set: { adjust: { transparency: value / 100 } } }],
      key,
    );
  const crop = picture.crop ?? { left: 0, top: 0, right: 0, bottom: 0 };
  const whole = {
    width: object.width / Math.max(0.01, 1 - (crop.left ?? 0) - (crop.right ?? 0)),
    height: object.height / Math.max(0.01, 1 - (crop.top ?? 0) - (crop.bottom ?? 0)),
  };

  // Crop position: the cropped box's place in the whole picture, keeping its size.
  const setCrop = (left: number, top: number, width: number, height: number) => {
    const l = left / whole.width;
    const t = top / whole.height;
    run(book, [
      {
        type: 'updateShape',
        shape: id,
        set: {
          width,
          height,
          crop: {
            left: l,
            top: t,
            right: 1 - l - width / whole.width,
            bottom: 1 - t - height / whole.height,
          },
        },
      },
    ]);
  };
  const left = (crop.left ?? 0) * whole.width;
  const top = (crop.top ?? 0) * whole.height;
  return (
    <div className="sl-format-picture">
      <section className="sl-pane-section">
        <h3 className="sl-pane-section-head">Picture Transparency</h3>
        <label className="sl-pane-row">
          <span>Transparency</span>
          <input
            type="range"
            min="0"
            max="100"
            value={transparency}
            onChange={(e) => {
              const v = Number(e.target.value);
              setDraft(v);
              setTransparency(v, `transparency:${id}`);
            }}
            onPointerUp={() => {
              setDraft(undefined);
              book.seal();
            }}
          />
          <output>{`${transparency}%`}</output>
        </label>
      </section>
      <section className="sl-pane-section" id="sl-format-picture-crop">
        <h3 className="sl-pane-section-head">Crop</h3>
        {field('Width', object.width, (px) => setCrop(left, top, px, object.height))}
        {field('Height', object.height, (px) => setCrop(left, top, object.width, px))}
        {field('Left', left, (px) => setCrop(px, top, object.width, object.height))}
        {field('Top', top, (px) => setCrop(left, px, object.width, object.height))}
      </section>
    </div>
  );
}

/** Format Picture (and Crop ⌄ › More Crop Options): the Format Picture pane. */
export function openFormatPicture(book: SlidesBook, view: SlidesView): void {
  openPane({
    id: 'slides-format-picture',
    title: 'Format Picture',
    render: () => <FormatPicturePane book={book} view={view} />,
  });
}

export function changePictureEntries(book: SlidesBook, view: SlidesView, id: string): MenuEntry[] {
  return [
    {
      label: 'This Device',
      icon: 'insert:pictures',
      run: () =>
        choosePictures((files) => {
          const file = files[0];
          if (file) void changePictureFile(book, id, file);
        }, false),
    },
    {
      label: 'Icons',
      icon: 'sinsert:icons',
      run: () =>
        openDialog((close) => <IconsDialog book={book} view={view} close={close} replace={id} />),
    },
  ];
}

function SizeField({ book, view, side }: Env & { side: 'width' | 'height' }) {
  const first = selectedObjects(book, view)[0];
  const label = side === 'width' ? 'Width' : 'Height';
  const value = first ? `${(first[side] / PX_PER_INCH).toFixed(2)}"` : '';
  return (
    <label className="sl-size-box">
      <span>{label}</span>
      <input
        key={value}
        aria-label={label}
        defaultValue={value}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        onBlur={(e) => {
          const inches = Number.parseFloat(e.currentTarget.value.replace(/["in\s]/g, ''));
          if (Number.isFinite(inches) && e.currentTarget.value !== value)
            resize(book, view, side, inches * PX_PER_INCH, true);
        }}
      />
    </label>
  );
}

export function PictureTab({ book, view }: Env) {
  useDeckVersion(book);
  useView(view, (s) => s.objects);
  const cropping = useCropping(view);
  const id = selectedPicture(book, view);
  if (!id) return <RibbonTab label="Picture">{null}</RibbonTab>;
  return (
    <RibbonTab label="Picture">
      <Group name="Adjust">
        <MenuButton
          label="Change Picture"
          icon="sinsert:change-picture"
          menu={() => changePictureEntries(book, view, id)}
        />
        <SplitButton
          label="Reset Picture"
          icon="picture:reset-picture"
          text
          onClick={() => void resetPicture(book, id, false)}
          menu={() => [
            { label: 'Reset Picture', run: () => void resetPicture(book, id, false) },
            { label: 'Reset Picture & Size', run: () => void resetPicture(book, id, true) },
          ]}
        />
      </Group>
      <Group name="Picture Styles">
        <MenuButton
          label="Picture Border"
          icon="border-color"
          menuRole="dialog"
          menuClassName="x-color-menu"
          menu={() => pictureBorderEntries(book, view)}
        />
        <Button
          label="Format Picture"
          icon="picture:format-picture"
          text
          onClick={() => openFormatPicture(book, view)}
        />
      </Group>
      <Group name="Accessibility">
        <Button
          label="Alt Text"
          icon="picture:alt-text"
          text
          onClick={() => openAltText(book, view)}
        />
      </Group>
      <Group name="Arrange">
        <ArrangeButton book={book} view={view} text />
      </Group>
      <Group
        name="Size"
        more={
          <>
            <SizeField book={book} view={view} side="width" />
            <SizeField book={book} view={view} side="height" />
          </>
        }
      >
        <SplitButton
          label="Crop"
          icon="picture:crop"
          text
          pressed={!!cropping}
          onClick={() => toggleCrop(view, id)}
          menu={() => [
            { label: 'Crop', icon: 'picture:crop', run: () => toggleCrop(view, id) },
            {
              label: 'Crop to Shape',
              submenu: () =>
                shapeEntries((geometry) =>
                  run(book, [{ type: 'changeShape', shape: id, geometry }]),
                ),
            },
            {
              label: 'More Crop Options',
              icon: 'picture:crop-options',
              run: () => openFormatPicture(book, view),
            },
          ]}
        />
      </Group>
    </RibbonTab>
  );
}
