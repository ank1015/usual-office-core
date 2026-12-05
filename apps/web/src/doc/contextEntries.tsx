import { Select } from '../editor/ribbon/Select.tsx';
import { useState } from 'react';
import { allCommands } from '../editor/ribbon/commands.ts';
import { Icon } from '../editor/ribbon/Icon.tsx';
import { openDialog, RibbonDialog, RibbonField } from '../editor/ribbon/controls.tsx';
import type { MenuEntry } from '../editor/ribbon/menu.tsx';
import { docView } from './docState.ts';
import { setAlign, setLineSpacing } from './edits.ts';
import { openFindPane, setFind } from './findState.ts';
import { openDocLink } from './insert/LinkDialog.tsx';
import { externalAddress } from './insert/linkAddress.ts';
import { changeLink, linkTarget } from './insert/linkEdits.ts';
import { collapsed, stylesByName, textOf, shownParagraph, styleOf, type Place } from './model.ts';
import { newComment } from './review/actions.ts';
import { pasteEntries } from './menus.tsx';
import type { Align, DocTextActions } from './ribbonState.ts';

function ParagraphOptions({ close }: { close: () => void }) {
  const { index, selection, styles } = docView();
  const p = selection && index?.paragraph(selection.focus.paragraph);
  const byName = stylesByName(styles);
  const current = p && shownParagraph(styleOf(byName, p), p);
  const [align, choose] = useState<Align | ''>('');
  const [spacing, space] = useState('');
  return (
    <RibbonDialog
      title="Paragraph"
      close={close}
      action="OK"
      disabled={spacing !== '' && !(Number(spacing) > 0)}
      submit={() => {
        const { finder } = docView();
        if (!index || !selection || !finder) return;
        const ops = [
          ...((align && setAlign(index, byName, selection, align)?.ops) || []),
          ...((spacing && setLineSpacing(index, byName, selection, Number(spacing))?.ops) || []),
        ];
        if (!ops.length || finder.perform({ ops, selection })) close();
      }}
    >
      <RibbonField label="Alignment">
        <Select
          label="Alignment"
          value={align || current?.align}
          options={
            [
              { value: 'left', label: 'Left' },
              { value: 'center', label: 'Center' },
              { value: 'right', label: 'Right' },
              { value: 'justify', label: 'Justify' },
            ] as const
          }
          onChange={choose}
        />
      </RibbonField>
      <RibbonField label="Line spacing">
        <input
          type="number"
          min="0.1"
          step="any"
          value={spacing || current?.lineSpacing}
          onChange={(e) => space(e.target.value)}
        />
      </RibbonField>
    </RibbonDialog>
  );
}

// The Paragraph and list groups can register their full dialogs/commands with the ribbon.
// Keep numbering entries disabled until the owning group supplies the command.
const registered = (...labels: string[]) =>
  allCommands().find((c) => !c.disabled && c.run && labels.includes(c.label))?.run;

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
                  title={item.label}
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
      run:
        registered('Paragraph Options…', 'Paragraph…', 'Paragraph') ??
        (() => openDialog((close) => <ParagraphOptions close={close} />)),
    },
  );
  if (paragraph?.list?.kind === 'number') {
    entries.push({ type: 'divider' });
    const numbering =
      allCommands()
        .find((c) => c.tab === 'Home' && c.label === 'Numbering')
        ?.entries?.() ?? [];
    for (const label of ['Set Numbering Value…', 'Restart at 1', 'Continue Numbering']) {
      const command = numbering.find(
        (item) => (!item.type || item.type === 'item') && item.label === label,
      );
      if (command && (!command.type || command.type === 'item'))
        entries.push({ ...command, disabled: readOnly || command.disabled });
      else entries.push({ label, disabled: true });
    }
  }
  return entries;
}
