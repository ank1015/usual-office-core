import type { TabStop } from '@usual-office/core/docs';
import { pixels } from './pages.ts';

// Measure the following tab field in its actual fonts, across run boundaries.
// The tab remains one text character for selection, editing and the clipboard.
function fieldWidth(tab: HTMLElement, decimal: boolean) {
  const range = new Range();
  let width = 0;
  for (let el = tab.nextElementSibling; el; el = el.nextElementSibling) {
    if (el.hasAttribute('data-tab') || !el.hasAttribute('data-at')) break;
    const node = el.firstChild;
    if (!node) continue;
    const text = el.textContent ?? '';
    const end = text.search(decimal ? /[.\n]/ : /\n/);
    range.selectNodeContents(el);
    if (end !== -1 && node.nodeType === Node.TEXT_NODE) range.setEnd(node, end);
    for (const r of range.getClientRects()) width += r.width;
    if (end !== -1) break;
  }
  return width;
}
export function layoutTabs(p: HTMLElement, stops: TabStop[] | undefined, interval: number) {
  const tabs = p.querySelectorAll<HTMLElement>('[data-tab]');
  if (!tabs.length) return;
  const box = p.getBoundingClientRect();
  if (!p.offsetWidth || !box.width) return;
  const scale = p.currentCSSZoom || 1;
  // Header and Footer inherit center and right stops within the section's text width.
  const widthPt = (box.width / scale) * 0.75;
  const effective =
    stops ??
    (p.closest('.doc-margin')
      ? [
          {
            position: Math.min(234, widthPt / 2),
            alignment: 'center' as const,
            leader: 'none' as const,
          },
          {
            position: Math.min(468, widthPt),
            alignment: 'right' as const,
            leader: 'none' as const,
          },
        ]
      : []);
  const rtl = p.dir === 'rtl';
  for (const tab of tabs) {
    tab.style.width = '0px';
    const rect = tab.getBoundingClientRect();
    const x = (rtl ? box.right - rect.right : rect.left - box.left) / scale;
    const stop = effective.find((s) => s.alignment !== 'bar' && pixels(s.position) > x + 0.5);
    const grid = pixels(interval),
      target = stop ? pixels(stop.position) : (Math.floor((x + 0.5) / grid) + 1) * grid;
    const align = stop?.alignment;
    const field =
      align === 'right' || align === 'center' || align === 'decimal'
        ? fieldWidth(tab, align === 'decimal') / scale
        : 0;
    tab.style.width =
      Math.max(0, target - x - (align === 'center' ? field / 2 : field) - 1 / 32) + 'px';
    tab.dataset['leader'] = stop?.leader ?? 'none';
  }
}
