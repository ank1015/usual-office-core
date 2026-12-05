import { may, selectionEditable } from '../protection/policy.ts';
// Links, comments and charts, from the grid's menu.

import { insertChart } from '../chart/insertChart.ts';
import { COMMENT_KEYS, insertComment } from '../comments/threads.ts';
import type { Editor } from '../editor.tsx';
import { openInsertLink } from '../ribbon/insert/InsertLink.tsx';
import type { MenuEntry } from './entries.ts';

export function insertItems(editor: Editor): MenuEntry[] {
  return [
    {
      label: 'Insert link',
      disabled: !may(editor, 'insertHyperlinks') || !selectionEditable(editor),
      run: () => openInsertLink(editor),
    },
    {
      label: 'Comment',
      disabled: !may(editor, 'editObjects'),
      shortcut: COMMENT_KEYS,
      run: () => insertComment(editor),
    },
    {
      label: 'Insert chart',
      disabled: !may(editor, 'editObjects'),
      run: () => insertChart(editor),
    },
  ];
}
