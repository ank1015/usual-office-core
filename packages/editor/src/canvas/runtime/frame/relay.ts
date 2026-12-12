// Keys and wheels inside a frame (CANVAS-EDIT-007): relayed over the port so canvas shortcuts work
// while the frame has focus. Fields are read through getters pinned before any design script.

import type { Modifiers } from '../protocol.ts';
import { CANVAS_MOD_CHORDS, chordOf, isAppChord } from '../keys.ts';
import { bleed } from './bleed.ts';
import {
  apply,
  connected,
  elementMatches,
  emit,
  getter,
  isTrusted,
  keyGetters,
  prevent,
  readDefaultPrevented,
  readEditable,
  readNodeType,
  readTarget,
  readType,
} from './channel.ts';
import { editing } from './state.ts';

/** Hooks the text editor fills in (edit.ts): flushing a pending commit, ending editing. */
export const relayHooks = {
  flush: (): void => undefined,
  escape: (): boolean => false,
};

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);

/**
 * While an HTML tab's page is interacted with (HTML-VIEW-002), its keys and wheels are its own:
 * only Escape is relayed, to go back to Edit.
 */
let interacting = false;
export function setInteracting(on: boolean): void {
  interacting = on;
}

export function readKey(event: KeyboardEvent) {
  return {
    key: String(apply(keyGetters.key, event, [])),
    code: String(apply(keyGetters.code, event, [])),
    shift: Boolean(apply(keyGetters.shiftKey, event, [])),
    alt: Boolean(apply(keyGetters.altKey, event, [])),
    ctrl: Boolean(apply(keyGetters.ctrlKey, event, [])),
    meta: Boolean(apply(keyGetters.metaKey, event, [])),
    repeat: Boolean(apply(keyGetters.repeat, event, [])),
    composing: Boolean(apply(keyGetters.isComposing, event, [])),
  };
}

/** A design's own field, or contenteditable the runtime did not set. */
function inField(event: Event): boolean {
  const target = apply(readTarget, event, []) as EventTarget | null;
  if (!target || apply(readNodeType, target, []) !== 1) return false;
  if (apply(elementMatches, target, ['input, textarea, select'])) return true;
  return target instanceof HTMLElement && Boolean(apply(readEditable, target, []));
}

function onKey(event: KeyboardEvent): void {
  if (!connected() || !isTrusted(event)) return;
  const up = apply(readType, event, []) === 'keyup';
  const k = readKey(event);
  // A key that belongs to an input method's composition is the IME's: Escape cancels the
  // composition, Enter accepts it, and nothing is relayed.
  if (k.composing || k.key === 'Process') return;
  if (interacting) {
    if (k.key === 'Escape' && !up && !inField(event)) emit({ type: 'uo:esc' });
    return;
  }
  const mod = IS_MAC ? k.meta : k.ctrl;
  if (k.key === 'Escape') {
    // Escape is never relayed as a key: it ends text editing, or else it is `uo:esc`.
    if (up) return;
    if (editing) {
      relayHooks.escape();
      return;
    }
    if (!inField(event)) emit({ type: 'uo:esc' });
    return;
  }
  const app = isAppChord(k.key, k.code, mod, k.shift, k.alt);
  if (app) {
    // The app is about to act: the text typed last goes first, down the same port.
    if (!up) relayHooks.flush();
  } else {
    if (editing || inField(event)) return;
    if (mod && !k.shift && !k.alt && /^[cx]$/i.test(chordOf(k.key, k.code, false, false))) return;
    if (k.key === 'Backspace' || k.key === 'Delete') return;
    if (!up && k.key === ' ' && !mod) prevent(event);
    if (!up && mod && CANVAS_MOD_CHORDS.has(chordOf(k.key, k.code, k.shift, k.alt))) prevent(event);
  }
  const modifiers: Modifiers = { shift: k.shift, alt: k.alt, ctrl: k.ctrl, meta: k.meta };
  emit({
    type: 'uo:key',
    key: k.key,
    code: k.code,
    modifiers,
    ...(up ? { up: true } : {}),
    ...(k.repeat ? { repeat: true } : {}),
  });
}

const readDeltaX = getter(WheelEvent.prototype, 'deltaX');
const readDeltaY = getter(WheelEvent.prototype, 'deltaY');
const readDeltaMode = getter(WheelEvent.prototype, 'deltaMode');
const readClientX = getter(MouseEvent.prototype, 'clientX');
const readClientY = getter(MouseEvent.prototype, 'clientY');
const readCtrl = getter(MouseEvent.prototype, 'ctrlKey');
const readMeta = getter(MouseEvent.prototype, 'metaKey');
const readShift = getter(MouseEvent.prototype, 'shiftKey');
const readAlt = getter(MouseEvent.prototype, 'altKey');
const composedPath = Event.prototype.composedPath as (this: Event) => EventTarget[];
const computed = window.getComputedStyle;

function wheelPx(delta: number, mode: number, page: number): number {
  return mode === 1 ? delta * 16 : mode === 2 ? delta * page : delta;
}

/** How far a box can still scroll one way. A reversed box counts from its far end. */
function scrollRoom(element: Element, cs: CSSStyleDeclaration, dx: number, dy: number): number {
  const flex = cs.display === 'flex' || cs.display === 'inline-flex';
  const vertical = dy !== 0;
  const range = vertical
    ? element.scrollHeight - element.clientHeight
    : element.scrollWidth - element.clientWidth;
  const reversed = vertical
    ? flex && cs.flexDirection === 'column-reverse'
    : (cs.direction === 'rtl') !== (flex && cs.flexDirection === 'row-reverse');
  const offset = vertical ? element.scrollTop : element.scrollLeft;
  const before = reversed ? range + offset : offset;
  return (vertical ? dy : dx) < 0 ? before : range - before;
}

/** Whether a box on the wheel's path can still scroll that way. */
function scrolls(event: WheelEvent, dx: number, dy: number): boolean {
  const root = document.scrollingElement ?? document.documentElement;
  const path = apply(composedPath, event, []);
  for (const target of path) {
    if (!(target instanceof Element)) continue;
    const cs = apply(computed, window, [target]) as CSSStyleDeclaration;
    const overflow = dy ? cs.overflowY : cs.overflowX;
    const isRoot = target === root;
    if (
      isRoot
        ? overflow === 'hidden' || overflow === 'clip'
        : !/^(auto|scroll|overlay)$/.test(overflow)
    )
      continue;
    if (scrollRoom(target, cs, dx, dy) >= 1) return true;
  }
  return false;
}

function onWheel(event: WheelEvent): void {
  if (!connected() || !isTrusted(event) || interacting) return;
  const ctrl = Boolean(apply(readCtrl, event, []));
  const meta = Boolean(apply(readMeta, event, []));
  const shift = Boolean(apply(readShift, event, []));
  let dx = Number(apply(readDeltaX, event, []));
  let dy = Number(apply(readDeltaY, event, []));
  if (!ctrl && !meta) {
    if (!editing || apply(readDefaultPrevented, event, [])) return;
    if (shift && !dx) {
      dx = dy;
      dy = 0;
    }
    if ((dy && scrolls(event, 0, dy)) || (dx && scrolls(event, dx, 0))) return;
  }
  prevent(event);
  const mode = Number(apply(readDeltaMode, event, []));
  emit({
    type: 'uo:wheel',
    dx: wheelPx(dx, mode, innerWidth),
    dy: wheelPx(dy, mode, innerHeight),
    x: Number(apply(readClientX, event, [])) - bleed,
    y: Number(apply(readClientY, event, [])) - bleed,
    modifiers: { shift, alt: Boolean(apply(readAlt, event, [])), ctrl, meta },
  });
}

function held(event: WheelEvent): boolean {
  return Boolean(apply(readCtrl, event, []) || apply(readMeta, event, []));
}

export function installRelay(): void {
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKey, true);
  // Cmd and Ctrl wheels in the capture phase, ahead of any design script; plain wheels while
  // text is edited once the design has had them, unless a box can still scroll that way.
  window.addEventListener('wheel', (e) => (held(e) ? onWheel(e) : undefined), {
    capture: true,
    passive: false,
  });
  window.addEventListener('wheel', (e) => (held(e) ? undefined : onWheel(e)), { passive: false });
}
