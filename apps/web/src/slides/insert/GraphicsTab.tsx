// The contextual Graphics tab of an icon or another SVG picture, as PowerPoint for the web has
// it (SLIDES-RIBBON-009, `200-graphics-ribbon.png`): the Graphics Styles gallery (`186-`),
// Change Graphic, Graphics Fill (`187-`), Graphics Outline (`188-`), Alt Text, Arrange and the
// size. A graphic's colours are its SVG's: a style, a fill or an outline writes the SVG again
// with them and changes the picture to it, as one undo step.
import type { CSSProperties } from 'react';

import {
  Button,
  Gallery,
  Group,
  MenuButton,
  RibbonTab,
  Tiles,
} from '../../editor/ribbon/controls.tsx';
import type { MenuEntry } from '../../editor/ribbon/menu.tsx';
import { run, selectedObjects } from '../commands.ts';
import { useDeckVersion } from '../hooks.ts';
import { colorMenu } from '../menus.tsx';
import { ArrangeButton, InlineGallery, openAltText } from '../ShapeRibbon.tsx';
import { themeSwatches } from '../shapeCommands.ts';
import type { SlidesBook } from '../slidesBook.ts';
import { type SlidesView, useView } from '../view.ts';
import { themeColor } from './dialogs.tsx';
import { changePictureEntries, PictureSize, selectedPicture } from './PictureTab.tsx';
import { assetIds } from './pictures.ts';

type Env = { book: SlidesBook; view: SlidesView };

/** What a style, Graphics Fill or Graphics Outline sets: a colour, `null` for none. */
type Look = { fill?: string | null; outline?: string | null };

/** The picture's asset when it is an SVG. */
function svgAsset(book: SlidesBook, id: string): string | undefined {
  try {
    const asset = book.deck.picture(id)?.asset;
    if (!asset) return undefined;
    const type = book.deck.assets().find((a) => a.id === asset)?.type;
    return type === 'image/svg+xml' ? asset : undefined;
  } catch {
    return undefined;
  }
}

/** The one graphic (SVG picture) selected. */
export function selectedGraphic(book: SlidesBook, view: SlidesView): string | undefined {
  const id = selectedPicture(book, view);
  return id && svgAsset(book, id) ? id : undefined;
}

const DRAWN = 'path, rect, circle, ellipse, polygon, polyline, line, text, use';
const KEPT = 'defs, clipPath, mask, pattern, marker, symbol';

/** The SVG with every drawn element filled and outlined as `look` says, over its own styles. */
export function recolorSvg(text: string, look: Look, strokeWidth: number): string | undefined {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = doc.documentElement;
  if (root.nodeName !== 'svg' || doc.querySelector('parsererror')) return undefined;
  for (const el of root.querySelectorAll<SVGElement>(DRAWN)) {
    if (el.parentElement?.closest(KEPT)) continue;
    if (look.fill !== undefined) el.style.setProperty('fill', look.fill ?? 'none');
    if (look.outline !== undefined) {
      el.style.setProperty('stroke', look.outline ?? 'none');
      if (look.outline) el.style.setProperty('stroke-width', String(strokeWidth));
      else el.style.removeProperty('stroke-width');
    }
  }
  return new XMLSerializer().serializeToString(doc);
}

/** Sets the selected graphic's fill and outline. */
export function setGraphicLook(book: SlidesBook, view: SlidesView, look: Look) {
  const id = selectedGraphic(book, view);
  const asset = id && svgAsset(book, id);
  const bytes = asset ? book.deck.assetBytes(asset) : undefined;
  if (!id || !bytes) return;
  // A ¾ pt outline at the size the graphic is shown, in the SVG's own units.
  const text = new TextDecoder().decode(bytes);
  const shown = selectedObjects(book, view)[0]?.width ?? 96;
  const box = /viewBox\s*=\s*["']\s*[-\d.e]+[\s,]+[-\d.e]+[\s,]+([\d.e]+)/i.exec(text)?.[1];
  const units = box ? Number.parseFloat(box) : shown;
  const svg = recolorSvg(text, look, Math.round((units / shown) * 1000) / 1000);
  if (!svg) return;
  const next = assetIds(book)();
  run(book, [
    { type: 'addAsset', id: next, mime: 'image/svg+xml', bytes: new TextEncoder().encode(svg) },
    { type: 'changePicture', shape: id, asset: next },
  ]);
}

const COLUMNS: [string, string][] = [
  ['Dark 1', 'dk1'],
  ['Accent 1', 'accent1'],
  ['Accent 2', 'accent2'],
  ['Accent 3', 'accent3'],
  ['Accent 4', 'accent4'],
  ['Accent 5', 'accent5'],
  ['Accent 6', 'accent6'],
];

/** A Graphics Styles tile: its name and the theme colours it uses (`null`: none). */
type GraphicStyle = { name: string; fill: string | null; outline: string | null };

/** PowerPoint's 28 Graphics Styles, in its order: four rows of Dark 1 and the six accents. */
const STYLES: GraphicStyle[] = [
  ...COLUMNS.map(([n, c]) => ({
    name: `Light 1 Fill, Colored Outline - ${n}`,
    fill: 'lt1',
    outline: c,
  })),
  ...COLUMNS.map(([n, c]) => ({ name: `Colored Fill - ${n}, No Outline`, fill: c, outline: null })),
  ...COLUMNS.map(([n, c]) => ({
    name: `Colored Fill - ${n}, Dark 1 Outline`,
    fill: c,
    outline: 'dk1',
  })),
  ...COLUMNS.map(([n, c]) => ({
    name: `Transparent, Colored Outline - ${n}`,
    fill: null,
    outline: c,
  })),
];

function setStyle(book: SlidesBook, view: SlidesView, s: GraphicStyle) {
  const color = (c: string | null) => (c ? themeColor(book, c) : null);
  setGraphicLook(book, view, { fill: color(s.fill), outline: color(s.outline) });
}

function StyleTile({ book, style }: { book: SlidesBook; style: GraphicStyle }) {
  const css: CSSProperties = {
    borderColor: style.outline ? themeColor(book, style.outline) : 'transparent',
  };
  if (style.fill) css.background = themeColor(book, style.fill);
  return (
    <span className="sl-graphic-tile" data-transparent={!style.fill || undefined} style={css} />
  );
}

export function GraphicStylesGallery({ book, view, inline }: Env & { inline: number }) {
  useDeckVersion(book);
  const label = 'Graphics Styles';
  const render = (s: GraphicStyle) => <StyleTile book={book} style={s} />;
  // In the mini toolbar: a button for the gallery.
  if (!inline)
    return (
      <Gallery
        label={label}
        icon="cell-styles"
        menu={() => [
          {
            type: 'custom',
            label,
            render: () => (
              <Tiles
                label={label}
                items={STYLES}
                columns={7}
                name={(s) => s.name}
                render={render}
                onPick={(s) => setStyle(book, view, s)}
              />
            ),
          },
        ]}
      />
    );
  return (
    <InlineGallery
      label={label}
      items={STYLES}
      inline={inline}
      columns={7}
      name={(s) => s.name}
      render={render}
      onPick={(s) => setStyle(book, view, s)}
    />
  );
}

export function graphicsFillEntries(book: SlidesBook, view: SlidesView): MenuEntry[] {
  return colorMenu({
    value: undefined,
    none: 'No Fill',
    more: 'More Fill Colors...',
    theme: themeSwatches(book),
    onPick: (color) => setGraphicLook(book, view, { fill: color }),
  });
}

export function graphicsOutlineEntries(book: SlidesBook, view: SlidesView): MenuEntry[] {
  return colorMenu({
    value: undefined,
    none: 'No Outline',
    more: 'More Outline Colors...',
    theme: themeSwatches(book),
    onPick: (color) => setGraphicLook(book, view, { outline: color }),
  });
}

export function GraphicsFillButton({ book, view, text }: Env & { text?: boolean }) {
  return (
    <MenuButton
      label="Graphics Fill"
      icon="fill-color"
      text={text}
      menuRole="dialog"
      menuClassName="x-color-menu"
      menu={() => graphicsFillEntries(book, view)}
    />
  );
}

export function GraphicsOutlineButton({ book, view, text }: Env & { text?: boolean }) {
  return (
    <MenuButton
      label="Graphics Outline"
      icon="border-color"
      text={text}
      menuRole="dialog"
      menuClassName="x-color-menu"
      menu={() => graphicsOutlineEntries(book, view)}
    />
  );
}

export function GraphicsTab({ book, view }: Env) {
  useDeckVersion(book);
  useView(view, (s) => s.objects);
  const id = selectedGraphic(book, view);
  if (!id) return <RibbonTab label="Graphics">{null}</RibbonTab>;
  return (
    <RibbonTab label="Graphics">
      <Group name="Graphics Styles">
        <GraphicStylesGallery book={book} view={view} inline={7} />
      </Group>
      <Group name="Change">
        <MenuButton
          label="Change Graphic"
          icon="sinsert:change-picture"
          text
          menu={() => changePictureEntries(book, view, id)}
        />
      </Group>
      <Group name="Graphics Format">
        <GraphicsFillButton book={book} view={view} text />
        <GraphicsOutlineButton book={book} view={view} text />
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
      <Group name="Size">
        <PictureSize book={book} view={view} side="width" />
        <PictureSize book={book} view={view} side="height" />
      </Group>
    </RibbonTab>
  );
}
