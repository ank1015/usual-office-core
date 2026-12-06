import { expect, test } from 'vitest';

import { ActionRegistry, formatKey, isBareKey, keyCaps, keyMatches } from './actions.ts';
import type { CanvasSession } from './session.ts';

const run = () => undefined;

function key(init: KeyboardEventInit & { key: string; code?: string }): KeyboardEvent {
  return {
    key: init.key,
    code: init.code ?? '',
    metaKey: !!init.metaKey,
    ctrlKey: !!init.ctrlKey,
    altKey: !!init.altKey,
    shiftKey: !!init.shiftKey,
  } as KeyboardEvent;
}

test('[CANVAS-STAGE-033] Mod is ⌘ on a Mac and Ctrl elsewhere', () => {
  expect(keyMatches('Mod+d', key({ key: 'd', metaKey: true }), true)).toBe(true);
  expect(keyMatches('Mod+d', key({ key: 'd', ctrlKey: true }), true)).toBe(false);
  expect(keyMatches('Mod+d', key({ key: 'd', ctrlKey: true }), false)).toBe(true);
  expect(formatKey('Mod+Shift+KeyH', true)).toBe('⇧⌘H');
  expect(formatKey('Mod+Shift+KeyH', false)).toBe('Ctrl+Shift+H');
  expect(formatKey('mac:Ctrl+Alt+KeyT', true)).toBe('⌃⌥T');
  expect(formatKey('mac:Ctrl+Alt+KeyT', false)).toBeUndefined();
});

test('[CANVAS-STAGE-033] ⌥ keys match by the physical key; Shift+1 by its digit', () => {
  expect(keyMatches('Alt+KeyA', key({ key: 'å', code: 'KeyA', altKey: true }), true)).toBe(true);
  expect(keyMatches('Shift+Digit1', key({ key: '!', code: 'Digit1', shiftKey: true }))).toBe(true);
  expect(keyMatches('Shift+Digit1', key({ key: '1', code: 'Digit1' }))).toBe(false);
  expect(keyMatches('Mod++', key({ key: '+', shiftKey: true, metaKey: true }), true)).toBe(true);
  expect(keyMatches('v', key({ key: 'V', shiftKey: true }))).toBe(false);
  expect(isBareKey('v')).toBe(true);
  expect(isBareKey('Mod+v')).toBe(false);
});

test('[CANVAS-STAGE-002] menus are in order with lines between sections, submenus gathered', () => {
  const registry = new ActionRegistry();
  registry.register(
    { id: 'a', label: 'A', menu: 'arrange', section: 'x', order: 1, run },
    { id: 'c', label: 'C', menu: 'arrange', section: 'y', order: 3, submenu: 'Distribute', run },
    { id: 'b', label: 'B', menu: 'arrange', section: 'x', order: 2, run },
    { id: 'd', label: 'D', menu: 'arrange', section: 'y', order: 4, submenu: 'Distribute', run },
  );
  const session = { viewing: false } as CanvasSession;
  const entries = registry.menu('arrange', { session, source: 'menu' });
  expect(
    entries.map((e) => (e.kind === 'item' ? e.item.label : e.kind === 'submenu' ? e.label : '|')),
  ).toEqual(['A', 'B', '|', 'Distribute']);
  const sub = entries[3];
  expect(sub?.kind === 'submenu' && sub.items.length).toBe(2);
});

test('[CANVAS-STAGE-001] an editing command is off in Viewing', () => {
  const registry = new ActionRegistry();
  registry.register({ id: 'x', label: 'X', edits: true, run: () => undefined });
  const action = registry.get('x');
  if (!action) throw new Error('registered');
  expect(
    registry.enabled(action, { session: { viewing: true } as CanvasSession, source: 'key' }),
  ).toBe(false);
});

test('[CANVAS-STAGE-033] of two commands on one key, the one that can run wins', () => {
  const registry = new ActionRegistry();
  let frames = false;
  registry.register(
    { id: 'elements', label: 'E', keys: ['ArrowLeft'], enabled: () => !frames, run },
    { id: 'frames', label: 'F', keys: ['ArrowLeft'], enabled: () => frames, run },
  );
  const cx = { session: { viewing: false } as CanvasSession, source: 'key' as const };
  const where = { inStage: true, inField: false };
  expect(registry.match(key({ key: 'ArrowLeft' }), where, true, cx)?.id).toBe('elements');
  frames = true;
  expect(registry.match(key({ key: 'ArrowLeft' }), where, true, cx)?.id).toBe('frames');
  // Neither can run: the first still takes the key from the browser.
  registry.register({ id: 'frames', label: 'F', keys: ['ArrowLeft'], enabled: () => false, run });
  frames = true;
  expect(registry.match(key({ key: 'ArrowLeft' }), where, true, cx)?.id).toBe('elements');
  // Bare keys only with the keyboard in the stage.
  expect(registry.match(key({ key: 'ArrowLeft' }), { inStage: false, inField: false })).toBe(
    undefined,
  );
});

test('[CANVAS-STAGE-033] the shortcuts dialog shows key caps', () => {
  expect(keyCaps('Mod+Shift+KeyH', true)).toEqual(['⇧', '⌘', 'H']);
  expect(keyCaps('Mod+Shift+KeyH', false)).toEqual(['Ctrl', 'Shift', 'H']);
  expect(keyCaps('other:Ctrl+h', true)).toBeUndefined();
});
