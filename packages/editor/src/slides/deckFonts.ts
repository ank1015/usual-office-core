// A deck's embedded fonts (SLIDES-MODEL-016, SLIDES-RENDER-004): each face is added to the page's
// fonts once, from its bytes, before the slides are laid out; when it has loaded, what was
// measured before is forgotten and the slides are laid out again with it.
import type { Deck } from '@usual-office/core/slides';

import { forgetMeasures } from './measure.ts';

// Shared by every editor on the page: the faces added to the page's `document.fonts`.
const added = new Set<string>();

/** Adds the deck's embedded font faces the page has not added yet. */
export function loadDeckFonts(deck: Deck): void {
  if (typeof FontFace === 'undefined' || typeof document === 'undefined' || !document.fonts) return;
  for (const face of deck.fontFaces()) {
    const key = `${face.family}\u0000${face.weight}\u0000${face.style}\u0000${face.asset}`;
    if (added.has(key)) continue;
    const data = deck.fontData(face.asset);
    if (!data) continue;
    added.add(key);
    const font = new FontFace(face.family, data.slice(), {
      weight: face.weight,
      style: face.style,
    });
    document.fonts.add(font);
    void font.load().then(forgetMeasures, () => undefined);
  }
}
