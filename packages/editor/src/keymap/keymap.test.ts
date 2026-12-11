import { describe, expect, test } from 'vitest';

import { documentKeyCommands } from '../editor/shortcuts.ts';
import { defineExtension } from '../extensions/extension.ts';
import { slidesKeyCommands } from '../slides/shortcuts.ts';
import {
  eventChord,
  keyEventInit,
  normalChord,
  normalChords,
  physicalChord,
  sheetChord,
} from './chords.ts';
import { fieldKey, Keymap, type KeyBinding, KeyRules } from './keymap.ts';

/** A key press as a browser gives it. */
const press = (init: Partial<KeyboardEvent>) =>
  ({
    key: '',
    code: '',
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    isComposing: false,
    ...init,
  }) as KeyboardEvent;

/** An editor with no page. */
const editor = () => ({ root: { current: null }, instances: new Map<object, unknown>() });

const run = () => {};

const MAC = true;
const PC = false;

describe('chords', () => {
  test('one form for every way of writing a chord', () => {
    for (const text of ['Mod+B', 'mod+b', 'Cmd+B', 'Meta+KeyB', ' Mod + b '])
      expect(normalChord(text, MAC)).toBe('Mod+B');
    expect(normalChord('Ctrl+B', PC)).toBe('Mod+B');
    expect(normalChord('Ctrl+B', MAC)).toBe('Ctrl+B');
    expect(normalChord('Shift+Alt+Mod+ArrowUp', MAC)).toBe('Mod+Alt+Shift+ArrowUp');
    expect(normalChord('Option+Up', MAC)).toBe('Alt+ArrowUp');
    expect(normalChord('Control+Shift+.', PC)).toBe('Mod+Shift+Period');
    expect(normalChord('mod+shift+>', PC)).toBe('Mod+Shift+Period');
    expect(normalChord('Mod+%', PC)).toBe('Mod+Shift+5');
    expect(normalChord('Mod++', PC)).toBe('Mod+Shift+Equal');
    expect(normalChord('f9', PC)).toBe('F9');
    expect(normalChord('Esc', PC)).toBe('Escape');
    expect(normalChord('Ctrl+Alt', MAC)).toBe('Ctrl+Alt');
  });

  test('a chord that names no key is none', () => {
    for (const text of ['', 'Mod', 'Mod+', 'Mod+Nope', 'Mod+≠', 'B+C'])
      expect(normalChord(text)).toBeUndefined();
    expect(normalChords(['Mod+B', 'Cmd+b', 'Mod+?'], MAC)).toEqual(['Mod+B', 'Mod+Shift+Slash']);
    expect(normalChords(null)).toEqual([]);
  });

  test('a key press is the chord of the physical key', () => {
    expect(eventChord(press({ key: 'b', code: 'KeyB', metaKey: true }), MAC)).toBe('Mod+B');
    expect(eventChord(press({ key: 'b', code: 'KeyB', ctrlKey: true }), MAC)).toBe('Ctrl+B');
    expect(eventChord(press({ key: 'b', code: 'KeyB', ctrlKey: true }), PC)).toBe('Mod+B');
    // Option changes the character, not the key.
    expect(eventChord(press({ key: 'µ', code: 'KeyM', metaKey: true, altKey: true }), MAC)).toBe(
      'Mod+Alt+M',
    );
    expect(eventChord(press({ key: '>', code: 'Period', ctrlKey: true, shiftKey: true }), PC)).toBe(
      'Mod+Shift+Period',
    );
    expect(
      eventChord(press({ key: 'Alt', code: 'AltLeft', ctrlKey: true, altKey: true }), MAC),
    ).toBe('Ctrl+Alt');
    expect(
      eventChord(press({ key: 'Shift', code: 'ShiftLeft', shiftKey: true }), MAC),
    ).toBeUndefined();
    expect(eventChord(press({ key: 'b', code: 'KeyB', isComposing: true }), MAC)).toBeUndefined();
  });

  test('a chord pressed is the chord again', () => {
    for (const chord of ['Mod+B', 'Mod+Shift+Period', 'Alt+ArrowDown', 'F9', 'Mod+Shift+5'])
      for (const mac of [MAC, PC]) {
        const init = keyEventInit(chord, mac);
        expect(eventChord(press(init), mac)).toBe(chord);
      }
    expect(keyEventInit('Mod+Shift+Period', PC)).toMatchObject({
      key: '>',
      code: 'Period',
      ctrlKey: true,
    });
    expect(keyEventInit('Mod+B', MAC)).toMatchObject({ key: 'b', code: 'KeyB', metaKey: true });
  });

  test('chords are drawn as each editor writes keys', () => {
    expect(physicalChord('Mod+Shift+B', MAC)).toBe('Meta+Shift+B');
    expect(physicalChord('Mod+Alt+Shift+H', PC)).toBe('Ctrl+Alt+Shift+H');
    expect(sheetChord('Mod+Shift+Period', PC)).toBe('mod+shift+.');
    expect(sheetChord('Alt+ArrowDown', PC)).toBe('alt+arrowdown');
    expect(sheetChord('Ctrl+B', MAC)).toBe('Ctrl+B');
  });

  test('keys a text field keeps for itself', () => {
    expect(fieldKey('B')).toBe(true);
    expect(fieldKey('Shift+Enter')).toBe(true);
    expect(fieldKey('F2')).toBe(false);
    expect(fieldKey('Mod+B')).toBe(false);
    expect(fieldKey('Alt+Shift+ArrowUp')).toBe(false);
  });
});

describe('rules', () => {
  const extension: KeyBinding[] = [{ keys: 'Mod+Alt+J', command: 'acme.stamp' }];

  test('a command the host gives keys loses its own, wherever they were', () => {
    const rules = new KeyRules([{ keys: 'Mod+Shift+B', command: 'home.bold' }], [], 'doc', PC);
    expect(rules.given('Mod+Shift+B')).toBe('home.bold');
    expect(rules.keysOf('home.bold', ['Mod+B'])).toEqual(['Mod+Shift+B']);
    expect(rules.blocks('home.bold', 'Mod+B')).toBe(true);
    // Other commands keep theirs.
    expect(rules.blocks('home.italic', 'Mod+I')).toBe(false);
    expect(rules.keysOf('home.italic', ['Mod+I'])).toEqual(['Mod+I']);
  });

  test('keys given to one command are taken from the one that had them', () => {
    const rules = new KeyRules([{ keys: 'Mod+I', command: 'home.bold' }], [], 'doc', PC);
    expect(rules.blocks('home.italic', 'Mod+I')).toBe(true);
    expect(rules.keysOf('home.italic', ['Mod+I'])).toEqual([]);
    expect(rules.keysOf('home.bold', ['Mod+B'])).toEqual(['Mod+I']);
  });

  test('freed keys and a command with none do nothing', () => {
    const rules = new KeyRules(
      [
        { keys: 'Mod+K', command: null },
        { keys: [], command: 'home.underline' },
      ],
      [],
      undefined,
      PC,
    );
    expect(rules.given('Mod+K')).toBeNull();
    expect(rules.blocks('insert.link', 'Mod+K')).toBe(true);
    expect(rules.keysOf('insert.link', ['Mod+K'])).toEqual([]);
    expect(rules.blocks('home.underline', 'Mod+U')).toBe(true);
    expect(rules.keysOf('home.underline', ['Mod+U'])).toEqual([]);
    expect(rules.commands()).toEqual([]);
  });

  test('a binding for some kinds is only theirs', () => {
    const host: KeyBinding[] = [{ keys: 'Mod+Shift+B', command: 'home.bold', kinds: ['sheet'] }];
    expect(new KeyRules(host, [], 'sheet', PC).blocks('home.bold', 'Mod+B')).toBe(true);
    expect(new KeyRules(host, [], 'doc', PC).blocks('home.bold', 'Mod+B')).toBe(false);
    expect(new KeyRules(host, [], undefined, PC).given('Mod+Shift+B')).toBeUndefined();
  });

  test("an extension's keys are its command's unless the host says otherwise", () => {
    const rules = new KeyRules([], extension, 'doc', MAC);
    expect(rules.given('Mod+Alt+J')).toBe('acme.stamp');
    expect(rules.keysOf('acme.stamp')).toEqual(['Mod+Alt+J']);
    expect(rules.commands()).toEqual(['acme.stamp']);
    const moved = new KeyRules([{ keys: 'F8', command: 'acme.stamp' }], extension, 'doc', MAC);
    expect(moved.given('Mod+Alt+J')).toBeUndefined();
    expect(moved.keysOf('acme.stamp')).toEqual(['F8']);
    const taken = new KeyRules(
      [{ keys: 'Mod+Alt+J', command: 'home.bold' }],
      extension,
      'doc',
      MAC,
    );
    expect(taken.keysOf('acme.stamp')).toEqual([]);
  });

  test('a later binding of the same keys wins', () => {
    const rules = new KeyRules(
      [
        { keys: 'Mod+J', command: 'a.one' },
        { keys: 'Mod+J', command: 'a.two' },
      ],
      [],
      'doc',
      PC,
    );
    expect(rules.given('Mod+J')).toBe('a.two');
    expect(rules.keysOf('a.one')).toEqual([]);
  });
});

describe('a keymap', () => {
  test("lists the shown kind's commands with the keys they have now", () => {
    const keymap = new Keymap(editor());
    keymap.update([{ keys: 'Mod+Shift+B', command: 'home.bold' }], [], 'slides');
    const stop = keymap.provide('slides', { commands: slidesKeyCommands });
    expect(keymap.builtIn('home.bold')?.label).toBe('Bold');
    expect(keymap.keysOf('home.bold')).toEqual(['Mod+Shift+B']);
    expect(keymap.keysOf('home.italic')).toEqual(['Mod+I']);
    expect(keymap.shortcutOf('home.bold')).toMatch(/^(Meta|Ctrl)\+Shift\+B$/);
    expect(keymap.knows('home.bold')).toBe(true);
    stop();
    expect(keymap.builtIn('home.bold')).toBeUndefined();
    // A control drawing another kind's shortcut gives its own keys.
    expect(keymap.shortcutOf('home.italic', ['Mod+I'])).toMatch(/^(Meta|Ctrl)\+I$/);
  });

  test('runs a kind that runs its own commands, and the rest as commands', () => {
    const keymap = new Keymap(editor());
    const ran: string[] = [];
    keymap.runCommand = (id) => {
      ran.push(`command ${id}`);
      return true;
    };
    keymap.update([], [], 'canvas');
    keymap.provide('canvas', {
      commands: () => [{ id: 'edit.undo', label: 'Undo', group: 'Edit', keys: ['Mod+Z'] }],
      run: (id) => {
        ran.push(`canvas ${id}`);
        return true;
      },
    });
    expect(keymap.run('edit.undo')).toBe(true);
    expect(keymap.run('acme.stamp')).toBe(true);
    expect(ran).toEqual(['canvas edit.undo', 'command acme.stamp']);
  });

  test('tells its listeners when the host changes it, and only then', () => {
    const keymap = new Keymap(editor());
    let told = 0;
    keymap.subscribe(() => told++);
    const host: KeyBinding[] = [];
    const extensions: KeyBinding[] = [];
    keymap.update(host, extensions, 'doc');
    keymap.update(host, extensions, 'doc');
    expect(told).toBe(1);
    keymap.update(host, extensions, 'sheet');
    expect(told).toBe(2);
  });
});

describe('built-in shortcuts as commands', () => {
  test("a document's shortcuts are commands, those of the ribbon's controls by their IDs", () => {
    for (const mac of [MAC, PC]) {
      const commands = documentKeyCommands(mac);
      const ids = commands.map((command) => command.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const id of ids) expect(id).toMatch(/^[a-z]+\.[a-z0-9-]+$/);
      const byId = new Map(commands.map((command) => [command.id, command]));
      expect(byId.get('home.bold')?.keys).toEqual(['Mod+B']);
      expect(byId.get('home.grow-font-size')?.label).toBe('Increase Font Size');
      for (const id of [
        'home.undo',
        'home.find',
        'insert.link',
        'insert.new-comment',
        'references.insert-footnote',
        'review.track-changes',
        'view.100',
        'help.keyboard-shortcuts',
      ])
        expect(byId.has(id), id).toBe(true);
    }
    // The keys of a command's scopes are one command's: Tab is a list level and the next cell.
    expect(documentKeyCommands(PC).find((c) => c.id === 'navigation.cancel')?.keys).toEqual([
      'Escape',
    ]);
  });

  test("a sheet's shortcuts are commands, Excel's keys as chords", async () => {
    const { sheetKeyCommands } = await import('../sheet/shortcuts.ts');
    const commands = sheetKeyCommands(PC);
    const ids = commands.map((command) => command.id);
    expect(new Set(ids).size).toBe(ids.length);
    const byId = new Map(commands.map((command) => [command.id, command]));
    expect(byId.get('home.bold')?.keys).toEqual(['Mod+B']);
    // `mod+shift+>` and `mod+shift+.` are one chord; Option's `≠` is not a key of its own.
    expect(byId.get('home.grow-font-size')?.keys).toEqual(['Mod+Shift+Period']);
    expect(byId.get('home.autosum')?.keys).toEqual(['Alt+Equal', 'Mod+Shift+T']);
    expect(byId.get('home.apply-percentage-format')?.keys).toEqual(['Mod+Shift+5']);
    expect(byId.get('insert.toggle-checkboxes')?.keys).toEqual(['Space']);
  });

  test("a presentation's shortcuts are commands", () => {
    const ids = slidesKeyCommands(PC).map((command) => command.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(slidesKeyCommands(PC).find((c) => c.id === 'home.redo')?.keys).toEqual([
      'Mod+Y',
      'Mod+Shift+Z',
    ]);
  });

  test("an extension's keys name its commands and keys", () => {
    expect(() =>
      defineExtension({
        name: 'a.b',
        commands: { 'a.run': run },
        keys: [{ keys: 'Mod+J', command: 'a.run' }],
      }),
    ).not.toThrow();
    expect(() =>
      defineExtension({
        name: 'a.b',
        commands: { 'a.run': run },
        keys: [{ keys: 'Mod+J', command: 'a.other' }],
      }),
    ).toThrow(/no command "a.other"/);
    expect(() =>
      defineExtension({
        name: 'a.b',
        commands: { 'a.run': run },
        keys: [{ keys: 'Mod+Nope', command: 'a.run' }],
      }),
    ).toThrow(/names no key/);
  });
});
