import { type RefObject, useLayoutEffect, useRef } from 'react';

import { Icon } from '../editor/ribbon/Icon.tsx';
import { Dropdown, MenuEntries, useDropdown } from '../editor/ribbon/menu.tsx';
import { type DocView, useDocState } from './docState.ts';
import { domOf, piecesById } from './dom.ts';
import { pasteEntries } from './menus.tsx';

export function PasteOptions({
  paste,
  content,
  scale,
}: {
  paste: NonNullable<DocView['pasteOptions']>;
  content: RefObject<HTMLDivElement | null>;
  scale: number;
}) {
  const docState = useDocState();
  const menu = useDropdown();
  const button = useRef<HTMLButtonElement>(null);
  const chip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const host = content.current;
    const spot = host && domOf(piecesById(host), paste.at);
    const box = chip.current;
    if (!box) return;
    box.hidden = true;
    if (!host || !spot) return;
    const range = document.createRange();
    range.setStart(spot.node, spot.offset);
    const caret =
      range.getClientRects()[0] ??
      (spot.node instanceof Element ? spot.node : spot.node.parentElement)?.getBoundingClientRect();
    if (!caret) return;
    const frame = host.getBoundingClientRect();
    box.style.left = `${(caret.right - frame.left) / scale + 3}px`;
    box.style.top = `${(caret.bottom - frame.top) / scale + 3}px`;
    box.hidden = false;
  });
  return (
    <div
      className="doc-paste-options"
      ref={chip}
      onKeyDownCapture={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        menu.close();
        docState.set({ pasteOptions: undefined });
      }}
    >
      <button
        ref={button}
        type="button"
        aria-label="Paste Options"
        aria-haspopup="menu"
        aria-expanded={menu.open}
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => button.current && menu.toggle(button.current)}
      >
        <Icon icon="paste" size={16} />
        <Icon icon="chevron-down" size={12} />
      </button>
      <Dropdown state={menu} label="Paste Options">
        {() => (
          <MenuEntries
            entries={pasteEntries(paste.pick, paste.mode, paste.hasText, paste.hasLink)}
          />
        )}
      </Dropdown>
    </div>
  );
}
