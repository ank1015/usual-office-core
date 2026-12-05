import { type Op, Workbook } from '@usual-office/core';

import { hrefOf, navigate } from '../route.ts';
import { envelope } from '../sheet/changes.ts';
import type { Editor } from '../sheet/editor.tsx';

/** An import travels with this navigation only, and is applied once the editor joins sync. */
let pending: { id: string; content: string } | undefined;

function clearImport() {
  pending = undefined;
  window.removeEventListener('hashchange', discardOnLeave);
}

function discardOnLeave(event: HashChangeEvent) {
  if (pending && new URL(event.newURL).hash !== hrefOf({ page: 'sheet', id: pending.id }))
    clearImport();
}

export function openForImport(id: string, content: string) {
  pending = { id, content };
  window.addEventListener('hashchange', discardOnLeave);
  navigate({ page: 'sheet', id });
}

export function applyPendingImport(id: string, editor: Editor) {
  if (pending?.id !== id) return;
  const { content } = pending;
  clearImport();
  using source = Workbook.fromJson(content);
  const tabs = source.sheets();
  const taken = new Set(editor.workbook.sheets().map((tab) => tab.name.toLowerCase()));
  // Reserve original names so renaming a clash cannot steal a later tab's name.
  const reserved = new Set(tabs.map((tab) => tab.name.toLowerCase()));
  const ops: Op[] = [];
  let first: string | undefined;
  for (const tab of tabs) {
    let name = tab.name;
    if (taken.has(name.toLowerCase())) {
      let n = 2;
      do {
        const suffix = ` (${n++})`;
        name = [...tab.name].slice(0, 31 - suffix.length).join('') + suffix;
      } while (taken.has(name.toLowerCase()) || reserved.has(name.toLowerCase()));
      source.applyEnvelope(envelope([{ type: 'renameSheet', sheet: tab.id, name }]));
    }
    taken.add(name.toLowerCase());
  }
  for (const tab of tabs) {
    const tabId = crypto.randomUUID();
    first ??= tabId;
    ops.push({ type: 'pasteSheet', id: tabId, snapshot: source.copySheet(tab.id) });
  }
  if (editor.apply(ops) && first) editor.openSheet(first);
}
