// The frame's own fill (CANVAS-EDIT-017, "Frame fill"): which root paints the frame, and the
// styles a fill writes there.
import { parseColor } from '../design/cssValues.ts';
import type { Rect } from '../runtime/protocol.ts';

/** A root's computed paint. */
export type RootPaint = { backgroundColor: string; backgroundImage: string };

function painted(root: RootPaint): boolean {
  return (
    (parseColor(root.backgroundColor)?.a ?? 0) > 0 ||
    (root.backgroundImage !== '' && root.backgroundImage !== 'none')
  );
}

/**
 * The root that paints the frame: `body`, unless `html` is painted and `body` is not, or `body`
 * covers less than half the viewport.
 * spec: "less than half" counts only while `html` is painted: with `html` unpainted, CSS gives
 * `body`'s background to the whole viewport (an empty body is 0 px tall and still paints it).
 */
export function paintRoot(
  html: RootPaint,
  body: RootPaint & { rect: Rect | null },
  viewport: { width: number; height: number },
): 'html' | 'body' {
  if (!painted(html)) return 'body';
  if (!painted(body)) return 'html';
  const area = body.rect ? Math.max(0, body.rect.width) * Math.max(0, body.rect.height) : 0;
  return area < (viewport.width * viewport.height) / 2 ? 'html' : 'body';
}

/** Whether a start tag's `style` attribute sets `background` (the shorthand) with a token. */
export function tokenedShorthand(startTag: string): boolean {
  const style = /\sstyle\s*=\s*("([^"]*)"|'([^']*)')/i.exec(startTag);
  const text = (style?.[2] ?? style?.[3] ?? '').replaceAll('&quot;', '"');
  return text.split(';').some((d) => /^\s*background\s*:/i.test(d) && d.includes('var('));
}

/**
 * The styles a fill writes on the root: the colour, or none (`null`). A `background` shorthand
 * holding a token goes first; a gradient over the colour is taken away.
 */
export function fillStyles(
  color: string | null,
  root: RootPaint & { tokened: boolean },
): Record<string, string | null> {
  const styles: Record<string, string | null> = {};
  if (root.tokened) styles['background'] = null;
  if (color === null) {
    styles['background-color'] = 'transparent';
    styles['background-image'] = 'none';
    return styles;
  }
  styles['background-color'] = color;
  if (root.backgroundImage.includes('gradient(')) styles['background-image'] = 'none';
  return styles;
}
