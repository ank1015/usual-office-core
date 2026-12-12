// A slide, layout or master drawn by the painter at a width, for the views' pictures (Slide
// Sorter, Slide Master's pane, Reading view, Notes Page): drawn again when it, a face or a
// picture changes. Inside scrollable lists (Slide Sorter, Master View), painting is deferred via
// `thumbDraw` (`IntersectionObserver`) so 100+ slides never block the main thread on open.
import type { DisplayList } from '@usual-office/core/slides';
import { type CSSProperties, memo, useLayoutEffect, useRef } from 'react';

import { imageOf } from '../images.ts';
import { measure } from '../measure.ts';
import { paintSlide } from '../paint.ts';
import type { SlidesBook } from '../slidesBook.ts';
import { drawThumb, watchThumb } from '../thumbDraw.ts';

const DEFER_CONTAINERS = '.sl-sorter, .sl-master-list, .sl-thumb-list';

export const SlideCanvas = memo(function SlideCanvas({
  book,
  slide,
  width,
  height,
  version,
  repaint,
  prompts = false,
  defer,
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
  /** Override auto-detection of scrollable thumbnail containers (e.g. `false` for Slide Show). */
  defer?: boolean | undefined;
  className?: string | undefined;
  style?: CSSProperties | undefined;
  label?: string | undefined;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useLayoutEffect(() => {
    if (defer === false) return undefined;
    const el = canvas.current;
    const container = el?.closest(DEFER_CONTAINERS) ?? null;
    return el && container ? watchThumb(el, container) : undefined;
  }, [defer]);

  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el || width <= 0 || height <= 0) return;
    const draw = () => {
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
    };
    const container = defer === false ? null : (el.closest(DEFER_CONTAINERS) ?? null);
    if (container) return drawThumb(el, container, draw);
    draw();
    return undefined;
  }, [book, slide, width, height, version, repaint, prompts, defer]);

  return (
    <canvas
      ref={canvas}
      className={className}
      style={{ width, height, ...style }}
      role={label ? 'img' : undefined}
      aria-label={label}
    />
  );
});
