// Each editor's extensions: the built-ins, as the host replaces them, then the host's own; and
// the commands, context and events they are given. Kept outside React so that commands run
// from the host's handle, a shortcut or a menu.

import { useSyncExternalStore } from 'react';

import { allCommands } from '../editor/ribbon/commands.ts';
import {
  closePane as closeEditorPane,
  openPane as openEditorPane,
} from '../editor/ribbon/hosts.tsx';
import { showToast } from '../editor/toast.tsx';
import {
  type EditorHost,
  type EditorInstance,
  type EditorKind,
  instanceOf,
  openLink,
  sessionOf,
  useEditorInstance,
} from '../host.tsx';
import { keymapOf } from '../keymap/keymap.ts';
import { selectionOf } from '../selection.ts';
import { closePane as closeSheetPane, openPane as openSheetPane } from '../sheet/ribbon/hosts.tsx';
import { BUILT_INS, type BuiltInName } from './builtIns.ts';
import { commandId } from './commandId.ts';
import type {
  CommandInfo,
  Commands,
  Extension,
  ExtensionCommand,
  ExtensionContext,
  MenuPlace,
} from './extension.ts';

/** The built-ins, each replaced by the host's of the same name, then the host's others. */
export function installed(extensions: readonly Extension[] = []): readonly Extension[] {
  const byName = new Map(extensions.map((extension) => [extension.name, extension]));
  const builtIn = new Set(BUILT_INS.map((extension) => extension.name));
  return [
    ...BUILT_INS.map((extension) => byName.get(extension.name) ?? extension),
    ...extensions.filter((extension) => !builtIn.has(extension.name)),
  ];
}

class Extensions {
  list: readonly Extension[] = BUILT_INS;
  /** Types text at the selection: the tab shown sets it (a document's, `DocChunk`). */
  insertText: ((text: string) => boolean) | undefined;
  host: EditorHost | undefined;
  kind: EditorKind | undefined;
  readonly #listeners = new Set<() => void>();
  readonly editor: Pick<EditorInstance, 'instances'>;

  constructor(editor: Pick<EditorInstance, 'instances'>) {
    this.editor = editor;
  }

  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  readonly get = () => this.list;

  /** The extensions known as the editor first draws, before its effects run `update`: its
   * parts read them as they draw. Only while none listens, so none misses a change. */
  prime(list: readonly Extension[]) {
    if (this.#listeners.size === 0) this.list = list;
  }

  update(list: readonly Extension[], host: EditorHost, kind: EditorKind | undefined) {
    const changed = list !== this.list || kind !== this.kind;
    this.list = list;
    this.host = host;
    this.kind = kind;
    if (changed) for (const listener of this.#listeners) listener();
  }

  /** The extension's command `id`, with the extension it is of. */
  command(id: string): { extension: Extension; command: ExtensionCommand } | undefined {
    for (const extension of this.list) {
      const command = extension.commands?.[id];
      if (command) return { extension, command };
    }
    return undefined;
  }

  readonly commands: Commands = {
    run: (id) => {
      const own = this.command(id);
      if (own) {
        const context = this.context();
        if (typeof own.command !== 'function' && own.command.enabled?.(context) === false)
          return false;
        const run = typeof own.command === 'function' ? own.command : own.command.run;
        // A command that fails says so in its editor.
        void Promise.resolve()
          .then(() => run(context))
          .catch((error: unknown) => {
            context.toast(error instanceof Error ? error.message : `${id} failed.`);
          });
        return true;
      }
      const ribbon = this.#ribbon().find((command) => command.id === id);
      if (ribbon && !ribbon.disabled && ribbon.run) {
        ribbon.run();
        return true;
      }
      // A shortcut of the kind shown that no control has: as its keys would.
      const keymap = this.#keymap();
      return keymap.builtIn(id) !== undefined && keymap.run(id);
    },
    list: () => {
      const keymap = this.#keymap();
      const ribbon = this.#ribbon().map(({ run: _run, ...info }): CommandInfo => ({
        ...info,
        keys: keymap.keysOf(info.id),
      }));
      const listed = new Set(ribbon.map((command) => command.id));
      const keyed = keymap
        .builtIns()
        .filter((command) => {
          if (listed.has(command.id)) return false;
          listed.add(command.id);
          return true;
        })
        .map((command): CommandInfo => ({
          id: command.id,
          label: command.label,
          group: command.group,
          disabled: false,
          keys: keymap.keysOf(command.id),
        }));
      return [
        ...ribbon,
        ...keyed,
        ...this.list.flatMap((extension) =>
          Object.entries(extension.commands ?? {}).map(([id, command]): CommandInfo => ({
            id,
            label: (typeof command === 'function' ? undefined : command.label) ?? id,
            disabled: typeof command !== 'function' && command.enabled?.(this.context()) === false,
            keys: keymap.keysOf(id),
            extension: extension.name,
          })),
        ),
      ];
    },
    has: (id) =>
      this.command(id) !== undefined ||
      this.#ribbon().some((c) => c.id === id) ||
      this.#keymap().builtIn(id) !== undefined,
  };

  #keymap() {
    return keymapOf(this.#instance());
  }

  /** The ribbon's commands with their IDs; the first of an ID wins. */
  #ribbon(): (Omit<CommandInfo, 'keys'> & { run: (() => void) | undefined })[] {
    const seen = new Set<string>();
    const commands = [];
    for (const command of allCommands(this.#instance())) {
      const id = commandId(command.tab, command.label);
      if (seen.has(id)) continue;
      seen.add(id);
      commands.push({
        id,
        label: command.label,
        tab: command.tab,
        group: command.group,
        disabled: command.disabled === true || (!command.run && !command.open),
        run: command.run ?? command.open,
      });
    }
    return commands;
  }

  #instance(): EditorInstance {
    return this.host ?? { root: { current: null }, instances: this.editor.instances };
  }

  /** What an extension's command, panel or handler is given. */
  context(): ExtensionContext {
    const host = this.host;
    const editor = this.#instance();
    // Read when used: an editor with no session (a test's) throws only if one is asked for.
    const session = () => host?.session ?? sessionOf(editor);
    return {
      get session() {
        return session();
      },
      change: () => session().change(),
      book: host?.route.book ?? '',
      tab: host?.route.id,
      kind: this.kind,
      mode: host?.mode ?? 'edit',
      selection: () => selectionOf(editor).get(),
      commands: this.commands,
      openPanel: (id) => this.openPanel(id),
      closePanel: () => {
        if (this.kind === 'sheet') closeSheetPane(editor);
        else closeEditorPane(editor);
      },
      toast: (message) => showToast(message, editor),
      openLink: (href) => openLink(host, href),
      navigate: (address) => host?.navigate({ page: 'doc', book: host.route.book, ...address }),
      insertText: (text) => this.insertText?.(text) ?? false,
    };
  }

  openPanel(id: string): boolean {
    const panel = this.list.flatMap((extension) => extension.panels ?? []).find((p) => p.id === id);
    if (!panel) return false;
    const editor = this.#instance();
    const pane = { id: panel.id, title: panel.title, render: () => panel.render(this.context()) };
    if (this.kind === 'sheet') openSheetPane(editor, pane);
    else openEditorPane(pane, editor);
    return true;
  }
}

/** The editor's extensions. */
export function extensionsOf(editor: Pick<EditorInstance, 'instances'>): Extensions {
  return instanceOf(editor, Extensions, () => new Extensions(editor));
}

/** The editor's extensions, drawn again when they change. */
export function useExtensions(): readonly Extension[] {
  const extensions = extensionsOf(useEditorInstance());
  return useSyncExternalStore(extensions.subscribe, extensions.get);
}

/** Whether the built-in `name` is the one installed, not replaced by the host. */
export function useBuiltIn(name: BuiltInName): boolean {
  const builtIn = BUILT_INS.find((extension) => extension.name === name);
  return useExtensions().some((extension) => extension === builtIn);
}

/** Whether the built-in `name` is installed in the editor, for code outside React. */
export function isBuiltIn(editor: Pick<EditorInstance, 'instances'>, name: BuiltInName): boolean {
  const builtIn = BUILT_INS.find((extension) => extension.name === name);
  return extensionsOf(editor).list.some((extension) => extension === builtIn);
}

/** The extensions' context menu items for `place`, in the editor. */
export function extensionEntries(
  editor: Pick<EditorInstance, 'instances'>,
  place: MenuPlace,
): { label: string; run: () => void; disabled: boolean }[] {
  const registry = extensionsOf(editor);
  return registry.list.flatMap((extension) =>
    (extension.contextMenu ?? [])
      .filter(({ when }) => when === undefined || when === place || when.includes(place))
      .map(({ command, label }) => {
        const own = extension.commands?.[command];
        const named = own && typeof own !== 'function' ? own.label : undefined;
        const enabled =
          own === undefined ||
          typeof own === 'function' ||
          own.enabled?.(registry.context()) !== false;
        return {
          label: label ?? named ?? command,
          run: () => void registry.commands.run(command),
          disabled: !enabled,
        };
      }),
  );
}
