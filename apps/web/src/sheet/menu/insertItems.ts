// Links and charts, from the grid's menu.

import { insertChart } from '../chart/insertChart.ts';
import type { Editor } from '../editor.tsx';
import { openInsertLink } from '../ribbon/insert/InsertLink.tsx';
import type { MenuEntry } from './entries.ts';

export function insertItems(editor: Editor): MenuEntry[] {
  return [
    { label: 'Insert link', run: () => openInsertLink(editor) },
    { label: 'Insert chart', run: () => insertChart(editor) },
  ];
}
