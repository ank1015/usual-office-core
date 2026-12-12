import { may, selectionEditable } from '../protection/policy.ts';
import type { FileInfo } from '../../editor/fileInfo.ts';
import { shortcutText } from '../../editor/ribbon/menu.tsx';
import { cellKey, type Editor } from '../editor.tsx';
import { followLink, linksOf } from '../links/links.ts';
import { hrefOf } from '../links/linkUrl.ts';
import { copyCells } from '../clipboard.ts';
import { copySheetLink, updateSheetLinks } from '../links/dataLinks.ts';
import { openEditLinks } from '../links/EditLinks.tsx';
import { liveTabOf } from '../../dataLinks/live.ts';
import { linksAreBuiltIn, openInsertLink } from '../ribbon/insert/InsertLink.tsx';
import type { MenuEntry } from './entries.ts';
import { showToast } from '../toast.tsx';
import { hostIn } from '../scope.ts';
import { linkTo } from '../../host.tsx';

/** Insert link, or Link Options on a linked cell: the built-in links' (extensions/builtIns.ts),
 * none while a host replaces them. */
export function linkItems(editor: Editor): MenuEntry[] {
  return linksAreBuiltIn(editor) ? [linkItem(editor)] : [];
}

function linkItem(editor: Editor): MenuEntry {
  const { active } = editor.selection;
  const url = linksOf(editor).get(cellKey(active.row, active.col));
  const disabled = !may(editor, 'insertHyperlinks') || !selectionEditable(editor);
  const edit = () => openInsertLink(editor);
  if (url === undefined)
    return {
      label: 'Insert link',
      disabled,
      icon: 'insert:link',
      shortcut: shortcutText('mod+k'),
      run: edit,
    };
  return {
    label: 'Link Options',
    icon: 'insert:link',
    submenu: [
      { label: 'Edit link', disabled, run: edit },
      { label: 'Open link', run: () => followLink(editor, url) },
      {
        label: 'Remove link',
        disabled,
        run: () => editor.apply({ type: 'setLink', sheet: editor.sheet, ...active, url: null }),
      },
      {
        label: 'Copy link',
        run: () => void navigator.clipboard?.writeText(url.startsWith('#') ? url : hrefOf(url)),
      },
      { label: 'Show link preview', run: () => editor.focusGrid() },
    ],
  };
}

/**
 * On a cell whose formula names a document's anchor: Update Link, at once and as one undoable
 * step, and Edit Links (LINK-SHEET-003).
 */
export function dataLinkItems(editor: Editor): MenuEntry[] {
  const { active } = editor.selection;
  const places = editor.workbook.cellLinks(editor.sheet, active.row, active.col);
  if (!places.length) return [];
  const consumer = editor.workbookId ? liveTabOf(editor.workbookId, editor.sheet)?.id : undefined;
  return [
    {
      label: 'Update Link',
      icon: 'data:refresh-all',
      disabled: !selectionEditable(editor),
      run: () => void updateSheetLinks(editor, places, consumer),
    },
    {
      label: 'Edit Links',
      icon: 'data:workbook-links',
      run: () => openEditLinks(editor, places[0]),
    },
  ];
}

export function copyLinkItem(editor: Editor, info: FileInfo | undefined): MenuEntry {
  const copy = (at?: string) => {
    if (!info) return;
    const url = linkTo(hostIn(editor), { book: info.book, id: info.id, ...(at ? { at } : {}) });
    void navigator.clipboard?.writeText(url);
  };
  return {
    label: 'Copy Link',
    icon: 'insert:link',
    submenu: [
      {
        label: 'To Range',
        // The cells' anchor, made now, for links to them too (LINK-SHEET-001).
        run: () => {
          if (!info) return;
          void copySheetLink(editor, info.id, () => copyCells(editor)).catch((e: unknown) =>
            showToast(editor, e instanceof Error ? e.message : String(e)),
          );
        },
      },
      { label: 'To Sheet', run: () => copy() },
    ],
  };
}
