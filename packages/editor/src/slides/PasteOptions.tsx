// Paste Options (`162-paste-options.png`): after a paste from another app, "(Ctrl) ⌄" under what
// was pasted, its menu Keep Source Formatting, Merge Formatting and Paste Text Only. Ctrl on its
// own opens it; a click elsewhere, another key or another change takes it away.
import { useEffect, useRef } from 'react';

import { Icon } from '../editor/ribbon/Icon.tsx';
import { Dropdown, MenuEntries, useDropdown } from '../editor/ribbon/menu.tsx';
import { pastedReference } from './links/linkFields.ts';
import { type Pasted, type PasteMode, repaste } from './paste.ts';
import type { SlidesBook } from './slidesBook.ts';
import { type SlidesView, useView } from './view.ts';
import { isEventFor } from '../host.tsx';
import { isEventIn } from '../shadow.ts';

const MODES: [PasteMode, string, string][] = [
  ['keep', 'Keep Source Formatting', 'paste'],
  ['merge', 'Merge Formatting', 'paste'],
  ['text', 'Paste Text Only', 'paste'],
];

/** Cells of this workbook's sheets pasted into text can also be a link to them (LINK-UI-002). */
function modes(book: SlidesBook, pasted: Pasted): [PasteMode, string, string][] {
  return pasted.where === 'text' && pastedReference(book, pasted.html)
    ? [...MODES, ['link', 'Link', 'paste-link']]
    : MODES;
}

export function PasteOptions({
  book,
  view,
  at,
}: {
  book: SlidesBook;
  view: SlidesView;
  /** Under what was pasted, in the overlay's px. */
  at: { x: number; y: number };
}) {
  const pasted = useView(view, (s) => s.pasted);
  const menu = useDropdown();
  const menuRef = useRef(menu);
  useEffect(() => {
    menuRef.current = menu;
  });
  const button = useRef<HTMLButtonElement>(null);
  // Set and cleared around a paste again in another mode, which changes the deck at once.
  const repasting = useRef(false);
  useEffect(() => {
    if (!pasted) return;
    const abort = new AbortController();
    const options = { signal: abort.signal, capture: true };
    const version = book.version;
    const hide = () => {
      if (!repasting.current) view.set({ pasted: undefined });
    };
    const changed = () => {
      if (book.version !== version) hide();
    };
    const mine = (e: Event) =>
      isEventIn(button.current?.parentElement, e) || isEventIn(menuRef.current.ref.current, e);
    let alone = false;
    document.addEventListener('pointerdown', (e) => mine(e) || hide(), options);
    document.addEventListener(
      'keydown',
      (e) => {
        // Control alone in this editor opens the menu; in another, it is that one's.
        alone = e.key === 'Control' && isEventFor(view.editor, e);
        if (!alone && !mine(e)) hide();
      },
      options,
    );
    document.addEventListener(
      'keyup',
      (e) => {
        if (e.key === 'Control' && alone && button.current) menuRef.current.toggle(button.current);
      },
      options,
    );
    const unsubscribe = book.subscribe(changed);
    abort.signal.addEventListener('abort', unsubscribe);
    return () => abort.abort();
  }, [book, view, pasted]);
  if (!pasted) return null;
  return (
    <div
      className="sl-paste-options"
      style={{ left: at.x, top: at.y }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <button
        ref={button}
        type="button"
        aria-label="Paste Options"
        aria-haspopup="menu"
        aria-expanded={menu.open}
        onPointerDown={(e) => e.preventDefault()}
        onClick={(e) => menu.toggle(e.currentTarget)}
      >
        <Icon icon="paste" size={16} />
        <span>(Ctrl)</span>
        <Icon icon="chevron-down" size={10} />
      </button>
      <Dropdown state={menu} label="Paste Options">
        {() => (
          <MenuEntries
            entries={modes(book, pasted).map(([mode, label, icon]) => ({
              label,
              icon,
              checked: pasted.mode === mode,
              run: () => {
                repasting.current = true;
                try {
                  repaste(book, view, mode);
                } finally {
                  repasting.current = false;
                }
              },
            }))}
          />
        )}
      </Dropdown>
    </div>
  );
}
