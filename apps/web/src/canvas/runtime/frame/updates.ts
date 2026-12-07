// `uo:frame-updated` (CANVAS-EDIT-003): a font, image or stylesheet loaded, or the document
// scrolled or resized, so what the editor measured is stale.

import { emit } from './channel.ts';

function updated(): void {
  emit({ type: 'uo:frame-updated' });
}

let queued = false;

/** One update per animation frame, however many scrolls and resizes came in it. */
function soon(): void {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    updated();
  });
}

export function installFrameUpdates(): void {
  // Any scroller's scroll (captured: scroll does not bubble), and the viewport or root resized.
  document.addEventListener('scroll', soon, { capture: true, passive: true });
  addEventListener('resize', soon);
  new ResizeObserver(soon).observe(document.documentElement);
  document.fonts.addEventListener('loadingdone', updated);
  document.addEventListener(
    'load',
    (event) => {
      const target = event.target;
      if (
        target instanceof HTMLImageElement ||
        (target instanceof HTMLLinkElement && target.relList.contains('stylesheet'))
      )
        updated();
    },
    true,
  );
}
