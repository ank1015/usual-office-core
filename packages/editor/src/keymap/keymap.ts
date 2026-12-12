// Which keys run which commands (docs/vision.md, layer 4). Every built-in shortcut is a command:
// each kind of tab lists its own (`KeyCommand`, from its own key table) while it is shown, and
// still matches its keys itself, so its keys keep doing what Office's do where they are pressed.
// What a host (`WorkbookEditor`'s `keymap`) and the extensions (`defineExtension`'s `keys`) say
// is laid over those:
//
// - keys given to a command run it, wherever in the editor they are pressed (`Keymap.keyDown`,
//   on the editor's root before any of its parts): a built-in's command by pressing its own
//   first keys, so it does exactly what they do; any other through `commands.run`;
// - a command the host gives keys to (or none) loses its own, and keys the host frees
//   (`command: null`) or gives to another command no longer run what they did: each kind asks
//   `keymapBlocks(event, id)` before it runs a shortcut, and a blocked one goes to the page as
//   any other key.

import { useSyncExternalStore } from 'react';

import {
  type EditorInstance,
  type EditorKind,
  hostOf,
  instanceOf,
  useEditorInstance,
} from '../host.tsx';
import { deepActiveElement, eventElement } from '../shadow.ts';
import {
  eventChord,
  keyEventInit,
  macPlatform,
  normalChord,
  normalChords,
  physicalChord,
} from './chords.ts';

/**
 * Keys for a command, as a host or an extension gives them: `{ keys: 'Mod+Shift+B', command:
 * 'home.bold' }`. A host's take the place of the command's own keys, and of whatever else had
 * them; `keys: []` leaves the command with none, and `command: null` frees the keys.
 */
export type KeyBinding = {
  /** Chords (`chords.ts`): `Mod+B`, `Alt+Shift+ArrowUp`, `F9`. */
  keys: string | readonly string[] | null;
  /** The command they run (`commands.list()`), or `null`: they do nothing in the editor. */
  command: string | null;
  /** The kinds of tab it is for; every kind when absent. */
  kinds?: readonly EditorKind[] | undefined;
};

/** One of a kind's built-in shortcuts: its command, its name and group in Keyboard Shortcuts,
 * and its own keys on this platform (normal chords). */
export type KeyCommand = {
  id: string;
  label: string;
  group: string;
  keys: readonly string[];
};

/** What a kind of tab gives the keymap while it is shown. */
export type KeyProvider = {
  /** Its built-in shortcuts. The same array while they do not change. */
  commands(): readonly KeyCommand[];
  /** Runs one of its commands itself (a canvas's); else its first keys are pressed. */
  run?: ((id: string) => boolean) | undefined;
};

/** What the host's and the extensions' bindings come to, for one kind of tab. */
export class KeyRules {
  /** Keys given to a command, or freed (`null`). */
  readonly #chords = new Map<string, string | null>();
  /** Commands whose own keys the host replaced, with the keys it gave them. */
  readonly #replaced = new Map<string, string[]>();
  /** Keys an extension gives its commands. */
  readonly #added = new Map<string, string[]>();

  constructor(
    host: readonly KeyBinding[],
    extensions: readonly KeyBinding[],
    kind: EditorKind | undefined,
    mac = macPlatform(),
  ) {
    const applies = (binding: KeyBinding) =>
      !binding.kinds || (kind !== undefined && binding.kinds.includes(kind));
    const ownHost = host.filter(applies);
    for (const { command } of ownHost) if (command !== null) this.#replaced.set(command, []);
    for (const binding of extensions.filter(applies)) {
      if (binding.command === null || this.#replaced.has(binding.command)) continue;
      for (const chord of normalChords(binding.keys, mac)) {
        this.#chords.set(chord, binding.command);
        push(this.#added, binding.command, chord);
      }
    }
    for (const binding of ownHost)
      for (const chord of normalChords(binding.keys, mac)) {
        this.#chords.set(chord, binding.command);
        if (binding.command !== null) push(this.#replaced, binding.command, chord);
      }
  }

  /** The command keys were given (`null`: freed), or `undefined` for a kind's own. */
  given(chord: string | undefined): string | null | undefined {
    return chord === undefined ? undefined : this.#chords.get(chord);
  }

  /** Whether a kind's own shortcut `command`, pressed as `chord`, may no longer run. */
  blocks(command: string, chord: string | undefined): boolean {
    if (this.#replaced.has(command)) return true;
    const given = this.given(chord);
    return given !== undefined && given !== command;
  }

  /** A command's keys now, given its own (`builtIn`). */
  keysOf(command: string, builtIn: readonly string[] = []): string[] {
    const keys = this.#replaced.get(command) ?? [...builtIn, ...(this.#added.get(command) ?? [])];
    const out: string[] = [];
    for (const chord of keys) {
      const given = this.#chords.get(chord);
      if ((given === undefined || given === command) && !out.includes(chord)) out.push(chord);
    }
    return out;
  }

  /** Every command keys were given to. */
  commands(): string[] {
    const out = new Set<string>();
    for (const command of this.#chords.values()) if (command !== null) out.add(command);
    return [...out];
  }
}

function push(map: Map<string, string[]>, key: string, value: string) {
  const list = map.get(key);
  if (list) {
    if (!list.includes(value)) list.push(value);
  } else map.set(key, [value]);
}

const NO_BINDINGS: readonly KeyBinding[] = [];
const NO_COMMANDS: readonly KeyCommand[] = [];

/** The events the keymap presses itself: a kind runs them whatever the rules say. */
const pressed = new WeakSet<Event>();

/** One editor's keymap. */
export class Keymap {
  host: readonly KeyBinding[] = NO_BINDINGS;
  extensions: readonly KeyBinding[] = NO_BINDINGS;
  kind: EditorKind | undefined;
  readonly #providers = new Map<EditorKind, KeyProvider>();
  readonly #listeners = new Set<() => void>();
  #version = 0;
  #rules: KeyRules | undefined;
  /** The keys last pressed in the editor. */
  #lastChord: string | undefined;
  editor: Pick<EditorInstance, 'root' | 'instances'>;
  /** Runs a command that is not a kind's own: the editor's `commands.run`. */
  runCommand: (id: string) => boolean = () => false;

  constructor(editor: Pick<EditorInstance, 'root' | 'instances'>) {
    this.editor = editor;
  }

  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  readonly version = () => this.#version;

  #changed() {
    this.#rules = undefined;
    this.#version++;
    for (const listener of this.#listeners) listener();
  }

  /** What the host and the extensions bind, and the kind of tab shown. */
  update(
    host: readonly KeyBinding[],
    extensions: readonly KeyBinding[],
    kind: EditorKind | undefined,
  ) {
    if (host === this.host && extensions === this.extensions && kind === this.kind) return;
    this.host = host;
    this.extensions = extensions;
    this.kind = kind;
    this.#changed();
  }

  /** A kind's shortcuts, while it is shown; answers how to take them away. */
  provide(kind: EditorKind, provider: KeyProvider): () => void {
    this.#providers.set(kind, provider);
    this.#changed();
    return () => {
      if (this.#providers.get(kind) !== provider) return;
      this.#providers.delete(kind);
      this.#changed();
    };
  }

  rules(): KeyRules {
    this.#rules ??= new KeyRules(this.host, this.extensions, this.kind);
    return this.#rules;
  }

  /** The shown kind's built-in shortcuts. */
  builtIns(): readonly KeyCommand[] {
    return (this.kind && this.#providers.get(this.kind)?.commands()) ?? NO_COMMANDS;
  }

  builtIn(id: string): KeyCommand | undefined {
    return this.builtIns().find((command) => command.id === id);
  }

  /** A command's keys now (normal chords: `Mod+B`). */
  keysOf(id: string): string[] {
    return this.rules().keysOf(id, this.builtIn(id)?.keys);
  }

  /** Whether a kind's shortcut `id` may run for this key press. */
  blocks(event: KeyboardEvent, id: string): boolean {
    if (pressed.has(event)) return false;
    return this.rules().blocks(id, eventChord(event));
  }

  /**
   * Whether what the browser does for the keys last pressed (Bold for ⌘B in an editable
   * element: `beforeinput`'s `formatBold`) is a kind's shortcut `id` that may not run.
   */
  blocksPressed(id: string): boolean {
    return this.rules().blocks(id, this.#lastChord);
  }

  /**
   * A key press in the editor, before its parts see it: keys a host or an extension gave a
   * command run it. Bare keys (no ⌘, Ctrl or Alt) stay with the field typed in.
   */
  readonly keyDown = (event: KeyboardEvent) => {
    if (pressed.has(event) || event.defaultPrevented) return;
    const chord = eventChord(event);
    this.#lastChord = chord;
    const command = this.rules().given(chord);
    if (!command || chord === undefined) return;
    if (fieldKey(chord) && typingIn(eventElement(event))) return;
    event.preventDefault();
    event.stopPropagation();
    this.run(command, eventElement(event));
  };

  /**
   * Runs a command: one of the kind's by the kind (a canvas's), else by pressing its first keys
   * where the keyboard is (`at`, or the editor's focus); any other by `runCommand`.
   */
  run(id: string, at?: Element | null): boolean {
    const provider = this.kind && this.#providers.get(this.kind);
    const own = this.builtIn(id);
    if (own && provider?.run) return provider.run(id);
    const first = own?.keys[0];
    if (first === undefined) return this.runCommand(id);
    const target = at ?? this.#focus();
    if (!target) return false;
    const event = new KeyboardEvent('keydown', keyEventInit(first));
    pressed.add(event);
    target.dispatchEvent(event);
    return event.defaultPrevented;
  }

  /** Where a key pressed in the editor goes: its focus, or its content's. */
  #focus(): Element | null {
    const root = this.editor.root.current;
    if (!root) return null;
    const active = deepActiveElement(root.ownerDocument);
    if (active && root.contains(active)) return active;
    const content = root.querySelector<HTMLElement>(
      '[contenteditable="true"], [role="grid"], [data-editor-focus]',
    );
    content?.focus({ preventScroll: true });
    return content ?? root;
  }

  /**
   * A command's first keys as its controls draw them (`Meta+B`), or `undefined`. `own`: its keys
   * when the kind shown does not list it (a control that draws a document's shortcut).
   */
  shortcutOf(id: string, own?: readonly string[]): string | undefined {
    const first = this.rules().keysOf(id, this.builtIn(id)?.keys ?? own)[0];
    return first === undefined ? undefined : physicalChord(first);
  }

  /** Whether the keymap knows a command: a kind's, or one keys were given to. */
  knows(id: string): boolean {
    return this.builtIn(id) !== undefined || this.rules().keysOf(id).length > 0;
  }
}

/** The editor's keymap. */
export function keymapOf(editor: Pick<EditorInstance, 'root' | 'instances'>): Keymap {
  const keymap = instanceOf(editor, Keymap, () => new Keymap(editor));
  // Made by a part with no root of its own: the editor's is the one to press keys in.
  if (keymap.editor.root !== editor.root && keymap.editor.root.current === null)
    keymap.editor = editor;
  return keymap;
}

/** The editor's keymap, drawn again when it changes. */
export function useKeymap(): Keymap {
  const keymap = keymapOf(useEditorInstance());
  useSyncExternalStore(keymap.subscribe, keymap.version);
  return keymap;
}

/**
 * Whether a kind's shortcut `id` may not run for this key press, in the editor it was pressed
 * in: the host gave the command other keys, or gave these keys to something else.
 */
export function keymapBlocks(event: KeyboardEvent, id: string): boolean {
  // Outside a page (a test's events) there is no editor to ask.
  if (pressed.has(event) || typeof Element === 'undefined') return false;
  const host = hostOf(eventElement(event));
  return host ? keymapOf(host).blocks(event, id) : false;
}

/** Keys a text field has for itself: without ⌘, Ctrl or Alt, and not a function key. */
export function fieldKey(chord: string): boolean {
  return !/(^|\+)(Mod|Ctrl|Meta|Alt)\+/.test(chord) && !/(^|\+)F\d+$/.test(chord);
}

/** Whether a text field has the keyboard: bare keys type there. */
function typingIn(element: Element | null): boolean {
  if (!element) return false;
  if (element instanceof HTMLElement && element.isContentEditable) return true;
  return element.matches(
    'input:not([type=checkbox]):not([type=radio]):not([type=button]), textarea, select',
  );
}

export { normalChord, normalChords };
