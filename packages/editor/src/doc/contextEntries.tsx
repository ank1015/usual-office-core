import { shortcutForLabel } from '../editor/shortcuts.ts';
import { Icon } from '../editor/ribbon/Icon.tsx';
import { openParagraph, numberCommands } from './ParagraphDialogs.tsx';
import type { MenuEntry } from '../editor/ribbon/menu.tsx';
import { type EditorHost, openLink } from '../host.tsx';
import { docStateOf } from './docState.ts';
import { findOf } from './findState.ts';
import { openDocLink } from './insert/LinkDialog.tsx';
import { destination } from './insert/anchors.ts';
import { updateFields } from './parts/ReferenceDialogs.tsx';
import { copyLink } from '../dataLinks/commands.ts';
import type { Document } from '@usual-office/core/docs';
import { externalAddress } from './insert/linkAddress.ts';
import { changeLink, linkTarget } from './insert/linkEdits.ts';
import { collapsed, textOf, type Place } from './model.ts';
import { newComment, textLocked } from './review/actions.ts';
import { pasteEntries } from './menus.tsx';
import type { DocTextActions } from './ribbonState.ts';
import { extensionEntries, isBuiltIn } from '../extensions/registry.ts';

/** The text's context menu in `host`'s editor. */
export function contextEntries(
  host: EditorHost,
  model: Document,
  actions: DocTextActions,
  at: Place | undefined,
  proofing: MenuEntry[],
  clipboardError: () => void,
): MenuEntry[] {
  const docState = docStateOf(host);
  const finding = findOf(host);
  const { mode, index, selection } = docState.view();
  if (!index || !selection) return [];
  const readOnly = textLocked(mode),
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
  const internal = address && destination(host, address);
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
  /** Link ›, the built-in links' (extensions/builtIns.ts). */
  const linkEntry = (): MenuEntry => ({
    label: 'Link',
    icon: 'insert:link',
    submenu: [
      {
        label: address ? 'Edit Link' : 'Insert Link',
        icon: address ? 'doc:edit-link' : 'insert:link',
        disabled: readOnly,
        run: openDocLink,
      },
      ...(address
        ? [
            {
              label: 'Open Link',
              icon: 'doc:open-link',
              disabled: !href && !internal,
              run: () => {
                if (href) openLink(host, href);
                else if (internal) docState.view().parts?.go(internal.place);
              },
            },
            {
              label: 'Copy Link',
              icon: 'insert:link',
              run: () => {
                copy(internal ? internal.href : (href ?? address));
              },
            },
            {
              label: 'Remove Link',
              icon: 'doc:remove-link',
              disabled: readOnly,
              run: () => {
                const edit = changeLink(index, link, link.text, null);
                if (edit) docState.view().finder?.perform(edit);
              },
            },
          ]
        : []),
    ],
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
            run: () => void copyLink(docState, model),
          },
        ]
      : []),
    ...(at && field
      ? [
          {
            label: 'Update Field',
            icon: 'parts:update',
            shortcut: shortcutForLabel('Update Field'),
            disabled: readOnly,
            run: () => updateFields(at, docState),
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
    ...(finding.builtIn
      ? [
          {
            label: search
              ? 'Search “' + search.slice(0, 48) + (search.length > 48 ? '…' : '') + '”'
              : 'Search',
            icon: 'search',
            run: () => {
              finding.openPane();
              finding.set({ query: search });
            },
          },
        ]
      : []),
    ...(isBuiltIn(host, 'usual-office.links') ? [linkEntry()] : []),
    ...(isBuiltIn(host, 'usual-office.comments')
      ? [
          {
            label: 'New Comment',
            icon: 'review:new-comment',
            shortcut: 'mod+alt+m',
            disabled: mode === 'Viewing',
            run: () => newComment(docState),
          },
        ]
      : []),
    {
      label: 'Paragraph Options…',
      icon: 'page:paragraph',
      disabled: readOnly,
      run: openParagraph,
    },
  );
  if (index.paragraph(selection.focus.paragraph)?.list?.kind === 'number')
    entries.push({ type: 'divider' }, ...numberCommands());
  const added = extensionEntries(host, 'docs.text');
  if (added.length > 0) entries.push({ type: 'divider' }, ...added);
  return entries;
}
