import type { Range } from '@usual-office/core/sheets';

import type { Editor } from '../editor.tsx';
import { parseSelection } from '../gridSelection.ts';

export function resolveNameBox(
  editor: Editor,
  text: string,
): { sheet: string; range?: Range; known: boolean } {
  const qualified = /^(?:'((?:[^']|'')+)'|([^!]+))!(.+)$/.exec(text.replace(/^=/, ''));
  const title = (qualified?.[1]?.replaceAll("''", "'") ?? qualified?.[2])?.toLowerCase();
  const context =
    title === undefined
      ? editor.sheet
      : editor.sheets.find((s) => !s.hidden && s.name.toLowerCase() === title)?.id;
  if (context === undefined) return { sheet: editor.sheet, known: true };
  const address = qualified?.[3] ?? text;
  const names = editor.workbook
    .definedNames()
    .filter((n) => n.name.toLowerCase() === address.toLowerCase());
  const name = names.find((n) => n.scope === context) ?? names.find((n) => n.scope === undefined);
  let sheet = context;
  let reference = address;
  if (name !== undefined) {
    const target = /^(?:'((?:[^']|'')+)'|([^!]+))!(.+)$/.exec(name.refersTo.slice(1));
    const label = (target?.[1]?.replaceAll("''", "'") ?? target?.[2])?.toLowerCase();
    const id =
      label === undefined
        ? name.sheet
        : editor.sheets.find((s) => !s.hidden && s.name.toLowerCase() === label)?.id;
    if (id === undefined || editor.sheets.some((s) => s.id === id && s.hidden))
      return { sheet, known: true };
    sheet = id;
    reference = target?.[3] ?? name.refersTo.slice(1);
  }
  const { rowCount, columnCount } = editor.workbook.layout(sheet);
  const range = parseSelection(reference.replaceAll('$', ''), rowCount, columnCount);
  return { sheet, known: name !== undefined || qualified !== null, ...(range ? { range } : {}) };
}
