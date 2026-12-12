// The canvas's commands (CANVAS-STAGE-002, -031, -033): one registry that the menubar, the
// context menus, the search box and the Keyboard Shortcuts dialog read, and the stage's key
// handler matches. Every builder registers its commands here. See README.md.
import { normalChords } from '../keymap/chords.ts';
import { type KeyCommand, keymapBlocks, keymapOf } from '../keymap/keymap.ts';
import type { CanvasSession } from './session.ts';

/** The menubar's menus (CANVAS-STAGE-002). File opens the File view and holds no items. */
export type MenuId = 'edit' | 'view' | 'insert' | 'object' | 'text' | 'arrange' | 'help';
export const MENUS: readonly { id: MenuId | 'file'; label: string; letter: string }[] = [
  { id: 'file', label: 'File', letter: 'F' },
  { id: 'edit', label: 'Edit', letter: 'E' },
  { id: 'view', label: 'View', letter: 'V' },
  { id: 'insert', label: 'Insert', letter: 'I' },
  { id: 'object', label: 'Object', letter: 'O' },
  { id: 'text', label: 'Text', letter: 'T' },
  { id: 'arrange', label: 'Arrange', letter: 'A' },
  { id: 'help', label: 'Help', letter: 'H' },
];

/** Where a command was run from. */
/**
 * One item of a context menu: a command's id ('?id' shows it only while it is enabled), or a
 * submenu of commands under a label.
 */
export type ContextItem = string | { readonly label: string; readonly ids: readonly string[] };

export type ActionSource = 'menu' | 'key' | 'search' | 'context' | 'button';

export type ActionContext = {
  session: CanvasSession;
  source: ActionSource;
  /** For a context menu: the design point it was opened at, on the shown page. */
  point?: { x: number; y: number } | undefined;
  /** For a context menu on a frame or a page row: what it was opened on. */
  target?: { frame?: string | undefined; page?: string | undefined } | undefined;
  /** The key event that ran it. */
  event?: KeyboardEvent | undefined;
};

export type CanvasAction = {
  /** Unique: `<area>.<name>`, such as `arrange.alignLeft`. */
  id: string;
  /** The label in menus and the search box; a function for labels that count ("Delete 3 Frames"). */
  label: string | ((cx: ActionContext) => string);
  /** The menu it is in. */
  menu?: MenuId | undefined;
  /**
   * Its section in the menu: items are sorted by `order`, and a line is drawn between items of
   * different sections.
   */
  section?: string | undefined;
  /** Its place in the menu, lower first. */
  order?: number | undefined;
  /** A submenu it is in, by label ("Distribute"); its order is that of its first item. */
  submenu?: string | undefined;
  /** CANVAS-STAGE-033's group in the Keyboard Shortcuts dialog and the search box. */
  group?: string | undefined;
  /**
   * Its shortcuts, first shown. `Mod` is ⌘ on a Mac and Ctrl elsewhere; `Alt` is ⌥; the last
   * part is a `KeyboardEvent.key` (`d`, `=`, `ArrowLeft`, `Escape`) or, for physical keys, a
   * `KeyboardEvent.code` (`KeyA`, `Digit1`, `Quote`, `BracketLeft`). A `mac:` or `other:` prefix
   * limits it to that platform. Examples: `Mod+D`, `Shift+Digit1`, `Alt+KeyA`, `mac:Ctrl+Alt+KeyH`.
   */
  keys?: readonly string[] | undefined;
  /** Other words the search box finds it by. */
  keywords?: readonly string[] | undefined;
  /** It applies a batch: shown off in Viewing (CANVAS-STAGE-001). */
  edits?: boolean | undefined;
  /** Shown off when false. */
  enabled?: ((cx: ActionContext) => boolean) | undefined;
  /** A toggle: shown checked when true. */
  checked?: ((cx: ActionContext) => boolean) | undefined;
  /** Not in menus or the search box when true (keys still work). */
  hidden?: ((cx: ActionContext) => boolean) | undefined;
  /** Keys work while the keyboard is in a field or text editing too (Undo, Escape-less chords). */
  anywhere?: boolean | undefined;
  run: (cx: ActionContext) => void | Promise<void>;
};

// Keys.

export const isMac =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

type ParsedKey = {
  meta: boolean;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  /** `KeyboardEvent.code` to match, for physical keys. */
  code?: string | undefined;
  /** `KeyboardEvent.key` to match, lower case. */
  key?: string | undefined;
};

const CODE =
  /^(Key[A-Z]|Digit[0-9]|Quote|BracketLeft|BracketRight|Slash|Backslash|Period|Comma|Minus|Equal|Semicolon|Backquote)$/;

/** A shortcut for this platform, or `undefined` when it is for the other one. */
export function parseKey(spec: string, mac = isMac): ParsedKey | undefined {
  let text = spec;
  if (text.startsWith('mac:')) {
    if (!mac) return undefined;
    text = text.slice(4);
  } else if (text.startsWith('other:')) {
    if (mac) return undefined;
    text = text.slice(6);
  }
  // The last part may itself be "+" ("Mod++").
  const parts = text.endsWith('++') ? [...text.slice(0, -2).split('+'), '+'] : text.split('+');
  const last = parts.pop() ?? '';
  const parsed: ParsedKey = { meta: false, ctrl: false, alt: false, shift: false };
  for (const part of parts) {
    if (part === 'Mod') {
      if (mac) parsed.meta = true;
      else parsed.ctrl = true;
    } else if (part === 'Ctrl') parsed.ctrl = true;
    else if (part === 'Meta') parsed.meta = true;
    else if (part === 'Alt') parsed.alt = true;
    else if (part === 'Shift') parsed.shift = true;
  }
  if (CODE.test(last)) parsed.code = last;
  else parsed.key = last.length === 1 ? last.toLowerCase() : last;
  return parsed;
}

/** Whether a key event is this shortcut. */
export function keyMatches(spec: string, event: KeyboardEvent, mac = isMac): boolean {
  const key = parseKey(spec, mac);
  if (!key) return false;
  if (event.metaKey !== key.meta || event.ctrlKey !== key.ctrl || event.altKey !== key.alt)
    return false;
  if (key.code !== undefined) return event.code === key.code && event.shiftKey === key.shift;
  const pressed = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (pressed !== key.key) return false;
  // A letter or a named key says whether Shift is held; a symbol is what Shift made.
  const symbol = key.key !== undefined && key.key.length === 1 && !/[a-z0-9]/.test(key.key);
  return symbol || event.shiftKey === key.shift;
}

/** Whether a shortcut is a bare key (no ⌘, Ctrl or ⌥): those work only in the stage. */
export function isBareKey(spec: string, mac = isMac): boolean {
  const key = parseKey(spec, mac);
  return key !== undefined && !key.meta && !key.ctrl && !key.alt;
}

const NAMES: Record<string, string> = {
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Escape: 'Esc',
  Enter: '↩',
  Backspace: '⌫',
  Delete: '⌦',
  PageUp: 'Page Up',
  PageDown: 'Page Down',
  ' ': 'Space',
  Quote: "'",
  BracketLeft: '[',
  BracketRight: ']',
  Slash: '/',
  Backslash: '\\',
  Period: '.',
  Comma: ',',
  Minus: '−',
  Equal: '=',
  Semicolon: ';',
  Backquote: '`',
};

function keyName(key: ParsedKey): string {
  const raw = key.code ?? key.key ?? '';
  if (NAMES[raw]) return NAMES[raw];
  if (/^Key[A-Z]$/.test(raw)) return raw.slice(3);
  if (/^Digit[0-9]$/.test(raw)) return raw.slice(5);
  if (raw === '-') return '−';
  return raw.length === 1 ? raw.toUpperCase() : raw;
}

/** A shortcut as menus show it: "⇧⌘H" on a Mac, "Ctrl+Shift+H" elsewhere. */
export function formatKey(spec: string, mac = isMac): string | undefined {
  const key = parseKey(spec, mac);
  if (!key) return undefined;
  const name = keyName(key);
  if (mac)
    return (
      (key.ctrl ? '⌃' : '') +
      (key.alt ? '⌥' : '') +
      (key.shift ? '⇧' : '') +
      (key.meta ? '⌘' : '') +
      name
    );
  return [key.ctrl && 'Ctrl', key.meta && 'Win', key.alt && 'Alt', key.shift && 'Shift', name]
    .filter(Boolean)
    .join('+');
}

/** A shortcut as key caps, for the Keyboard Shortcuts dialog: ["⇧", "⌘", "H"] or ["Ctrl", "H"]. */
export function keyCaps(spec: string, mac = isMac): string[] | undefined {
  const key = parseKey(spec, mac);
  if (!key) return undefined;
  const caps = mac
    ? [key.ctrl && '⌃', key.alt && '⌥', key.shift && '⇧', key.meta && '⌘']
    : [key.ctrl && 'Ctrl', key.meta && 'Win', key.alt && 'Alt', key.shift && 'Shift'];
  return [...caps.filter((c): c is string => typeof c === 'string'), keyName(key)];
}

/**
 * An action's keys now: its own, or those the host's keymap gives it (`Mod+Shift+H`, which
 * `parseKey` reads too), in the editor `cx` is of.
 */
export function keysNow(action: CanvasAction, cx?: ActionContext): readonly string[] {
  if (cx) {
    const keymap = keymapOf(cx.session.editor);
    if (keymap.builtIn(action.id)) return keymap.keysOf(action.id);
  }
  return action.keys ?? [];
}

/** An action's own keys on this platform as chords (`chords.ts`). */
export function chordsOf(action: CanvasAction, mac = isMac): string[] {
  return normalChords(
    (action.keys ?? []).flatMap((spec) => {
      if (spec.startsWith('mac:')) return mac ? [spec.slice(4)] : [];
      if (spec.startsWith('other:')) return mac ? [] : [spec.slice(6)];
      return [spec];
    }),
    mac,
  );
}

/** The first shortcut of an action for this platform, formatted: as the keymap of `cx`'s
 * editor has it, when given. */
export function shortcutOf(
  action: CanvasAction,
  mac = isMac,
  cx?: ActionContext,
): string | undefined {
  for (const spec of keysNow(action, cx)) {
    const text = formatKey(spec, mac);
    if (text !== undefined) return text;
  }
  return undefined;
}

// The registry.

export type MenuItem = {
  action: CanvasAction;
  label: string;
  shortcut: string | undefined;
  enabled: boolean;
  checked: boolean | undefined;
};
export type MenuEntry =
  | { kind: 'item'; item: MenuItem }
  | { kind: 'submenu'; label: string; items: MenuEntry[] }
  | { kind: 'separator' };

export class ActionRegistry {
  #actions = new Map<string, CanvasAction>();
  #listeners = new Set<() => void>();
  #version = 0;

  /** Adds commands; returns the function that takes them away again. A later id replaces. */
  register(...actions: CanvasAction[]): () => void {
    for (const action of actions) this.#actions.set(action.id, action);
    this.#changed();
    return () => {
      for (const action of actions)
        if (this.#actions.get(action.id) === action) this.#actions.delete(action.id);
      this.#changed();
    };
  }

  #changed() {
    this.#version += 1;
    for (const listener of this.#listeners) listener();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  version = (): number => this.#version;

  get(id: string): CanvasAction | undefined {
    return this.#actions.get(id);
  }

  all(): CanvasAction[] {
    return [...this.#actions.values()];
  }

  label(action: CanvasAction, cx: ActionContext): string {
    return typeof action.label === 'function' ? action.label(cx) : action.label;
  }

  /** Whether it can run now: not an edit in Viewing, and its own `enabled`. */
  enabled(action: CanvasAction, cx: ActionContext): boolean {
    if (action.edits && cx.session.viewing) return false;
    if (offInPage(action, cx)) return false;
    return action.enabled?.(cx) ?? true;
  }

  item(action: CanvasAction, cx: ActionContext, mac = isMac): MenuItem {
    return {
      action,
      label: this.label(action, cx),
      shortcut: shortcutOf(action, mac, cx),
      enabled: this.enabled(action, cx),
      checked: action.checked?.(cx),
    };
  }

  /** A menu's entries in order, with lines between sections and submenus gathered. */
  menu(menu: MenuId, cx: ActionContext, mac = isMac): MenuEntry[] {
    const actions = this.all()
      .filter((a) => a.menu === menu && !a.hidden?.(cx) && !offInPage(a, cx))
      .map((a, i) => ({ a, i }))
      .toSorted((x, y) => (x.a.order ?? 0) - (y.a.order ?? 0) || x.i - y.i)
      .map(({ a }) => a);
    const entries: MenuEntry[] = [];
    let section: string | undefined;
    const submenus = new Map<string, MenuEntry[]>();
    for (const action of actions) {
      if (entries.length > 0 && action.section !== section) {
        const lastEntry = entries.at(-1);
        if (lastEntry?.kind !== 'separator') entries.push({ kind: 'separator' });
      }
      section = action.section;
      const entry: MenuEntry = { kind: 'item', item: this.item(action, cx, mac) };
      if (action.submenu === undefined) {
        entries.push(entry);
        continue;
      }
      const items = submenus.get(action.submenu);
      if (items) items.push(entry);
      else {
        const created = [entry];
        submenus.set(action.submenu, created);
        entries.push({ kind: 'submenu', label: action.submenu, items: created });
      }
    }
    return entries;
  }

  /**
   * The command a key event runs, or `undefined`. Bare keys only match with the keyboard in the
   * stage (`inStage`); others also in fields when the action says `anywhere`.
   */
  match(
    event: KeyboardEvent,
    where: { inStage: boolean; inField: boolean },
    mac = isMac,
    cx?: ActionContext,
  ): CanvasAction | undefined {
    // Of several commands on the same keys (a frame's nudge and an element's), the first that
    // can run now wins; else the first, so its keys are still taken from the browser.
    let first: CanvasAction | undefined;
    for (const action of this.#actions.values()) {
      for (const spec of action.keys ?? []) {
        if (!keyMatches(spec, event, mac)) continue;
        // Keys a host gave elsewhere, or a command it gave other keys.
        if (
          cx ? keymapOf(cx.session.editor).blocks(event, action.id) : keymapBlocks(event, action.id)
        )
          break;
        if (where.inField && !action.anywhere) continue;
        if (isBareKey(spec, mac) && !where.inStage) continue;
        if (!cx || this.enabled(action, cx)) return action;
        first ??= action;
        break;
      }
    }
    return first;
  }

  /** Runs a command when it is enabled. Returns whether it ran. */
  run(id: string | CanvasAction, cx: ActionContext): boolean {
    const action = typeof id === 'string' ? this.get(id) : id;
    if (!action || !this.enabled(action, cx)) return false;
    void action.run(cx);
    return true;
  }
}

/**
 * Commands an HTML tab's page has no use for (HTML-VIEW-003): frames, pages, guides, the
 * stage's camera and the prototype. In a page they are hidden and do nothing.
 */
const PAGE_OFF =
  /^(tool\.(hand|frame|ellipse|pen)|insert\.(newFrame|storybook|import)|view\.(zoomToFit|zoomToSelection|nextFrame|previousFrame|nextFrameInPlace|previousFrameInPlace|nextPage|previousPage|pixelGrid|outlines|left)|arrange\.moveToPage|frame\.|page\.|prototype\.|component\.)/;
/** Commands only an HTML tab's page has. */
const PAGE_ONLY = /^tool\.interact$/;

export function offInPage(action: CanvasAction, cx: ActionContext): boolean {
  return cx.session.page ? PAGE_OFF.test(action.id) : PAGE_ONLY.test(action.id);
}

// Shared by every editor on the page: the commands, run with each editor's own session (`cx`).
/** The canvas editor's commands. Every part registers its own at load (`register.ts`). */
export const actions = new ActionRegistry();

/**
 * A canvas's commands as the keymap lists them, in `session`'s editor: every action, with its
 * own keys on this platform. Made again when the actions change.
 */
export function canvasKeyCommands(session: CanvasSession): readonly KeyCommand[] {
  const version = actions.version();
  const kept = madeCommands.get(session);
  if (kept?.version === version) return kept.list;
  const cx: ActionContext = { session, source: 'menu' };
  const list = actions
    .all()
    .filter((action) => !offInPage(action, cx))
    .map((action) => ({
      id: action.id,
      label: actions.label(action, cx),
      group: action.group ?? MENUS.find((menu) => menu.id === action.menu)?.label ?? 'Canvas',
      keys: chordsOf(action),
    }));
  madeCommands.set(session, { version, list });
  return list;
}

const madeCommands = new WeakMap<CanvasSession, { version: number; list: KeyCommand[] }>();
