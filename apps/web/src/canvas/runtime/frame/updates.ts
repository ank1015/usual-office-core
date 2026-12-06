// `uo:frame-updated` (CANVAS-EDIT-003): a font, image or stylesheet loaded, so what the editor
// measured is stale.

import { emit } from './channel.ts';

function updated(): void {
  emit({ type: 'uo:frame-updated' });
}

export function installFrameUpdates(): void {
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
