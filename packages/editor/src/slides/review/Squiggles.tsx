// Spelling marks on the slide (SLIDES-TEXT-002): a red wavy line under each word the speller
// marks, as PowerPoint draws them, unless Hide Proofing Errors is on.
import type { DisplayList, Item } from '@usual-office/core/slides';
import { useDeferredValue, useEffect, useMemo } from 'react';

import { cssFont } from '../measure.ts';
import type { SlidesBook } from '../slidesBook.ts';
import { loadDictionary, marks, useProofing } from './proofing.ts';

type Text = Extract<Item, { type: 'text' }>;

function texts(items: Item[], out: Text[] = []): Text[] {
  for (const item of items) {
    if (item.type === 'text' && !item.prompt) out.push(item);
    else if (item.type === 'group') texts(item.items, out);
  }
  return out;
}

// Shared by every editor on the page: a canvas to measure text with.
let measurer: CanvasRenderingContext2D | null | undefined;
function width(text: string, font: Parameters<typeof cssFont>[0] & { spacing: number }): number {
  measurer ??= document.createElement('canvas').getContext('2d');
  if (!measurer || !text) return 0;
  measurer.font = cssFont(font);
  return measurer.measureText(text).width + font.spacing * text.length;
}

function wave(x0: number, x1: number, y: number): string {
  let d = `M${x0} ${y}`;
  for (let x = x0, up = true; x < x1; x += 1.5, up = !up)
    d += ` L${Math.min(x + 1.5, x1)} ${up ? y - 1 : y}`;
  return d;
}

/** Each marked word's wavy line in its text item's own px. */
function lines(book: SlidesBook, item: Text): string[] {
  let body = '';
  try {
    body = book.deck.plainText(item.id);
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const { at, word } of marks(body, item.id)) {
    const end = at + word.length;
    try {
      if (book.deck.textFormat(item.id, at, end).run.noProof) continue;
    } catch {
      // Checked.
    }
    for (const line of item.lines) {
      if (end <= line.from || at >= line.to) continue;
      let x0: number | undefined;
      let x1: number | undefined;
      for (const run of line.runs) {
        if (run.to <= run.from) continue;
        if (x0 === undefined && at >= run.from && at < run.to)
          x0 = run.x + width(run.text.slice(0, at - run.from), run.font);
        if (end > run.from && end <= run.to)
          x1 = run.x + width(run.text.slice(0, end - run.from), run.font);
      }
      if (x0 !== undefined && x1 !== undefined && x1 > x0)
        out.push(wave(x0, x1, line.baseline + 2.5));
    }
  }
  return out;
}

export function Squiggles({
  book,
  list: shown,
  z,
}: {
  book: SlidesBook;
  list: DisplayList;
  z: number;
}) {
  const { hidden, dictionary, version } = useProofing();
  // The marks follow the slide after it is painted, not in its frame (SLIDES-RENDER-005).
  const list = useDeferredValue(shown);
  useEffect(() => loadDictionary(), []);
  const drawn = useMemo(
    () =>
      hidden || !dictionary
        ? []
        : texts(list.items).map((item) => ({ item, paths: lines(book, item) })),
    // `version` counts changes of the settings and the words ignored.
    // oxlint-disable-next-line react-hooks/exhaustive-deps, react/memo-dependencies
    [book, list, hidden, dictionary, version],
  );
  if (!drawn.some((d) => d.paths.length)) return null;
  return (
    <svg className="sl-spelling" width={list.width * z} height={list.height * z} aria-hidden="true">
      <g transform={`scale(${z})`}>
        {drawn.map(({ item, paths }) =>
          paths.length ? (
            <g key={item.id} transform={`matrix(${item.transform.join(' ')})`}>
              {paths.map((d, i) => (
                <path key={i} d={d} />
              ))}
            </g>
          ) : null,
        )}
      </g>
    </svg>
  );
}
