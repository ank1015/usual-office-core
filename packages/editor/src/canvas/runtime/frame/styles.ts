// Style gestures and the `!important` rescue (CANVAS-EDIT-019). A gesture previews in the live
// document and stores once: at commit it gives the `setStyle` operations that record what it
// wrote; at cancel every touched element gets its `style` bytes back.

import type { FrameOp, GesturePhase } from '../protocol.ts';
import { frameId } from './commit.ts';
import { logicalNames } from './css.ts';
import { idOf, isLocked } from './dom.ts';
import { designRect } from './geometry.ts';
import { holdStill, ownSheets, releaseStill } from './sheets.ts';
import { restyled } from './state.ts';
import { vectorShapes } from './vector.ts';

/** Property to value; `null` or `''` removes it. */
export type StylePatch = Record<string, string | null | undefined>;

interface Entry {
  element: Element & ElementCSSInlineStyle;
  original: string | null;
  originalStyle: CSSStyleDeclaration;
  /** Each written property's value as given, so the operation stores what was asked for. */
  written: Map<string, string | null>;
}

/** Work a gesture carries beside its style writes: text runs it reshaped (CANVAS-EDIT-029). */
export interface GesturePart {
  /** Puts back what it changed; runs before the style bytes come back. */
  cancel(): void;
  /** The operations that record it. */
  ops(): FrameOp[];
}

interface Gesture {
  id: number;
  entries: Map<Element, Entry>;
  parts: Map<string, GesturePart>;
  /** Per-element cached `!important` author-rule matches, valid for the duration of the gesture. */
  rescuedCache: Map<Element, Map<string, boolean>>;
}

let gesture: Gesture | null = null;

/** Hooks other modules fill in: the text editor's pending commit, sent before a gesture. */
export const styleHooks = { flush: (): void => undefined };

const probe = document.createElement('div').style;

/** The longhands a declaration sets, and the logical properties that may name the same sides. */
function longhandsOf(name: string, value: string): string[] {
  probe.cssText = '';
  probe.setProperty(name, value);
  const names: string[] = [];
  for (let i = 0; i < probe.length; i++) names.push(probe.item(i));
  if (names.length === 0) names.push(name);
  return names.concat(names.flatMap((longhand) => logicalNames(longhand)));
}

function rulesMark(rules: CSSRuleList, element: Element, names: readonly string[]): boolean {
  for (const rule of rules) {
    if (rule instanceof CSSStyleRule) {
      let marked = rule.style.getPropertyPriority('all') === 'important';
      for (let i = 0; i < names.length && !marked; i++) {
        marked = rule.style.getPropertyPriority(names[i] ?? '') === 'important';
      }
      if (marked) {
        try {
          if (element.matches(rule.selectorText)) return true;
        } catch {
          // A selector this engine cannot match.
        }
      }
      // Nested rules (CSS nesting) are checked as written.
      if (rule.cssRules.length > 0 && rulesMark(rule.cssRules, element, names)) return true;
      continue;
    }
    if (rule instanceof CSSMediaRule && !matchMedia(rule.media.mediaText).matches) continue;
    let inner: CSSRuleList | null = null;
    try {
      inner =
        rule instanceof CSSImportRule
          ? (rule.styleSheet?.cssRules ?? null)
          : rule instanceof CSSGroupingRule
            ? rule.cssRules
            : null;
    } catch {
      // A cross-origin import.
    }
    if (inner && rulesMark(inner, element, names)) return true;
  }
  return false;
}

/**
 * Whether an author rule matching the element marks the property (or `all`, or a logical
 * equivalent) `!important`. The runtime's own sheets and cross-origin sheets do not count.
 */
export function rescued(element: Element, name: string, value: string): boolean {
  if (!element.isConnected) return false;
  const names = longhandsOf(name, value);
  const activeGesture = gesture;
  let cacheKey = '';
  let elementCache: Map<string, boolean> | undefined;
  if (activeGesture) {
    cacheKey = names.length === 1 ? (names[0] ?? name) : names.join(',');
    elementCache = activeGesture.rescuedCache.get(element);
    const cached = elementCache?.get(cacheKey);
    if (cached !== undefined) return cached;
  }
  const sheets = [...document.styleSheets, ...document.adoptedStyleSheets];
  let matched = false;
  for (const sheet of sheets) {
    if (sheet.disabled || ownSheets.has(sheet)) continue;
    if (sheet.media.mediaText && !matchMedia(sheet.media.mediaText).matches) continue;
    let rules: CSSRuleList | null = null;
    try {
      rules = sheet.cssRules;
    } catch {
      // Cross-origin.
    }
    if (rules && rulesMark(rules, element, names)) {
      matched = true;
      break;
    }
  }
  if (activeGesture) {
    if (!elementCache) {
      elementCache = new Map();
      activeGesture.rescuedCache.set(element, elementCache);
    }
    elementCache.set(cacheKey, matched);
  }
  return matched;
}

function parsed(styleText: string | null): CSSStyleDeclaration {
  const style = document.createElement('div').style;
  style.cssText = styleText ?? '';
  return style;
}

/** Whether `value` serializes as the declaration `original` holds for `name`. */
function sameValue(name: string, value: string, original: CSSStyleDeclaration): boolean {
  const held = original.getPropertyValue(name);
  if (value === held) return true;
  if (!held) return false;
  probe.cssText = '';
  probe.setProperty(name, value);
  return probe.getPropertyValue(name) === held;
}

function entryOf(element: Element & ElementCSSInlineStyle): Entry {
  let entry = gesture?.entries.get(element);
  if (!entry) {
    const original = element.getAttribute('style');
    entry = { element, original, originalStyle: parsed(original), written: new Map() };
    gesture?.entries.set(element, entry);
  }
  return entry;
}

const PAINT = new Set(['fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity']);

/**
 * Writes a patch on the live element: removing cleared properties, and writing others with
 * `!important` when an author rule would win, or with the original priority when the value goes
 * back to the original. On a vector, paint goes on each of its shapes.
 */
export function patch(element: Element, styles: StylePatch): void {
  const target = element as Element & ElementCSSInlineStyle;
  if (!target.style) return;
  const shapes = vectorShapes(element);
  const rest: StylePatch = {};
  const paint: StylePatch = {};
  for (const [name, value] of Object.entries(styles)) {
    if (shapes.length > 0 && PAINT.has(name)) paint[name] = value;
    else rest[name] = value;
  }
  for (const shape of shapes) if (Object.keys(paint).length > 0) write(shape, paint);
  if (Object.keys(rest).length > 0) write(target, rest);
}

function write(element: Element & ElementCSSInlineStyle, styles: StylePatch): void {
  const entry = entryOf(element);
  for (const [name, value] of Object.entries(styles)) entry.written.set(name, value || null);
  writeStyles(element, styles, element, entry.originalStyle);
}

/**
 * Writes styles with the rescue, outside any gesture's record. `matchOn` stands in for a detached
 * element when author rules are matched; `original` gives priorities to keep.
 */
export function writeStyles(
  element: Element & ElementCSSInlineStyle,
  styles: StylePatch,
  matchOn: Element = element,
  original: CSSStyleDeclaration = parsed(element.getAttribute('style')),
): void {
  const style = element.style;
  for (const [name, value] of Object.entries(styles)) {
    if (value === null || value === undefined || value === '') {
      style.removeProperty(name);
      continue;
    }
    // The same value in another form (`#fff` for `rgb(255, 255, 255)`) keeps its priority.
    let priority = sameValue(name, value, original) ? original.getPropertyPriority(name) : '';
    if (!priority && rescued(matchOn, name, value)) priority = 'important';
    style.setProperty(name, value, priority);
  }
  if (element.getAttribute('style') === '') element.removeAttribute('style');
}

/** The gesture's part under `key`, made on first use; null outside a gesture. */
export function gesturePart<T extends GesturePart>(key: string, make: () => T): T | null {
  if (!gesture) return null;
  let part = gesture.parts.get(key) as T | undefined;
  if (!part) {
    part = make();
    gesture.parts.set(key, part);
  }
  return part;
}

/** The `setStyle` operations that record what the gesture wrote. */
function operations(): FrameOp[] {
  const ops: FrameOp[] = [];
  for (const entry of gesture?.entries.values() ?? []) {
    const id = idOf(entry.element);
    if (id === null) continue;
    const original = entry.originalStyle;
    const style = entry.element.style;
    const styles: Record<string, string | null> = {};
    const important: string[] = [];
    for (const [name, given] of entry.written) {
      const value = style.getPropertyValue(name);
      const priority = style.getPropertyPriority(name);
      if (
        value === original.getPropertyValue(name) &&
        priority === original.getPropertyPriority(name)
      )
        continue;
      // The value as given (`#0000ff`), not as the browser serializes it (`rgb(0, 0, 255)`).
      styles[name] = value === '' ? null : (given ?? value);
      if (value !== '' && priority === 'important') important.push(name);
    }
    if (Object.keys(styles).length === 0) continue;
    ops.push({
      type: 'setStyle',
      frame: frameId(),
      element: id,
      styles,
      ...(important.length > 0 ? { important } : {}),
    });
  }
  return ops;
}

/** Flushes a restored position with transitions off, so the next read is where it is. */
function settle(element: Element & ElementCSSInlineStyle): void {
  const text = element.getAttribute('style');
  element.style.setProperty('transition', 'none', 'important');
  designRect(element);
  if (text === null) element.removeAttribute('style');
  else element.setAttribute('style', text);
}

function cancel(): void {
  for (const entry of gesture?.entries.values() ?? []) {
    if (entry.original === null) entry.element.removeAttribute('style');
    else entry.element.setAttribute('style', entry.original);
    settle(entry.element);
  }
}

/** Starts a gesture: pending commits go first, and the still sheet is held. */
export function begin(id: number): void {
  if (gesture?.id === id) return;
  if (gesture) end(true);
  styleHooks.flush();
  gesture = { id, entries: new Map(), parts: new Map(), rescuedCache: new Map() };
  holdStill();
}

/** Ends the gesture: its operations, or none when cancelled. */
export function end(cancelled: boolean): FrameOp[] {
  if (!gesture) return [];
  let ops: FrameOp[] = [];
  try {
    const parts = [...gesture.parts.values()];
    if (cancelled) {
      for (const part of parts.toReversed()) part.cancel();
      cancel();
    } else {
      ops = [...operations(), ...parts.flatMap((part) => part.ops())];
      for (const entry of gesture.entries.values()) restyled.add(entry.element);
    }
  } finally {
    gesture = null;
    releaseStill();
  }
  return ops;
}

/**
 * A one-shot write while another gesture runs (a value typed during a scrub): it stores on its
 * own and the running gesture goes on. Where both touch an element, the running gesture's
 * original takes in what this one stored, so its cancel keeps it.
 */
function applyBeside(id: number, run: () => void): FrameOp[] {
  const outer = gesture;
  if (!outer || outer.id === id) {
    begin(id);
    run();
    return end(false);
  }
  styleHooks.flush();
  const inner: Gesture = { id, entries: new Map(), parts: new Map(), rescuedCache: new Map() };
  gesture = inner;
  try {
    run();
    const ops = [...operations(), ...[...inner.parts.values()].flatMap((part) => part.ops())];
    for (const entry of inner.entries.values()) {
      restyled.add(entry.element);
      const held = outer.entries.get(entry.element);
      if (!held) continue;
      const kept = parsed(held.original);
      const live = entry.element.style;
      for (const name of entry.written.keys()) {
        const value = live.getPropertyValue(name);
        if (value === '') kept.removeProperty(name);
        else kept.setProperty(name, value, live.getPropertyPriority(name));
      }
      held.original = kept.cssText === '' ? null : kept.cssText;
      held.originalStyle = kept;
    }
    return ops;
  } finally {
    gesture = outer;
  }
}

export function active(id: number): boolean {
  return gesture?.id === id;
}

/** Whether an element may be styled: it has an id and is not locked. */
export function editable(element: Element | null): element is Element {
  return element !== null && idOf(element) !== null && !isLocked(element);
}

/**
 * Runs one phase of a gesture: `begin`, `preview` (live only), `apply` (a one-shot preview and
 * commit), `commit` (its operations) or `cancel`. `run` writes the preview.
 */
export function phase(id: number, step: GesturePhase, run: () => void): FrameOp[] | undefined {
  switch (step) {
    case 'read':
      return undefined;
    case 'begin':
      begin(id);
      return undefined;
    case 'preview':
      if (!active(id)) begin(id);
      run();
      return undefined;
    case 'apply':
      return applyBeside(id, run);
    case 'commit':
      if (!active(id)) return [];
      run();
      return end(false);
    case 'cancel':
      if (active(id)) end(true);
      return undefined;
  }
}
