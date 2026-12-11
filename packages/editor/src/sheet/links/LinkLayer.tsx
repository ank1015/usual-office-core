// Links in the grid: the chip a selected link shows (as Sheets' link
// preview: the link, Copy, Edit and Remove), and Ctrl/⌘+click opening a link.

import { fromA1 } from '@usual-office/core/sheets';
import { useEffect, useSyncExternalStore } from 'react';

import { cellKey, useEditor, useEditorSelector, useEditorStore } from '../editor.tsx';
import { LinkIcon } from './icons.tsx';
import { hrefOf, linkLabel } from './linkUrl.ts';
import { openInsertLink } from '../ribbon/insert/InsertLink.tsx';
import { followLink, isOneCell, linksOf, useLinks } from './links.ts';
import { useCellAnchor } from './useCellAnchor.ts';
import './links.css';
import { inEditor } from '../scope.ts';
import { BuiltIn } from '../../extensions/BuiltIn.tsx';
import { eventElement } from '../../shadow.ts';

const keepFocus = (e: { preventDefault: () => void }) => e.preventDefault();

/** Shown while one cell with a link is selected, and not edited. */
function LinkChip() {
  const hasActiveLink = useEditorSelector((e) => {
    const links = linksOf(e);
    if (links.size === 0 || e.contextMenu !== undefined) return false;
    const { active } = e.selection;
    return links.has(cellKey(active.row, active.col));
  });
  if (!hasActiveLink) return null;
  return <LinkChipOpen />;
}

function LinkChipOpen() {
  const editor = useEditor();
  const session = useSyncExternalStore(editor.edit.subscribe, editor.edit.get);
  const links = useLinks();
  const { active } = editor.selection;
  const url = links.get(cellKey(active.row, active.col));
  const shown =
    url !== undefined &&
    session === undefined &&
    editor.contextMenu === undefined &&
    isOneCell(editor.selection, editor.view.merges);
  const chip = useCellAnchor<HTMLDivElement>(
    shown ? { sheet: editor.sheet, ...active } : undefined,
    editor.sheet,
  );
  if (!shown) return null;

  const inside = url.startsWith('#');
  const label = linkLabel(editor.workbook, editor.sheets, editor.sheet, url);
  return (
    <div ref={chip} className="link-chip" role="group" aria-label="Link">
      {inside ? (
        <button
          type="button"
          className="link-chip-url"
          onPointerDown={keepFocus}
          onClick={() => followLink(editor, url)}
        >
          <LinkIcon name={url.includes('range=') ? 'range' : 'sheet'} size={16} />
          <span>{label}</span>
        </button>
      ) : (
        <a
          className="link-chip-url"
          href={hrefOf(url)}
          target="_blank"
          rel="noopener noreferrer"
          onPointerDown={keepFocus}
        >
          <span>{label}</span>
        </a>
      )}
      <button
        type="button"
        className="sheet-tool"
        aria-label="Copy link"
        onPointerDown={keepFocus}
        onClick={() => void navigator.clipboard?.writeText(inside ? url : hrefOf(url))}
      >
        <LinkIcon name="copy" />
      </button>
      {/* Editing and removing it are the built-in links' (extensions/builtIns.ts). */}
      <BuiltIn name="usual-office.links">
        <button
          type="button"
          className="sheet-tool"
          aria-label="Edit link"
          onPointerDown={keepFocus}
          onClick={() => openInsertLink(editor)}
        >
          <LinkIcon name="edit" />
        </button>
        <button
          type="button"
          className="sheet-tool"
          aria-label="Remove link"
          onPointerDown={keepFocus}
          onClick={() =>
            editor.apply({ type: 'setLink', sheet: editor.sheet, ...active, url: null })
          }
        >
          <LinkIcon name="unlink" />
        </button>
      </BuiltIn>
    </div>
  );
}

/** Ctrl/⌘+click on a linked cell opens its link, in place of adding the cell to the selection. */
function useOpenOnModClick() {
  const store = useEditorStore();
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.button !== 0) return;
      const now = store?.get();
      // A cell of another editor's is not this one's to follow.
      if (!now || now.edit.get() !== undefined || !inEditor(now, e)) return;
      const cell = eventElement(e)?.closest('.grid [role="gridcell"]');
      const name = cell?.getAttribute('aria-label');
      if (name === null || name === undefined) return;
      const { row, col } = fromA1(name);
      const url = linksOf(now).get(cellKey(row, col));
      if (url === undefined) return;
      // Before the grid's own handler, which would add the cell to the selection.
      e.preventDefault();
      e.stopPropagation();
      followLink(now, url);
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [store]);
}

export function LinkLayer() {
  useOpenOnModClick();
  return <LinkChip />;
}
