import { shortcutForLabel } from '../editor/shortcuts.ts';
import { Icon } from '../editor/ribbon/Icon.tsx';
import { openParagraph, numberCommands } from './ParagraphDialogs.tsx';
import type { MenuEntry } from '../editor/ribbon/menu.tsx';
import { docView } from './docState.ts';
import { openFindPane, setFind } from './findState.ts';
import { openDocLink } from './insert/LinkDialog.tsx';
import { destination } from './insert/anchors.ts';
import { updateFields } from './parts/ReferenceDialogs.tsx';
import { hrefOf } from '../route.ts';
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
  const internal = address && destination(address);
  function copy(url: string) {
    if (navigator.clipboard) void navigator.clipboard.writeText(url).catch(clipboardError);
    else clipboardError();
  }
  let offset = 0;
  const field = paragraph?.runs?.find((run) => {
    const start = offset;
    offset += run.text.length;
    return start === at?.at && run.object?.kind === 'reference';
  });
  const entries = [...proofing];
  entries.push(
    { label: 'Cut', icon: 'cut', shortcut: 'mod+x', disabled: empty || readOnly, run: actions.cut },
    { label: 'Copy', icon: 'copy', shortcut: 'mod+c', disabled: empty, run: actions.copy },
    ...(!address
      ? [
          {
            label: 'Copy Link',
            icon: 'insert:link',
            run: () => {
              const { body, documentId } = docView();
              if (!body || !documentId) return;
              const { start, end } = index.ordered(selection);
              let anchor = start.paragraph;
              if (!readOnly) {
                const existing = body.doc.bookmarks?.find(
                  (b) =>
                    b.range.from.paragraph === start.paragraph &&
                    b.range.from.at === start.at &&
                    b.range.to.paragraph === end.paragraph &&
                    b.range.to.at === end.at,
                );
                anchor = existing?.id ?? crypto.randomUUID();
                if (
                  !existing &&
                  !finder?.perform({
                    selection,
                    ops: [
                      {
                        type: 'setBookmarks',
                        bookmarks: [
                          ...(body.doc.bookmarks ?? []),
                          {
                            id: anchor,
                            name: '_Ref' + anchor.replaceAll('-', ''),
                            range: { from: start, to: end },
                          },
                        ],
                      },
                    ],
                  })
                )
                  return;
              }
              copy(
                new URL(hrefOf({ page: 'doc', id: documentId, at: anchor }), location.href).href,
              );
            },
          },
        ]
      : []),
    ...(at && field
      ? [
          {
            label: 'Update Field',
            shortcut: shortcutForLabel('Update Field'),
            disabled: readOnly,
            run: () => updateFields(at),
          },
        ]
      : []),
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
                  else if (internal) docView().parts?.go(internal.place);
                },
              },
              {
                label: 'Copy Link',
                run: () => {
                  copy(internal ? internal.href : (href ?? address));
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
