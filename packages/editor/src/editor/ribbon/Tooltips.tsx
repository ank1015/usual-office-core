// Excel's tooltips: after half a second over a control with `data-tip`, its name (and, from
// `data-tip-key`, its shortcut) fades in under it. One for each editor, for its controls. They are for the
// eye only: the control's accessible name says the same.

import { memo, useEffect, useRef, useState } from 'react';

import { currentEditor, useEditorInstance } from '../../host.tsx';
import { useRibbonEnv } from './env.ts';
import { eventElement, listenInShadow } from '../../shadow.ts';

const DELAY = 500;

type Shown = { text: string; key: string | undefined; x: number; y: number; above: boolean };

export const Tooltips = memo(function Tooltips() {
  const { shortcutForLabel, displayChord } = useRibbonEnv();
  const editor = useEditorInstance();
  const [shown, setShown] = useState<Shown>();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let over: HTMLElement | undefined;
    const hide = () => {
      clearTimeout(timer);
      over = undefined;
      setShown(undefined);
    };
    // A control of this editor's, or one outside every editor (a menu drawn on the page's body)
    // while this is the one the person works in: another editor shows its own tips.
    const mine = (el: HTMLElement) => {
      const root = editor.root.current;
      if (!root || root.contains(el)) return true;
      return !el.closest('.uo-editor') && currentEditor().instances === editor.instances;
    };
    const onOver = (e: PointerEvent) => {
      const el = eventElement(e)?.closest<HTMLElement>('[data-tip]');
      if (el === over) return;
      hide();
      if (el == null || e.pointerType === 'touch' || !mine(el)) return;
      over = el;
      timer = setTimeout(() => {
        if (!el.isConnected) return;
        const box = el.getBoundingClientRect();
        const above = box.bottom + 40 > innerHeight;
        const shortcut = shortcutForLabel?.(
          el.dataset['shortcutLabel'] ?? el.getAttribute('aria-label') ?? el.dataset['tip'] ?? '',
        );
        setShown({
          text: el.dataset['tip'] ?? '',
          key: shortcut && displayChord ? displayChord(shortcut) : el.dataset['tipKey'],
          x: box.left + box.width / 2,
          y: above ? box.top - 6 : box.bottom + 6,
          above,
        });
      }, DELAY);
    };
    window.addEventListener('pointerover', onOver);
    // In a shadow root, a move from one of its elements to another is not the page's.
    const unover = listenInShadow(editor.root.current, 'pointerover', onOver);
    window.addEventListener('pointerdown', hide, true);
    window.addEventListener('keydown', hide, true);
    window.addEventListener('scroll', hide, true);
    const unlisten = listenInShadow(editor.root.current, 'scroll', hide, true);
    return () => {
      hide();
      unover();
      unlisten();
      window.removeEventListener('pointerover', onOver);
      window.removeEventListener('pointerdown', hide, true);
      window.removeEventListener('keydown', hide, true);
      window.removeEventListener('scroll', hide, true);
    };
  }, [shortcutForLabel, displayChord, editor]);

  useEffect(() => {
    const el = ref.current;
    if (el === null || shown === undefined) return;
    // In the top layer, over an open menu.
    el.showPopover();
    const { width, height } = el.getBoundingClientRect();
    el.style.left = `${Math.max(4, Math.min(shown.x - width / 2, innerWidth - width - 4))}px`;
    el.style.top = `${shown.above ? shown.y - height : shown.y}px`;
  }, [shown]);

  if (shown === undefined) return null;
  return (
    <div ref={ref} className="x-tooltip" popover="manual" aria-hidden="true">
      {shown.text}
      {shown.key === undefined ? null : ` (${shown.key})`}
    </div>
  );
});
