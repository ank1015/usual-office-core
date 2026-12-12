// When a thumbnail is drawn (SLIDES-RENDER-005): only while it is in the thumbnails pane's view
// or near it, and, once drawn, drawn again after the frame that shows the edit rather than in it.

// By element: each editor's lists and canvases are its own.
/** Each list's watcher of what is in view: its thumbnails' canvases, and a screen's height more. */
const watchers = new WeakMap<Element, IntersectionObserver>();
const inView = new WeakMap<Element, boolean>();
/** The drawing a canvas waits for: done when it comes into view. */
const waiting = new WeakMap<Element, () => void>();

function watcher(list: Element): IntersectionObserver {
  let watch = watchers.get(list);
  if (!watch) {
    watch = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          inView.set(entry.target, entry.isIntersecting);
          const draw = entry.isIntersecting ? waiting.get(entry.target) : undefined;
          if (draw) {
            waiting.delete(entry.target);
            draw();
          }
        }
      },
      { root: list, rootMargin: '100% 0px' },
    );
    watchers.set(list, watch);
  }
  return watch;
}

/** Whether a canvas not yet reported on is in its list's view or near it: as the watcher's
 * margin, a list's height above and below. */
function near(canvas: Element, list: Element): boolean {
  if (!canvas.getClientRects().length) return false;
  const at = canvas.getBoundingClientRect();
  const view = list.getBoundingClientRect();
  return at.bottom >= view.top - view.height && at.top <= view.bottom + view.height;
}

/** Watches a thumbnail's canvas in its list; answers the stop. */
export function watchThumb(canvas: Element, list: Element | null): () => void {
  if (!list) return () => {};
  const watch = watcher(list);
  watch.observe(canvas);
  return () => {
    watch.unobserve(canvas);
    waiting.delete(canvas);
  };
}

/**
 * Draws a thumbnail: at once when it was never drawn and is in view, after the frame when it is
 * drawn again, and when it comes into view when it is out of it. Answers the cancel.
 */
export function drawThumb(canvas: HTMLCanvasElement, list: Element | null, draw: () => void) {
  const shown = inView.get(canvas);
  if (shown === undefined && list) {
    // A thumbnail just made: drawn in this frame if in view once the pane has scrolled to the
    // shown slide, else when the watcher sees it come into view.
    waiting.set(canvas, draw);
    queueMicrotask(() => {
      if (waiting.get(canvas) !== draw || inView.has(canvas) || !near(canvas, list)) return;
      waiting.delete(canvas);
      draw();
    });
    return () => waiting.delete(canvas);
  }
  if (shown === false) {
    waiting.set(canvas, draw);
    return () => waiting.delete(canvas);
  }
  if (!canvas.dataset['drawn']) {
    draw();
    return () => {};
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const frame = requestAnimationFrame(() => {
    timer = setTimeout(draw);
  });
  return () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  };
}
