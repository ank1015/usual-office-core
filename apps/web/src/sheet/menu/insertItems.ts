import { may, selectionEditable } from '../protection/policy.ts';
import { hrefOf as routeHref } from '../../route.ts';
import type { FileInfo } from '../../editor/fileInfo.ts';
import { shortcutText } from '../ribbon/menu.tsx';
import { cellKey, type Editor } from '../editor.tsx';
import { followLink, linksOf } from '../links/links.ts';
import { hrefOf } from '../links/linkUrl.ts';
import { rangeText } from '../ribbon/data/region.ts';
import { openInsertLink } from '../ribbon/insert/InsertLink.tsx';
import type { MenuEntry } from './entries.ts';

export function linkItem(editor: Editor): MenuEntry {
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

export function copyLinkItem(editor: Editor, info: FileInfo | undefined): MenuEntry {
  const copy = (at?: string) => {
    if (!info) return;
    const url = new URL(
      routeHref({ page: 'doc', book: info.book, id: info.id, ...(at ? { at } : {}) }),
      window.location.href,
    );
    void navigator.clipboard?.writeText(url.href);
  };
  return {
    label: 'Copy Link',
    icon: 'insert:link',
    submenu: [
      { label: 'To Range', run: () => copy(`sheet:${rangeText(editor.selection.last)}`) },
      { label: 'To Sheet', run: () => copy() },
    ],
  };
}
