// The Design tab (SLIDES-RIBBON-005): themes (the deck's and the built-in ones), the theme's
// variants with Colors, Fonts and Background Styles, Slide Layout, Slide Size and Background.
import { type BuiltInTheme, Deck, type ThemeVariant } from '@usual-office/core/slides';
import { type ReactNode, useState } from 'react';

import { Group, MenuButton, RibbonDialog, RibbonTab } from '../editor/ribbon/controls.tsx';
import { openDialog } from '../editor/ribbon/hosts.tsx';
import type { MenuEntry } from '../editor/ribbon/menu.tsx';
import { run, selectedSlides } from './commands.ts';
import { openFormatBackground } from './FormatPane.tsx';
import { useDeckVersion } from './hooks.ts';
import { PX_PER_INCH } from './shapeCommands.ts';
import { InlineGallery } from './ShapeRibbon.tsx';
import type { SlidesBook } from './slidesBook.ts';
import { type SlidesView, useView } from './view.ts';

type Env = { book: SlidesBook; view: SlidesView };

let available: BuiltInTheme[] | undefined;
function builtIns(): BuiltInTheme[] {
  available ??= Deck.themesAvailable();
  return available;
}

type Choice = { theme: BuiltInTheme; variant: number };

/** The deck's first theme, as `designContext` gives it. */
function deckTheme(book: SlidesBook) {
  try {
    return book.deck.designContext().themes[0];
  } catch {
    return undefined;
  }
}

/** The built-in theme and variant the deck's theme is, if it is one. */
function currentChoice(book: SlidesBook): Choice | undefined {
  const t = deckTheme(book);
  if (!t) return undefined;
  const colors = JSON.stringify(t.colors.slice(2));
  for (const theme of builtIns()) {
    if (theme.name !== t.name) continue;
    const variant = theme.variants.findIndex((v) => JSON.stringify(v.colors.slice(2)) === colors);
    return { theme, variant: Math.max(0, variant) };
  }
  return undefined;
}

const color = (v: ThemeVariant, name: string) => v.colors.find(([n]) => n === name)?.[1] ?? '#000';

/** A theme or variant drawn small: its background, "Aa" in its heading font and its accents. */
function ThemeTile({ variant, font }: { variant: ThemeVariant; font: string | undefined }) {
  const bg = color(variant, variant.dark ? 'dk1' : 'lt1');
  const fg = color(variant, variant.dark ? 'lt1' : 'dk1');
  return (
    <span className="sl-theme-tile" style={{ background: bg, color: fg }}>
      {font !== undefined && <span style={{ fontFamily: `"${font}"` }}>Aa</span>}
      <span className="sl-theme-accents">
        {['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'].map((a) => (
          <span key={a} style={{ background: color(variant, a) }} />
        ))}
      </span>
    </span>
  );
}

function ThemesGallery({ book }: Env) {
  useDeckVersion(book);
  const current = currentChoice(book);
  const mine = deckTheme(book);
  type Item = { name: string; theme?: BuiltInTheme; own?: true };
  const items: Item[] = [
    ...(mine && !current
      ? [{ name: `This Presentation: ${mine.name ?? 'Theme'}`, own: true as const }]
      : []),
    ...builtIns().map((theme) => ({ name: theme.name, theme })),
  ];
  const ownVariant: ThemeVariant | undefined = mine
    ? { name: mine.name ?? '', dark: false, colors: mine.colors }
    : undefined;
  return (
    <InlineGallery
      label="Themes"
      items={items}
      inline={6}
      columns={4}
      name={(i) => i.name}
      current={(i) => (i.own ? true : current?.theme.id === i.theme?.id)}
      render={(i) =>
        i.own && ownVariant ? (
          <ThemeTile variant={ownVariant} font={mine?.majorFont ?? undefined} />
        ) : i.theme?.variants[0] ? (
          <ThemeTile variant={i.theme.variants[0]} font={i.theme.majorFont} />
        ) : null
      }
      onPick={(i) => {
        if (i.theme) run(book, [{ type: 'applyTheme', masters: [], theme: i.theme.id }]);
      }}
    />
  );
}

function VariantsGallery({ book, view }: Env) {
  useDeckVersion(book);
  const current = currentChoice(book);
  const theme = current?.theme ?? builtIns()[0];
  if (!theme) return null;
  const variants = theme.variants.map((v, index) => ({ v, index }));
  const setColors = (v: ThemeVariant) => {
    const t = deckTheme(book);
    if (t)
      run(book, [
        {
          type: 'updateTheme',
          theme: t.id,
          set: { colors: Object.fromEntries(v.colors) as unknown as Map<string, string> },
        },
      ]);
  };
  const setFonts = (major: string, minor: string) => {
    const t = deckTheme(book);
    if (t) run(book, [{ type: 'updateTheme', theme: t.id, set: { fonts: { major, minor } } }]);
  };
  const more: MenuEntry[] = [
    { type: 'divider' },
    {
      label: 'Colors',
      submenu: () =>
        builtIns().flatMap((t) =>
          t.variants.map((v) => ({
            label: v.name === t.name ? t.name : `${t.name} ${v.name}`,
            icon: (
              <span className="sl-color-strip" aria-hidden="true">
                {['accent1', 'accent2', 'accent3', 'accent4'].map((a) => (
                  <span key={a} style={{ background: color(v, a) }} />
                ))}
              </span>
            ),
            run: () => setColors(v),
          })),
        ),
    },
    {
      label: 'Fonts',
      submenu: () => {
        const seen = new Set<string>();
        return builtIns().flatMap((t) => {
          const key = `${t.majorFont}/${t.minorFont}`;
          if (seen.has(key)) return [];
          seen.add(key);
          return [
            {
              label: t.majorFont === t.minorFont ? t.majorFont : `${t.majorFont} / ${t.minorFont}`,
              run: () => setFonts(t.majorFont, t.minorFont),
            },
          ];
        });
      },
    },
    {
      label: 'Background Styles',
      submenu: () =>
        (['bg1', 'bg2', 'tx2', 'tx1'] as const).flatMap((scheme) =>
          [1, 2, 3].map((index) => ({
            label: `Style ${(['bg1', 'bg2', 'tx2', 'tx1'].indexOf(scheme) * 3 + index).toString()}`,
            run: () =>
              run(book, [
                {
                  type: 'setBackground',
                  targets: selectedSlides(book, view),
                  style: { index, color: { scheme } },
                },
              ]),
          })),
        ),
    },
  ];
  return (
    <InlineGallery
      label="Variants"
      items={variants}
      inline={4}
      columns={4}
      name={({ v }) => v.name}
      current={({ index }) => current?.variant === index}
      render={({ v }) => <ThemeTile variant={v} font={undefined} />}
      onPick={({ index }) =>
        run(book, [{ type: 'applyTheme', masters: [], theme: theme.id, variant: index }])
      }
      more={more}
    />
  );
}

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
      <Group name="Themes">
        <ThemesGallery book={book} view={view} />
      </Group>
      <Group name="Variants">
        <VariantsGallery book={book} view={view} />
      </Group>
      <Group name="Customize">
        {layoutButton}
        <SlideSizeButton book={book} view={view} />
        <BackgroundButton book={book} view={view} />
      </Group>
    </RibbonTab>
  );
}
