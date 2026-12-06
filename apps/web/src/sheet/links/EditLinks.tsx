// Data › Edit Links: the workbook's links to documents, as Word's Edit Links to Files lists a
// document's (LINK-UI-004, LINK-SHEET-003): Update Now, Open Source and Break Link, each one
// undoable step.

import { useEffect, useState } from 'react';
import type { DataLinkUse, LinkPlace } from '@usual-office/core/sheets';
import { resolver } from '../../dataLinks/resolver.ts';
import { errorMessage, sourceUrl } from '../../dataLinks/commands.ts';
import { liveTabOf } from '../../dataLinks/live.ts';
import { useEditor, type Editor } from '../editor.tsx';
import { openDialog, RibbonDialog } from '../ribbon/controls.tsx';
import { useSheetMode } from '../sheetMode.ts';
import { breakSheetLinks, changes, updateSheetLinks } from './dataLinks.ts';
import '../../dataLinks/links.css';

const keyOf = (use: DataLinkUse) =>
  'anchor' in use.link.at ? (use.link.part ?? '') + '\n' + use.link.at.anchor : '';

const placeOf = (use: DataLinkUse): LinkPlace[] =>
  use.link.part && 'anchor' in use.link.at
    ? [{ part: use.link.part, anchor: use.link.at.anchor }]
    : [];

export function openEditLinks(initial?: LinkPlace) {
  openDialog((close) => <EditLinks close={close} initial={initial} />);
}

/** The links the workbook's formulas name, each once. */
function linksInUse(editor: Editor) {
  return editor.workbook.dataLinks().filter((use) => use.cells.length > 0);
}

function EditLinks({ close, initial }: { close: () => void; initial: LinkPlace | undefined }) {
  const editor = useEditor();
  const mode = useSheetMode();
  const items = linksInUse(editor);
  const first = items[0];
  const [selected, setSelected] = useState<string[]>(
    initial ? [initial.part + '\n' + initial.anchor] : first ? [keyOf(first)] : [],
  );
  const [statuses, setStatuses] = useState<Record<string, string>>({});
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
        return [keyOf(use), status] as const;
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
  return (
    <RibbonDialog title="Edit Links" close={close} action="Close" submit={close} showCancel={false}>
      <table className="link-list">
        <thead>
          <tr>
            {['Source', 'Kind', 'Last updated', 'Status'].map((v) => (
              <th key={v}>{v}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((use) => {
            const id = keyOf(use);
            return (
              <tr key={id}>
                <td>
                  <label>
                    <input
                      type="checkbox"
                      checked={selected.includes(id)}
                      onChange={(ev) =>
                        setSelected(
                          ev.target.checked ? [...selected, id] : selected.filter((s) => s !== id),
                        )
                      }
                    />
                    {use.link.shown}
                  </label>
                </td>
                <td>{use.cached?.type ?? '—'}</td>
                <td>{use.checked ? new Date(use.checked).toLocaleString() : '—'}</td>
                <td>
                  {statuses[id] ??
                    (use.error ? errorMessage({ ...use, error: use.error }) : 'Checking…')}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="link-actions">
        <button
          type="button"
          disabled={disabled}
          onClick={() => void updateSheetLinks(editor, chosen.flatMap(placeOf), consumer)}
        >
          Update Now
        </button>
        <button
          type="button"
          disabled={chosen.length !== 1 || chosen[0]?.link.file !== editor.workbookId}
          onClick={() => {
            if (chosen[0]) {
              close();
              location.hash = sourceUrl(chosen[0].link);
            }
          }}
        >
          Open Source
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => breakSheetLinks(editor, chosen.flatMap(placeOf))}
        >
          Break Link
        </button>
      </div>
    </RibbonDialog>
  );
}
