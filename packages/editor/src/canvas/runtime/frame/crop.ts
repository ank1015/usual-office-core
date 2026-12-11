// Cropping (CANVAS-EDIT-034): the original is hidden while the editor shows the crop, and the
// result is stored as `object-*` or `background-*` styles.

import {
  backgroundPicture,
  cropStyles,
  imgPicture,
  parseInset,
  parsePosition,
} from '../cropMath.ts';
import type { Crop, CropStart, Rect, Reply, Size } from '../protocol.ts';
import { byId } from './dom.ts';
import { designRect, renderScale } from './geometry.ts';
import { imageFill } from './images.ts';
import { begin, editable, end, patch } from './styles.ts';

const HIDDEN = 'data-uo-rt-crop-hidden';
const BG_HIDDEN = 'data-uo-rt-crop-bg-hidden';
/** Crops are their own gesture: one at a time. */
const CROP_GESTURE = -34;

function num(value: string): number {
  return Number.parseFloat(value) || 0;
}

/** The box a picture fills: an `img`'s content box, a background's padding box. */
function boxOf(element: Element, kind: 'img' | 'background'): { box: Rect; layout: Size } {
  const cs = getComputedStyle(element);
  const rect = designRect(element);
  const scale = renderScale(element, rect);
  const html = element as HTMLElement;
  const borderX = num(cs.borderLeftWidth) + num(cs.borderRightWidth);
  const borderY = num(cs.borderTopWidth) + num(cs.borderBottomWidth);
  const padX = kind === 'img' ? num(cs.paddingLeft) + num(cs.paddingRight) : 0;
  const padY = kind === 'img' ? num(cs.paddingTop) + num(cs.paddingBottom) : 0;
  const left = num(cs.borderLeftWidth) + (kind === 'img' ? num(cs.paddingLeft) : 0);
  const top = num(cs.borderTopWidth) + (kind === 'img' ? num(cs.paddingTop) : 0);
  const layout = {
    width: Math.max(0, html.offsetWidth - borderX - padX),
    height: Math.max(0, html.offsetHeight - borderY - padY),
  };
  return {
    box: {
      x: rect.x + left * scale.x,
      y: rect.y + top * scale.y,
      width: layout.width * scale.x,
      height: layout.height * scale.y,
    },
    layout,
  };
}

function naturalOf(src: string): Promise<Size | null> {
  const image = new Image();
  image.src = src;
  const read = () =>
    image.naturalWidth > 0 ? { width: image.naturalWidth, height: image.naturalHeight } : null;
  if (image.complete) return Promise.resolve(read());
  return new Promise((resolve) => {
    image.addEventListener('load', () => resolve(read()), { once: true });
    image.addEventListener('error', () => resolve(null), { once: true });
  });
}

async function start(element: Element): Promise<CropStart | null> {
  const fill = imageFill(element);
  if (!fill) return null;
  const natural =
    element instanceof HTMLImageElement && element.naturalWidth > 0
      ? { width: element.naturalWidth, height: element.naturalHeight }
      : await naturalOf(fill.src);
  if (!natural) return null;
  const { box, layout } = boxOf(element, fill.kind);
  if (!(layout.width > 0) || !(layout.height > 0)) return null;
  const picture =
    fill.kind === 'img'
      ? imgPicture(
          layout,
          natural,
          fill.fit,
          parsePosition(fill.position),
          parseInset(fill.viewBox),
        )
      : backgroundPicture(layout, natural, fill.size, parsePosition(fill.position));
  element.setAttribute(fill.kind === 'img' ? HIDDEN : BG_HIDDEN, '');
  return { kind: fill.kind, box, layout, picture, natural, src: fill.src };
}

function unhide(element: Element): void {
  element.removeAttribute(HIDDEN);
  element.removeAttribute(BG_HIDDEN);
}

/** `uo:crop`: begin hides the original and says where the picture is; commit stores the crop. */
export async function crop(m: {
  element: string;
  phase: 'begin' | 'commit' | 'cancel';
  crop?: Crop;
}): Promise<Reply<'uo:crop'>> {
  const element = byId(m.element);
  if (!editable(element)) return {};
  if (m.phase === 'begin') {
    const at = await start(element);
    return at ? { start: at } : {};
  }
  unhide(element);
  if (m.phase === 'cancel' || !m.crop) return {};
  const fill = imageFill(element);
  if (!fill) return {};
  const natural =
    element instanceof HTMLImageElement && element.naturalWidth > 0
      ? { width: element.naturalWidth, height: element.naturalHeight }
      : await naturalOf(fill.src);
  if (!natural) return {};
  const { layout } = boxOf(element, fill.kind);
  begin(CROP_GESTURE);
  patch(element, cropStyles(fill.kind, layout, natural, m.crop.picture));
  const ops = end(false);
  return ops.length > 0 ? { ops } : {};
}
