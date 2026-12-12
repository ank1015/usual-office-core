// The extensions' ribbon groups where a tab has no ribbon: a canvas's (and an HTML tab's)
// menubar. A group whose tab names one of the bar's menus (`insert`, any case) is at that menu's
// end, under its name; any other is in a menu of its tab's name, before Help. Their items are
// the ribbon's: a command to run or a panel to open, with the command's keys beside it.

import type { MenuEntry } from '../editor/ribbon/menu.tsx';
import { displayChord } from '../editor/shortcuts.ts';
import type { EditorInstance, EditorKind } from '../host.tsx';
import { keymapOf } from '../keymap/keymap.ts';
import type { RibbonContribution } from './extension.ts';
import { extensionsOf } from './registry.ts';

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The extensions' groups shown on a tab of `kind`. */
export function contributionsFor(
  editor: Pick<EditorInstance, 'root' | 'instances'>,
  kind: EditorKind,
): RibbonContribution[] {
  return extensionsOf(editor).list.flatMap((extension) =>
    (extension.ribbon ?? []).filter((group) => !group.kinds || group.kinds.includes(kind)),
  );
}

/** The menus the extensions add to a bar that has `menus` (by label), in order. */
export function extensionMenus(
  editor: Pick<EditorInstance, 'root' | 'instances'>,
  kind: EditorKind,
  menus: readonly string[],
): string[] {
  const added: string[] = [];
  for (const { tab } of contributionsFor(editor, kind))
    if (!menus.some((menu) => same(menu, tab)) && !added.some((menu) => same(menu, tab)))
      added.push(tab);
  return added;
}

/** The extensions' items in the menu named `menu`: each group under its name. */
export function extensionMenuEntries(
  editor: Pick<EditorInstance, 'root' | 'instances'>,
  kind: EditorKind,
  menu: string,
): MenuEntry[] {
  const registry = extensionsOf(editor);
  const keymap = keymapOf(editor);
  const context = registry.context();
  return contributionsFor(editor, kind)
    .filter((group) => same(group.tab, menu))
    .flatMap((group): MenuEntry[] => [
      { type: 'heading', label: group.group },
      ...group.items.map((item): MenuEntry => {
        if ('panel' in item)
          return { label: item.label, run: () => void registry.openPanel(item.panel) };
        const own = registry.command(item.command)?.command;
        const enabled =
          own === undefined || typeof own === 'function' || own.enabled?.(context) !== false;
        const keys = keymap.shortcutOf(item.command);
        return {
          label: item.label,
          note: keys && displayChord(keys),
          disabled: !enabled,
          run: () => void registry.commands.run(item.command),
        };
      }),
    ]);
}
