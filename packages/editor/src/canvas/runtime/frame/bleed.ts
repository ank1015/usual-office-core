// A standalone shape frame (CANVAS-MODEL-007) is the whole document, and an iframe paints nothing
// past its edge, so a wide stroke would be cut. The editor enlarges the iframe on every side by
// the bleed the runtime asks for (`uo:bleed`) and tells it (`uo:view`); `body` is pinned inset by
// it, and every coordinate the runtime gives or takes has the bleed removed (CANVAS-EDIT-001).

import { emit } from './channel.ts';
import { sheet } from './sheets.ts';
import { standalone } from './state.ts';
import { nextFrame } from './timers.ts';

export let bleed = 0;
const own = sheet('');

const STEP = 16;
const MAX = 1024;

export function frameWidth(): number {
  return document.documentElement.clientWidth - 2 * bleed;
}

export function frameHeight(): number {
  return document.documentElement.clientHeight - 2 * bleed;
}

export function setBleed(value: number): void {
  bleed = Number.isFinite(value) && value > 0 ? Math.min(MAX, value) : 0;
  if (!own) return;
  own.replaceSync(
    bleed
      ? `html:root{overflow:hidden!important}html:root>body{position:fixed!important;inset:${bleed}px!important;` +
          'width:auto!important;height:auto!important;margin:0!important}'
      : '',
  );
  const rest = document.adoptedStyleSheets.filter((s) => s !== own);
  document.adoptedStyleSheets = bleed ? [...rest, own] : rest;
}

const SHAPES = 'path,rect,circle,ellipse,line,polyline,polygon';
const NOT_DRAWN = 'defs,clipPath,mask,symbol,pattern,marker,[data-uo-defs]';

/**
 * Half the largest stroke width, times the miter limit for miter joins (√2 for square caps),
 * mapped through the element's transform, past the frame's box, rounded up to 16 px, at most
 * 1,024 px.
 */
export function neededBleed(): number {
  const body = document.body;
  if (!standalone || !body) return 0;
  const width = frameWidth();
  const height = frameHeight();
  let need = 0;
  for (const shape of body.querySelectorAll<SVGGraphicsElement>(SHAPES)) {
    if (shape.closest(NOT_DRAWN)) continue;
    const cs = getComputedStyle(shape);
    if (cs.stroke === 'none' || cs.display === 'none') continue;
    const join = /miter|arcs/.test(cs.strokeLinejoin)
      ? Math.max(1, Number.parseFloat(cs.strokeMiterlimit) || 4)
      : 1;
    const cap = cs.strokeLinecap === 'square' ? Math.SQRT2 : 1;
    const half = ((Number.parseFloat(cs.strokeWidth) || 0) / 2) * Math.max(join, cap);
    if (!half) continue;
    const m = shape.getScreenCTM();
    const hx = half * (m ? Math.hypot(m.a, m.c) : 1);
    const hy = half * (m ? Math.hypot(m.b, m.d) : 1);
    const r = shape.getBoundingClientRect();
    const x = r.left - bleed;
    const y = r.top - bleed;
    need = Math.max(need, hx - x, hy - y, x + r.width + hx - width, y + r.height + hy - height);
  }
  return Math.min(MAX, Math.ceil(Math.max(0, need) / STEP) * STEP);
}

let wanted = 0;
let pending = false;

/** Recomputes the bleed once per animation frame. */
export function checkBleed(): void {
  if (pending || !standalone) return;
  pending = true;
  nextFrame(() => {
    pending = false;
    const want = neededBleed();
    if (want === wanted) return;
    wanted = want;
    emit({ type: 'uo:bleed', px: want });
  }, 100);
}

let observer: MutationObserver | null = null;

/** Attaches the bleed observer only on standalone shape frames, avoiding subtree MO overhead elsewhere. */
export function syncBleedWatcher(enabled: boolean): void {
  if (enabled && !observer) {
    observer = new MutationObserver(checkBleed);
    observer.observe(document.documentElement, {
      attributes: true,
      childList: true,
      subtree: true,
    });
    window.addEventListener('resize', checkBleed);
  } else if (!enabled && observer) {
    observer.disconnect();
    observer = null;
    window.removeEventListener('resize', checkBleed);
  }
}

export function installBleed(): void {
  syncBleedWatcher(standalone);
}
