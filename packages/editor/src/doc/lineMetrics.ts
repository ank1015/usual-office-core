import { fontStack } from '../editor/fonts.ts';

// Shared by every editor on the page: line heights by font, the same in all of them.
let revision = 0;
export const fontMetricsRevision = () => revision;

const heights = new Map<string, number>();
export function clearFontMetrics() {
  revision++;
  heights.clear();
}

function facesReady(font: string) {
  try {
    return document.fonts?.check(font) ?? true;
  } catch {
    // A family name the font parser refuses: measure it again next time rather than fail.
    return false;
  }
}

/** Include the chosen face's ascent, descent and line gap. A large em avoids CSS pixel rounding. */
export function singleLineRatio(family: string) {
  const known = heights.get(family);
  if (known) return known;
  if (typeof document === 'undefined') return 1.22;
  const sample = document.createElement('span');
  Object.assign(sample.style, {
    position: 'absolute',
    visibility: 'hidden',
    pointerEvents: 'none',
    whiteSpace: 'nowrap',
    font: '1000px ' + fontStack(family),
    lineHeight: 'normal',
    fontVariantLigatures: 'none',
  });
  sample.textContent = 'Mg';
  document.body.append(sample);
  const height = sample.offsetHeight / 1000 || 1.22;
  sample.remove();
  // A face still loading measures as its fallback: keep that height only for now, since a face
  // loaded later does not always clear these (the controller skips faces no layout asked for).
  if (facesReady('1000px ' + fontStack(family))) heights.set(family, height);
  return height;
}
