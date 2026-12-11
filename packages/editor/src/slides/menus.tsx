// Menus PowerPoint for the web has in more than one place (SLIDES-RIBBON-002): its colour menus,
// the layout pictures of New Slide and Layout, Bullets, Numbering Library and Align.
import type { LayoutView, ParaSet } from '@usual-office/core/slides';

import { Tiles } from '../editor/ribbon/controls.tsx';
import {
  openMoreColors,
  STANDARD,
  Swatches,
  themeGrid,
  type ThemeSwatch,
} from '../editor/ribbon/home/colors.tsx';
import type { MenuEntry } from '../editor/ribbon/menu.tsx';
import { IconTiles } from '../doc/menus.tsx';
import { formatParagraphs, layoutsFor, run, textTargets } from './commands.ts';
import type { SlidesBook } from './slidesBook.ts';
import type { SlidesView } from './view.ts';

type BulletSpec = NonNullable<ParaSet['bullet']>;

type EyeDropperResult = { sRGBHex: string };
type EyeDropperApi = new () => { open: () => Promise<EyeDropperResult> };

/** Eyedropper: picks a colour from the screen, where the browser can. */
export function eyedropperEntry(onPick: (color: string) => void): MenuEntry {
  const api = (globalThis as { EyeDropper?: EyeDropperApi }).EyeDropper;
  return {
    label: 'Eyedropper',
    icon: 'eyedropper',
    disabled: api === undefined,
    run: () => {
      if (!api) return;
      new api()
        .open()
        .then((r) => onPick(r.sRGBHex.toLowerCase()))
        .catch(() => undefined);
    },
  };
}

/**
 * PowerPoint's colour menu: Theme Colors, Standard Colors, its reset (No Fill, No Outline) when
 * it has one, then More … Colors... and Eyedropper.
 */
export function colorMenu({
  value,
  onPick,
  theme,
  none,
  more = 'More Colors...',
}: {
  value: string | undefined;
  onPick: (color: string | null) => void;
  theme?: ThemeSwatch[] | undefined;
  none?: string | undefined;
  more?: string;
}): MenuEntry[] {
  return [
    { type: 'heading', label: 'Theme Colors' },
    {
      type: 'custom',
      label: 'Theme Colors',
      render: (close) => (
        <Swatches rows={themeGrid(theme)} value={value} onPick={onPick} close={close} />
      ),
    },
    { type: 'heading', label: 'Standard Colors' },
    {
      type: 'custom',
      label: 'Standard Colors',
      render: (close) => (
        <Swatches
          rows={[STANDARD.map(([name, color]) => ({ name, color }))]}
          value={value}
          onPick={onPick}
          close={close}
        />
      ),
    },
    ...(none === undefined
      ? []
      : ([{ label: none, icon: 'no-fill', run: () => onPick(null) }] as MenuEntry[])),
    { type: 'divider' },
    { label: more, icon: 'more-colors', run: () => openMoreColors(value, onPick) },
    eyedropperEntry(onPick),
  ];
}

/** The layouts PowerPoint for the web offers: the master's, without the vertical-text ones. */
export function galleryLayouts(book: SlidesBook, slide: string | undefined): LayoutView[] {
  return layoutsFor(book, slide).filter((l) => l.type !== 'vertTx' && l.type !== 'vertTitleAndTx');
}

/** A layout drawn as PowerPoint's gallery draws it: its placeholders as dotted boxes. */
function LayoutPicture({
  layout,
  width,
  height,
  current,
}: {
  layout: LayoutView;
  width: number;
  height: number;
  current: boolean;
}) {
  return (
    <span className="sl-layout-tile" data-current={current || undefined}>
      <svg viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
        <rect className="sl-layout-page" x={0} y={0} width={width} height={height} />
        {layout.placeholders.map((p, i) => (
          <rect
            key={i}
            className="sl-layout-box"
            x={p.x}
            y={p.y}
            width={p.width}
            height={p.height}
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </svg>
      <span className="sl-layout-name">{layout.name}</span>
    </span>
  );
}

/** New Slide ⌄ and Layout ⌄: the master's name, then its layouts as pictures. */
export function layoutGallery(
  book: SlidesBook,
  slide: string | undefined,
  pick: (layout: string) => void,
  current?: string,
): MenuEntry[] {
  const layouts = galleryLayouts(book, slide);
  const master = book.deck.masters().find((m) => m.id === layouts[0]?.master);
  // Headed as PowerPoint heads it: the master's theme's name (`31-new-slide-menu.png`).
  const theme = book.deck.designContext().themes.find((t) => t.id === master?.theme)?.name;
  const { width, height } = book.deck.summary();
  return [
    { type: 'heading', label: theme || master?.name || 'Layouts' },
    {
      type: 'custom',
      label: 'Layouts',
      render: () => (
        <Tiles
          label="Layouts"
          items={layouts}
          columns={3}
          className="sl-layout-tiles"
          name={(l) => l.name}
          render={(l) => (
            <LayoutPicture layout={l} width={width} height={height} current={l.id === current} />
          )}
          onPick={(l) => pick(l.id)}
        />
      ),
    },
  ];
}

/** Bullets ⌄'s characters, None first. */
const BULLETS = ['•', '○', '■', '❑', '❖', '➢', '✓'];

/** The three multi-level lists: each level's bullet or numbering. */
const MULTILEVEL: { name: string; levels: BulletSpec[]; shown: [string, string, string] }[] = [
  {
    name: '1. / a. / i.',
    shown: ['1.', 'a.', 'i.'],
    levels: [
      { type: 'number', scheme: 'arabicPeriod' },
      { type: 'number', scheme: 'alphaLcPeriod' },
      { type: 'number', scheme: 'romanLcPeriod' },
    ],
  },
  {
    name: '1) / a) / i)',
    shown: ['1)', 'a)', 'i)'],
    levels: [
      { type: 'number', scheme: 'arabicParenR' },
      { type: 'number', scheme: 'alphaLcParenR' },
      { type: 'number', scheme: 'romanLcParenR' },
    ],
  },
  {
    name: '❖ / ➢ / ■',
    shown: ['❖', '➢', '■'],
    levels: [
      { type: 'char', char: '❖' },
      { type: 'char', char: '➢' },
      { type: 'char', char: '■' },
    ],
  },
];

/** A list on each paragraph by its level: the targets' paragraphs one by one. */
function applyMultilevel(book: SlidesBook, view: SlidesView, levels: BulletSpec[]): void {
  const ops = textTargets(book, view).flatMap((t) => {
    let text = '';
    try {
      text = book.deck.plainText(t.id);
    } catch {
      return [];
    }
    let start = 0;
    return text.split('\n').flatMap((para) => {
      const from = start;
      const to = start + para.length;
      start = to + 1;
      if (to < t.from || from > t.to) return [];
      let level = 1;
      try {
        level = book.deck.textFormat(t.id, from, from).paragraph.level ?? 1;
      } catch {
        level = 1;
      }
      const bullet = levels[Math.min(level, levels.length) - 1];
      if (!bullet) return [];
      return [{ type: 'formatParagraphs', target: t.id, from, to, set: { bullet } } as const];
    });
  });
  run(book, ops);
}

export function bulletMenu(book: SlidesBook, view: SlidesView): MenuEntry[] {
  const set = (bullet: BulletSpec) => formatParagraphs(book, view, { bullet });
  return [
    { type: 'heading', label: 'Bullets' },
    {
      type: 'custom',
      label: 'Bullets',
      render: () => (
        <Tiles
          label="Bullets"
          items={['None', ...BULLETS]}
          columns={4}
          className="sl-bullet-tiles"
          name={(b) => b}
          render={(b) => <span className="sl-bullet">{b}</span>}
          onPick={(b) => set(b === 'None' ? { type: 'none' } : { type: 'char', char: b })}
        />
      ),
    },
    { type: 'heading', label: 'Multi-Level List' },
    {
      type: 'custom',
      label: 'Multi-Level List',
      render: () => (
        <Tiles
          label="Multi-Level List"
          items={MULTILEVEL}
          columns={3}
          className="sl-bullet-tiles"
          name={(list) => list.name}
          render={(list) => (
            <span className="sl-list-tile">
              {list.shown.map((mark, depth) => (
                <span key={mark} style={{ paddingLeft: depth * 6 }}>
                  {mark}
                </span>
              ))}
            </span>
          )}
          onPick={(list) => applyMultilevel(book, view, list.levels)}
        />
      ),
    },
  ];
}

const NUMBERING: (readonly [string, string])[] = [
  ['1. 2. 3.', 'arabicPeriod'],
  ['1) 2) 3)', 'arabicParenR'],
  ['I. II. III.', 'romanUcPeriod'],
  ['A. B. C.', 'alphaUcPeriod'],
  ['a) b) c)', 'alphaLcParenR'],
  ['a. b. c.', 'alphaLcPeriod'],
  ['i. ii. iii.', 'romanLcPeriod'],
];

export function numberingMenu(book: SlidesBook, view: SlidesView): MenuEntry[] {
  return [
    {
      type: 'custom',
      label: 'Numbering Library',
      render: () => (
        <Tiles
          label="Numbering Library"
          items={[['None', 'none'] as const, ...NUMBERING]}
          columns={4}
          className="sl-bullet-tiles"
          name={([name]) => name}
          render={([name]) => (
            <span className="sl-list-tile">
              {name === 'None' ? 'None' : name.split(' ').map((n) => <span key={n}>{n}</span>)}
            </span>
          )}
          onPick={([, scheme]) =>
            formatParagraphs(book, view, {
              bullet: scheme === 'none' ? { type: 'none' } : { type: 'number', scheme },
            })
          }
        />
      ),
    },
  ];
}

/** Align ⌄: the paragraphs' alignment, then the text's place in its box. */
export function alignMenu(
  book: SlidesBook,
  view: SlidesView,
  align: string | undefined,
  anchor: string | undefined,
): MenuEntry[] {
  const body = (set: { anchor: string }) =>
    run(
      book,
      textTargets(book, view).map(
        (t) => ({ type: 'setBodyProperties', target: t.id, set }) as const,
      ),
    );
  return [
    { type: 'heading', label: 'Alignment' },
    {
      type: 'custom',
      label: 'Alignment',
      render: () => (
        <div className="sl-align-tiles">
          <IconTiles
            label="Horizontal alignment"
            columns={4}
            tiles={(
              [
                ['Align Left', 'align-left', 'l'],
                ['Center', 'align-center', 'ctr'],
                ['Align Right', 'align-right', 'r'],
                ['Justify', 'doc:align-justify', 'just'],
              ] as const
            ).map(([name, icon, value]) => ({
              name,
              icon,
              checked: align === value,
              run: () => formatParagraphs(book, view, { align: value }),
            }))}
          />
          <IconTiles
            label="Vertical alignment"
            columns={3}
            tiles={(
              [
                ['Align Top', 'align-top', 'top'],
                ['Align Middle', 'align-middle', 'middle'],
                ['Align Bottom', 'align-bottom', 'bottom'],
              ] as const
            ).map(([name, icon, value]) => ({
              name,
              icon,
              checked: anchor === value,
              run: () => body({ anchor: value }),
            }))}
          />
        </div>
      ),
    },
  ];
}
