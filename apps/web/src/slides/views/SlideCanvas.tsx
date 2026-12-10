// A slide, layout or master drawn by the painter at a width, for the views' pictures (Slide
// Sorter, Slide Master's pane, Reading view, Notes Page): drawn again when it, a face or a
// picture changes.
import type { DisplayList } from '@usual-office/core/slides';
import { type CSSProperties, useLayoutEffect, useRef } from 'react';

import { imageOf } from '../images.ts';
import { measure } from '../measure.ts';
import { paintSlide } from '../paint.ts';
import type { SlidesBook } from '../slidesBook.ts';

export function SlideCanvas({
  book,
  slide,
  width,
  height,
  version,
  repaint,
  prompts = false,
  className,
  style,
  label,
}: {
  /** What has the deck: a tab's book, or an earlier version's deck (SLIDES-TAB-002). */
  book: Pick<SlidesBook, 'deck'>;
  /** A slide's, layout's or master's id. */
  slide: string;
  width: number;
  height: number;
  /** What it shows changed: the deck's version or the slide's revision. */
  version: string | number;
  repaint: number;
  prompts?: boolean | undefined;
  className?: string | undefined;
  style?: CSSProperties | undefined;
  label?: string | undefined;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el || width <= 0 || height <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    el.width = Math.round(width * dpr);
    el.height = Math.round(height * dpr);
    const ctx = el.getContext('2d');
    if (!ctx) return;
    let list: DisplayList;
    try {
      list = book.deck.displayList(slide, measure, { prompts, now: Date.now() });
    } catch {
      return;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, el.width, el.height);
    paintSlide(ctx, list, {
      scale: (width * dpr) / book.deck.summary().width,
      image: (asset) => imageOf(book.deck, asset),
    });
    el.dataset['drawn'] = `${version}:${repaint}`;
  }, [book, slide, width, height, version, repaint, prompts]);
  return (
    <canvas
      ref={canvas}
      className={className}
      style={{ width, height, ...style }}
      role={label ? 'img' : undefined}
      aria-label={label}
    />
  );
}
