import { Icon } from '../editor/ribbon/Icon.tsx';
import { openParagraph, numberCommands } from './ParagraphDialogs.tsx';
import type { MenuEntry } from '../editor/ribbon/menu.tsx';
import { docView } from './docState.ts';
import { openFindPane, setFind } from './findState.ts';
import { openDocLink } from './insert/LinkDialog.tsx';
import { externalAddress } from './insert/linkAddress.ts';
import { changeLink, linkTarget } from './insert/linkEdits.ts';
import { collapsed, textOf, type Place } from './model.ts';
import { newComment } from './review/actions.ts';
import { pasteEntries } from './menus.tsx';
import type { DocTextActions } from './ribbonState.ts';

export function contextEntries(
  actions: DocTextActions,
  at: Place | undefined,
  proofing: MenuEntry[],
  clipboardError: () => void,
): MenuEntry[] {
  const { mode, index, selection, finder } = docView();
  if (!index || !selection) return [];
  const readOnly = mode === 'Viewing',
    empty = collapsed(selection);
  const paragraph = at && index.paragraph(at.paragraph);
  const content = paragraph && textOf(paragraph);
  const word =
    at &&
    content &&
    [...content.matchAll(/[\p{L}\p{N}’'-]+/gu)].find(
      (m) => m.index <= at.at && at.at <= m.index + m[0].length,
    )?.[0];
  const link = linkTarget(index, selection);
  const search = empty
    ? word || ''
    : index
        .pieces(selection)
        .map(({ paragraph: part, from, to }) => textOf(part).slice(from, to))
        .join(' ');
  const address = link.address;
  const href = address && externalAddress(address);
  const internal = address?.startsWith('#') && docView().body?.has(address.slice(1));
  const entries = [...proofing];
  entries.push(
    { label: 'Cut', icon: 'cut', shortcut: 'mod+x', disabled: empty || readOnly, run: actions.cut },
    { label: 'Copy', icon: 'copy', shortcut: 'mod+c', disabled: empty, run: actions.copy },
    { type: 'heading', label: 'Paste Options' },
    {
      type: 'custom',
      label: 'Paste options',
      render: (close) => (
        <div className="doc-paste-icons">
          {pasteEntries(actions.paste).map(
            (item) =>
              !item.type && (
                <button
                  key={item.label}
                  type="button"
                  role="menuitem"
                  aria-label={item.label}
                  data-tip={item.label}
                  disabled={readOnly}
                  tabIndex={-1}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    close();
                    item.run?.();
                  }}
                >
                  <Icon icon={item.icon} />
                </button>
              ),
          )}
        </div>
      ),
    },
    { type: 'divider' },
    {
      label: search
        ? 'Search “' + search.slice(0, 48) + (search.length > 48 ? '…' : '') + '”'
        : 'Search',
      icon: 'search',
      run: () => {
        openFindPane();
        setFind({ query: search });
      },
    },
    {
      label: 'Link',
      icon: 'insert:link',
      submenu: [
        { label: address ? 'Edit Link' : 'Insert Link', disabled: readOnly, run: openDocLink },
        ...(address
          ? [
              {
                label: 'Open Link',
                disabled: !href && !internal,
                run: () => {
                  if (href) window.open(href, '_blank', 'noopener,noreferrer');
                  else if (internal) docView().parts?.go({ paragraph: address.slice(1), at: 0 });
                },
              },
              {
                label: 'Copy Link',
                run: () => {
                  if (navigator.clipboard)
                    void navigator.clipboard.writeText(address).catch(clipboardError);
                  else clipboardError();
                },
              },
              {
                label: 'Remove Link',
                disabled: readOnly,
                run: () => {
                  const edit = changeLink(index, link, link.text, null);
                  if (edit) finder?.perform(edit);
                },
              },
            ]
          : []),
      ],
    },
    {
      label: 'New Comment',
      icon: 'review:new-comment',
      shortcut: 'mod+alt+m',
      disabled: readOnly,
      run: newComment,
    },
    {
      label: 'Paragraph Options…',
      icon: 'page:paragraph',
      disabled: readOnly,
      run: openParagraph,
    },
  );
  if (index.paragraph(selection.focus.paragraph)?.list?.kind === 'number')
    entries.push({ type: 'divider' }, ...numberCommands());
  return entries;
}
