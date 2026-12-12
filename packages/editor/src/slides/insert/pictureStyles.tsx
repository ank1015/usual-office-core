// The Picture Styles gallery (SLIDES-RIBBON-009, `134-picture-styles-gallery.png`): eight
// inline, ⌄ for PowerPoint's 28 under "Styles", named in tooltips. Each tile is the engine's own
// drawing of a sample picture in that style, made once by a deck of its own.
import { Deck, type Op } from '@usual-office/core/slides';

import { Gallery, Tiles } from '../../editor/ribbon/controls.tsx';
import { run } from '../commands.ts';
import { measure } from '../measure.ts';
import { paintSlide } from '../paint.ts';
import type { SlidesBook } from '../slidesBook.ts';

const PICTURE = { width: 100, height: 75 };
const TILE = { width: 150, height: 140 };
const SHOWN = 0.4;

/** PowerPoint's sample: sky, a cloud, green hills and a blue band. */
function sample(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 200;
  c.height = 150;
  const g = c.getContext('2d');
  if (!g) return c;
  const sky = g.createLinearGradient(0, 0, 0, 120);
  sky.addColorStop(0, '#1f63b8');
  sky.addColorStop(1, '#6aa8e8');
  g.fillStyle = sky;
  g.fillRect(0, 0, 200, 150);
  g.fillStyle = '#ffffff';
  for (const [x, y, r] of [
    [40, 70, 24],
    [75, 55, 30],
    [115, 62, 26],
    [150, 70, 22],
  ] as const) {
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  g.fillStyle = '#3a9a4a';
  g.beginPath();
  g.moveTo(0, 105);
  g.quadraticCurveTo(60, 70, 110, 95);
  g.quadraticCurveTo(160, 115, 200, 85);
  g.lineTo(200, 125);
  g.lineTo(0, 125);
  g.fill();
  g.fillStyle = '#ffffff';
  g.fillRect(0, 122, 200, 5);
  g.fillStyle = '#1559b0';
  g.fillRect(0, 127, 200, 23);
  return c;
}

function bytesOf(canvas: HTMLCanvasElement): Uint8Array {
  const text = atob(canvas.toDataURL('image/png').split(',')[1] ?? '');
  return Uint8Array.from(text, (ch) => ch.codePointAt(0) ?? 0);
}

/** Where the scratch deck puts style `i`'s picture. */
const at = (i: number) => ({ x: (i % 8) * 200 + 25, y: Math.floor(i / 8) * 200 + 20 });

// Shared by every editor on the page: the styles' pictures, the same for every one.
let tiles: { name: string; url: string }[] | undefined;

/** The 28 styles, each drawn on the sample. */
function styleTiles(): { name: string; url: string }[] {
  if (tiles) return tiles;
  const made: { name: string; url: string }[] = [];
  const deck = Deck.create();
  try {
    const names = deck.pictureStyles();
    const picture = sample();
    const ops: Op[] = [{ type: 'addAsset', id: 'a', mime: 'image/png', bytes: bytesOf(picture) }];
    names.forEach((_, i) => {
      ops.push(
        {
          type: 'addShape',
          id: `p${i}`,
          on: 's1',
          kind: 'picture',
          asset: 'a',
          ...at(i),
          ...PICTURE,
        },
        { type: 'setPictureStyle', shape: `p${i}`, style: i },
      );
    });
    deck.apply(ops, { author: { id: 'gallery', kind: 'person', name: '' }, at: 0 } as never);
    const list = deck.displayList('s1', measure);
    const dpr = Math.max(2, window.devicePixelRatio || 1);
    names.forEach((name, i) => {
      const c = document.createElement('canvas');
      c.width = TILE.width * SHOWN * dpr;
      c.height = TILE.height * SHOWN * dpr;
      const ctx = c.getContext('2d');
      if (!ctx) return;
      const { x, y } = at(i);
      const scale = SHOWN * dpr;
      paintSlide(
        ctx,
        { ...list, items: list.items.filter((item) => item.id === `p${i}`) },
        {
          scale,
          image: () => picture,
          offset: { x: -(x - 25) * scale, y: -(y - 20) * scale },
        },
      );
      made.push({ name, url: c.toDataURL() });
    });
  } catch {
    // No tiles: the gallery is empty.
  } finally {
    deck.free();
  }
  tiles = made;
  return made;
}

function Tile({ url }: { url: string }) {
  return <img className="sl-picture-style" src={url} alt="" draggable={false} />;
}

/** The ribbon's gallery for the selected picture. */
export function PictureStylesGallery({ book, id }: { book: SlidesBook; id: string }) {
  const all = styleTiles();
  const apply = (i: number) => {
    book.seal();
    run(book, [{ type: 'setPictureStyle', shape: id, style: i }]);
    book.seal();
  };
  return (
    <div className="sl-inline-gallery sl-picture-styles" role="group" aria-label="Picture Styles">
      {all.slice(0, 8).map((t, i) => (
        <button
          key={t.name}
          type="button"
          className="sl-inline-tile"
          aria-label={t.name}
          data-tip={t.name}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => apply(i)}
        >
          <Tile url={t.url} />
        </button>
      ))}
      <Gallery
        label="Picture Styles"
        chevron
        menu={() => [
          { type: 'heading', label: 'Styles' },
          {
            type: 'custom',
            label: 'Styles',
            render: () => (
              <Tiles
                label="Styles"
                items={all.map((t, i) => ({ ...t, i }))}
                columns={8}
                name={(t) => t.name}
                render={(t) => <Tile url={t.url} />}
                onPick={(t) => apply(t.i)}
                className="sl-picture-style-tiles"
              />
            ),
          },
        ]}
      />
    </div>
  );
}
