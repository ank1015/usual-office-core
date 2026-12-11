// Following links (CANVAS-EDIT-006): Cmd+click on a link sends `uo:follow`; a `#anchor` scrolls
// the frame. Links never navigate the frame while the editor drives it.

import { apply, connected, emit, getter, isTrusted, prevent, readTarget, stop } from './channel.ts';

const readMeta = getter(MouseEvent.prototype, 'metaKey');
const readCtrl = getter(MouseEvent.prototype, 'ctrlKey');
const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);

/** Scrolls smoothly to the element a `#anchor` names, or the top for `#` and `#top`. */
export function scrollToAnchor(anchor: string): void {
  let id = anchor.replace(/^#/, '');
  try {
    id = decodeURIComponent(id);
  } catch {
    // Kept as written.
  }
  const target = id
    ? (document.getElementById(id) ?? document.getElementsByName(id)[0])
    : undefined;
  if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  else if (!id || id === 'top') window.scrollTo({ top: 0, behavior: 'smooth' });
}

function onClick(event: MouseEvent): void {
  if (!connected() || !isTrusted(event)) return;
  const target = apply(readTarget, event, []) as EventTarget | null;
  const link = target instanceof Element ? target.closest('a[href]') : null;
  if (!link) return;
  prevent(event);
  const mod = Boolean(apply(IS_MAC ? readMeta : readCtrl, event, []));
  if (!mod) return;
  stop(event);
  const href = link.getAttribute('href') ?? '';
  if (href.startsWith('#')) scrollToAnchor(href);
  else emit({ type: 'uo:follow', href });
}

export function installLinks(): void {
  window.addEventListener('click', onClick, true);
}
