// Data › Edit Links: the workbook's links to documents, as Word's Edit Links to Files lists a
// document's (LINK-UI-004, LINK-SHEET-003): Update Now, Open Source and Break Link, each one
// undoable step.

import { useEffect, useState } from 'react';
import type { DataLinkUse, LinkPlace } from '@usual-office/core/sheets';
import { resolver } from '../../dataLinks/resolver.ts';
import { errorMessage } from '../../dataLinks/commands.ts';
import { useNavigate } from '../../host.tsx';
import { liveTabOf } from '../../dataLinks/live.ts';
import { useEditor, type Editor } from '../editor.tsx';
import { useSheetMode } from '../sheetMode.ts';
import { breakSheetLinks, changes, updateSheetLinks } from './dataLinks.ts';
import { LinksList, type LinkRow } from '../../dataLinks/LinksList.tsx';
import { openDialog } from '../ribbon/hosts.tsx';
import { RibbonDialog } from '../ribbon/RibbonDialog.tsx';
import type { InScope } from '../scope.ts';
import { sourceAddress } from './dataLinks.ts';

const keyOf = (use: DataLinkUse) =>
  'anchor' in use.link.at ? (use.link.part ?? '') + '\n' + use.link.at.anchor : '';

const placeOf = (use: DataLinkUse): LinkPlace[] =>
  use.link.part && 'anchor' in use.link.at
    ? [{ part: use.link.part, anchor: use.link.at.anchor }]
    : [];

export function openEditLinks(scope: InScope, initial?: LinkPlace) {
  openDialog(scope, (close) => <EditLinks close={close} initial={initial} />);
}

/** The links the workbook's formulas name, each once. */
function linksInUse(editor: Editor) {
  return editor.workbook.dataLinks().filter((use) => use.cells.length > 0);
}

function EditLinks({ close, initial }: { close: () => void; initial: LinkPlace | undefined }) {
  const editor = useEditor();
  const navigate = useNavigate();
  const mode = useSheetMode();
  const items = linksInUse(editor);
  const first = items[0];
  const [selected, setSelected] = useState<string[]>(
    initial ? [initial.part + '\n' + initial.anchor] : first ? [keyOf(first)] : [],
  );
  const [statuses, setStatuses] = useState<Record<string, { status: string; broken: boolean }>>({});
  const chosen = items.filter((use) => selected.includes(keyOf(use)));
  const listed = JSON.stringify(items);
  const consumer = editor.workbookId ? liveTabOf(editor.workbookId, editor.sheet)?.id : undefined;
  useEffect(() => {
    let active = true;
    const list = JSON.parse(listed) as DataLinkUse[];
    void Promise.all(
      list.map(async (use) => {
        const result = await resolver.get(use.link, consumer);
        const status = result.error
          ? errorMessage({ ...use, link: use.link, error: result.error })
          : changes(use, result)
            ? 'Out of date'
            : 'Up to date';
        return [keyOf(use), { status, broken: !!result.error }] as const;
      }),
    ).then(
      (rows) => {
        if (active) setStatuses(Object.fromEntries(rows));
      },
      () => {
        if (active) setStatuses({});
      },
    );
    return () => {
      active = false;
    };
  }, [listed, consumer]);
  const disabled = !chosen.length || mode === 'Viewing';
  const rows: LinkRow[] = items.map((use) => {
    const id = keyOf(use);
    return {
      id,
      shown: use.link.shown,
      kind: use.cached?.type,
      checked: use.checked,
      status:
        statuses[id]?.status ??
        (use.error ? errorMessage({ ...use, error: use.error }) : 'Checking…'),
      broken: statuses[id]?.broken ?? !!use.error,
    };
  });
  return (
    <RibbonDialog
      title="Edit Links"
      className="link-edit-dialog"
      close={close}
      action="Close"
      submit={close}
      showCancel={false}
    >
      <LinksList
        rows={rows}
        selected={selected}
        select={setSelected}
        commands={[
          {
            label: 'Update Now',
            disabled,
            run: () => void updateSheetLinks(editor, chosen.flatMap(placeOf), consumer),
          },
          {
            label: 'Open Source',
            disabled: chosen.length !== 1 || chosen[0]?.link.file !== editor.workbookId,
            run: () => {
              if (!chosen[0]) return;
              close();
              navigate({ page: 'doc', ...sourceAddress(chosen[0].link) });
            },
          },
          {
            label: 'Break Link',
            disabled,
            run: () => breakSheetLinks(editor, chosen.flatMap(placeOf)),
          },
        ]}
      />
    </RibbonDialog>
  );
}
