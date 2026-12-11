// What a host adds to an editor (docs/vision.md, layer 4): commands, ribbon groups and tabs,
// context menu items, panels, and what to do when the selection or the workbook changes. The
// built-in features that a host may replace are extensions too (`builtIns.ts`): an extension
// with a built-in's name takes its place.

import type { Session } from '@usual-office/session';
import type { ReactNode } from 'react';

import type { Address, EditorKind, EditorMode } from '../host.tsx';
import { normalChord } from '../keymap/chords.ts';
import type { KeyBinding } from '../keymap/keymap.ts';
import type { Selected } from '../selection.ts';

/** A command as a host or an extension sees it (`commands.list()`). */
export type CommandInfo = {
  /** `home.bold` for a ribbon command (its tab and label), the extension's own ID for one of an
   * extension's. */
  id: string;
  label: string;
  /** The ribbon tab and group it is in; none for an extension's command not on the ribbon. */
  tab?: string | undefined;
  group?: string | undefined;
  disabled: boolean;
  /** Its keys now (`Mod+B`), as the kind of tab shown has them, with the host's keymap. */
  keys: string[];
  /** The extension it comes from; none for the editor's own. */
  extension?: string | undefined;
};

/** An editor's commands: every ribbon control of the tab shown, its kind's keyboard shortcuts,
 * and every extension's. */
export interface Commands {
  /** Runs a command; answers whether there was one to run (enabled). */
  run(id: string): boolean;
  list(): CommandInfo[];
  has(id: string): boolean;
}

/** A change to the workbook, as an extension or host is told of it. */
export type WorkbookChange = {
  /** Made in this editor, or another copy's, applied here. */
  own: boolean;
  /** The kinds of the change's parts (`docs`, `sheets`, `book`…). */
  parts: string[];
};

/** What a command, panel or event handler of an extension may do in its editor. */
export type ExtensionContext = {
  /** The open workbook: what an extension reads and edits it through
   * (`ctx.session.edit(ctx.change().document(ctx.tab, ops))`). The editors show its changes. */
  session: Session;
  /** A change to build for `session.edit`: `ctx.change().document(tab, ops)`, `.sheets(ops)`, … */
  change(): ReturnType<Session['change']>;
  /** The workbook's ID, and the tab shown, with its kind. */
  book: string;
  tab: string | undefined;
  kind: EditorKind | undefined;
  mode: EditorMode;
  selection(): Selected | undefined;
  commands: Commands;
  /** Opens one of the extensions' panels beside the tab shown; closes the one open. */
  openPanel(id: string): void;
  closePanel(): void;
  /** A short message at the editor's foot. */
  toast(message: string): void;
  /** Follows a link to the web as the host says. */
  openLink(href: string): void;
  /** Goes to another tab or place in the workbook. */
  navigate(address: Omit<Address, 'book'>): void;
  /** Types text at the selection, as the person would (one undo step, tracked when
   * suggesting). Answers whether the tab shown took it: a document does, while it may be
   * changed. */
  insertText(text: string): boolean;
};

export type ExtensionCommand =
  | ((context: ExtensionContext) => void | Promise<void>)
  | {
      label?: string;
      run(context: ExtensionContext): void | Promise<void>;
      /** Whether it can run now; enabled when absent. */
      enabled?(context: ExtensionContext): boolean;
    };

/** A ribbon item: one of the extension's commands, or one of its panels to open. */
export type RibbonItem = {
  label: string;
  /** What is drawn beside the label: an image or an inline SVG, 20 px. */
  icon?: ReactNode | undefined;
} & ({ command: string } | { panel: string });

/** A group on a ribbon tab: an existing tab (`insert`, any case) or a new one of that name. */
export type RibbonContribution = {
  tab: string;
  group: string;
  items: RibbonItem[];
  /** The kinds of tab that show it; all when absent. A canvas (and an HTML tab) has no ribbon:
   * its menubar shows the group in the menu of the tab's name, or in a menu of its own. */
  kinds?: readonly EditorKind[] | undefined;
};

/** Where a context menu item is offered. */
export type MenuPlace = 'docs.text' | 'sheets.cell' | 'canvas.element' | 'slides.object';

export type ContextMenuContribution = {
  /** Where it is offered; everywhere when absent. */
  when?: MenuPlace | readonly MenuPlace[] | undefined;
  command: string;
  label?: string | undefined;
};

export type PanelContribution = {
  id: string;
  title: string;
  render(context: ExtensionContext): ReactNode;
};

export type Extension = {
  /** Its name: `acme.crm`. One with a built-in's name (`usual-office.comments`) replaces it. */
  name: string;
  commands?: Record<string, ExtensionCommand> | undefined;
  ribbon?: readonly RibbonContribution[] | undefined;
  contextMenu?: readonly ContextMenuContribution[] | undefined;
  panels?: readonly PanelContribution[] | undefined;
  /** Keys for its commands (`{ keys: 'Mod+Alt+J', command: 'acme.crm.insertContact' }`), unless
   * the host's keymap gives them others. They take the place of a built-in's same keys. */
  keys?: readonly KeyBinding[] | undefined;
  /** Told when the selection or the workbook changes, while the editor is shown. */
  on?:
    | {
        selection?(selected: Selected | undefined, context: ExtensionContext): void;
        change?(change: WorkbookChange, context: ExtensionContext): void;
      }
    | undefined;
};

/** An extension, checked: its commands, panels and ribbon items name what it has. */
export function defineExtension<E extends Extension>(extension: E): E {
  if (!/^[a-z0-9][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$/i.test(extension.name))
    throw new Error(`An extension's name is dotted, as "acme.crm": "${extension.name}".`);
  const commands = new Set(Object.keys(extension.commands ?? {}));
  const panels = new Set((extension.panels ?? []).map((panel) => panel.id));
  for (const { items } of extension.ribbon ?? [])
    for (const item of items) {
      if ('command' in item && !commands.has(item.command))
        throw new Error(`${extension.name}: the ribbon names no command "${item.command}".`);
      if ('panel' in item && !panels.has(item.panel))
        throw new Error(`${extension.name}: the ribbon names no panel "${item.panel}".`);
    }
  for (const { command } of extension.contextMenu ?? [])
    if (!commands.has(command))
      throw new Error(`${extension.name}: the context menu names no command "${command}".`);
  for (const { keys, command } of extension.keys ?? []) {
    if (command === null || !commands.has(command))
      throw new Error(`${extension.name}: keys name no command "${String(command)}".`);
    const list = keys === null ? [] : typeof keys === 'string' ? [keys] : keys;
    for (const chord of list)
      if (normalChord(chord) === undefined)
        throw new Error(`${extension.name}: "${chord}" names no key.`);
  }
  return extension;
}
