// Text editing (CANVAS-EDIT-026 to -030): one element at a time is made contenteditable, its
// edits are committed as `replaceChildren` of it, and formatting goes through the browser's own
// editing commands so its undo covers them. Run styles and the layer-wide rule live here too.

import type {
  Events,
  FormatCommand,
  FrameOp,
  GesturePhase,
  Reply,
  TextField,
} from '../protocol.ts';
import { bleed } from './bleed.ts';
import {
  apply,
  afterMessage,
  beforeGone,
  connected,
  emit,
  isTrusted,
  prevent,
  readTarget,
  stop,
} from './channel.ts';
import { addFlusher, commit, echoed, frameId, joinKey } from './commit.ts';
import { adopted, byId, ID, idOf, isLocked, LOCKED, RT_PREFIX } from './dom.ts';
import { isTextBlock } from './inspect.ts';
import { lastRender, morphHooks, renderAgain, withoutMarks } from './morph.ts';
import { readKey, relayHooks } from './relay.ts';
import { hasOwnText, runDecoration, textNodes } from './runs.ts';
import { syncCursor } from './sheets.ts';
import { setEditing } from './state.ts';
import {
  gesturePart,
  patch,
  styleHooks,
  writeStyles,
  type GesturePart,
  type StylePatch,
} from './styles.ts';
import { clearTimeout, setTimeout } from './timers.ts';

const ACTIVE = 'data-uo-rt-active';
const HOVER = 'data-uo-rt-hover';
const RUN_MARK = 'data-uo-rt-run';
const TEXT = 'data-uo-text';
const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);

const EXEC: Record<FormatCommand, string> = {
  bold: 'bold',
  italic: 'italic',
  underline: 'underline',
  strikethrough: 'strikeThrough',
  ordered: 'insertOrderedList',
  unordered: 'insertUnorderedList',
};
const FORMATS = Object.keys(EXEC) as FormatCommand[];

/** What a run takes from the panel while part of the text is selected (CANVAS-EDIT-029). */
const RUN_PROPERTIES = new Set(['font-family', 'font-size', 'font-weight', 'color']);

/** The text properties a value on the layer clears from its runs (CANVAS-EDIT-029). */
const LAYER_PROPERTIES = new Set([
  'color',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'line-height',
  'letter-spacing',
  'text-transform',
  'text-decoration-line',
  'text-align',
]);

/** The formatting tags a layer-wide value replaces with a `span`. */
const FORMAT_TAGS: Record<string, Set<string>> = {
  'font-weight': new Set(['b', 'strong']),
  'font-style': new Set(['i', 'em']),
  'text-decoration-line': new Set(['u', 's', 'strike']),
};

const RUN_TAGS = new Set(
  'span b strong i em u s strike del ins a mark small sub sup code font abbr q cite time label'.split(
    ' ',
  ),
);

const TEXT_FIELDS: Record<TextField, keyof CSSStyleDeclaration> = {
  color: 'color',
  fontFamily: 'fontFamily',
  fontSize: 'fontSize',
  fontWeight: 'fontWeight',
  lineHeight: 'lineHeight',
  letterSpacing: 'letterSpacing',
  textAlign: 'textAlign',
  textDecorationLine: 'textDecorationLine',
  textTransform: 'textTransform',
};

interface Session {
  root: HTMLElement;
  key: string;
  /** Elements a design script made inside the root before editing: left out of commits. */
  made: WeakSet<Node>;
  /** Whether the stored root already carries `data-uo-text`. */
  hadText: boolean;
  /** The root's own `contenteditable`, put back when editing ends. */
  editable: string | null;
  dirty: boolean;
  timer: number | null;
  /** The root's content as the last render form had it: a render that changes it ends editing. */
  rendered: string | null;
}

let session: Session | null = null;
let sessions = 0;
const sessionPrefix = Math.random().toString(36).slice(2, 8);
/** The last selection inside the root: the editor's toolbar takes focus, this keeps it. */
let textRange: Range | null = null;
let lastState = '';
let pressedEditable = false;
/** The text after the last run style, so a redo's no-break spaces can be put back. */
const snapshots = new WeakMap<Element, string>();

// ---------------------------------------------------------------------------------------------
// Text roots

function elementOf(node: Node | null): HTMLElement | null {
  const element = node && node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
  return element instanceof HTMLElement ? element : null;
}

function isBody(element: Element): boolean {
  return element === document.body || element === document.documentElement;
}

/** A root may be edited: it has an id, is not locked and holds no locked element. */
function editableRoot(element: Element | null): element is HTMLElement {
  return (
    element instanceof HTMLElement &&
    idOf(element) !== null &&
    !isLocked(element) &&
    element.querySelector(LOCKED) === null
  );
}

/** The text root for a node (CANVAS-EDIT-026), or null. */
export function candidate(node: Node | null): HTMLElement | null {
  let element = elementOf(node);
  if (!element || isLocked(element)) return null;
  if (session?.root.contains(element)) return session.root;
  const marked = element.closest<HTMLElement>(`[${TEXT}],[data-uo-drawing="text"]`);
  if (marked && marked.querySelector(LOCKED) === null) return idOf(marked) === null ? null : marked;
  while (element && !isBody(element)) {
    if (hasOwnText(element)) {
      // Inline formatting belongs to the block its text is part of.
      while (
        element.parentElement &&
        !isBody(element.parentElement) &&
        getComputedStyle(element).display === 'inline' &&
        element.parentElement.querySelector(LOCKED) === null
      )
        element = element.parentElement;
      if (element.localName === 'li') {
        const list = element.closest<HTMLElement>('ul,ol');
        if (list && editableRoot(list)) return list;
      }
      return editableRoot(element) ? element : null;
    }
    element = element.parentElement;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// The commit (CANVAS-EDIT-027) and paragraph normalization (CANVAS-EDIT-030)

/**
 * What a `div` in a paragraph's place would render differently, as computed longhands. Sizes and
 * offsets are left out: the probe is empty, so its resolved width, height and `right`/`bottom`
 * differ from the paragraph's without either being styled differently, and writing them would
 * pin the new block to its old box.
 */
export function paragraphStyleDiff(paragraph: Element): Record<string, string> {
  const diff: Record<string, string> = {};
  const parent = paragraph.parentNode;
  if (!parent) return diff;
  const probe = document.createElement('div');
  for (const attribute of paragraph.attributes) {
    if (attribute.name === ID || attribute.name === 'contenteditable') continue;
    if (attribute.name.startsWith(RT_PREFIX)) continue;
    probe.setAttribute(attribute.name, attribute.value);
  }
  parent.insertBefore(probe, paragraph.nextSibling);
  try {
    const was = getComputedStyle(paragraph);
    const would = getComputedStyle(probe);
    for (let i = 0; i < was.length; i++) {
      const name = was.item(i);
      if (
        /^(--|-webkit-|width$|height$|inline-size$|block-size$|top$|right$|bottom$|left$|inset-|.*-origin$)/.test(
          name,
        )
      )
        continue;
      const value = was.getPropertyValue(name);
      if (value && would.getPropertyValue(name) !== value) diff[name] = value;
    }
  } finally {
    probe.remove();
  }
  return diff;
}

function needsNormalizing(element: Element): boolean {
  return element.localName === 'p' && element.querySelector('ul,ol,div,p') !== null;
}

/** A `p` holding blocks becomes a `div` that looks the same; returns what stands in its place. */
function normalize(paragraph: Element, diff: Record<string, string>): Element {
  const block = document.createElement('div');
  for (const attribute of paragraph.attributes) block.setAttribute(attribute.name, attribute.value);
  for (const [name, value] of Object.entries(diff)) {
    if (!block.style.getPropertyValue(name)) block.style.setProperty(name, value);
  }
  while (paragraph.firstChild) block.appendChild(paragraph.firstChild);
  paragraph.replaceWith(block);
  return block;
}

/** Normalizes the live root and the paragraphs inside it; returns the root as it now stands. */
function normalizeLive(root: HTMLElement): HTMLElement {
  const paragraphs = [root, ...root.querySelectorAll('p')].filter(needsNormalizing);
  const diffs = paragraphs.map((p) => paragraphStyleDiff(p));
  let out: HTMLElement = root;
  paragraphs.forEach((p, i) => {
    const made = normalize(p, diffs[i] ?? {});
    adopted.add(made);
    if (p === root) out = made as HTMLElement;
  });
  return out;
}

/**
 * The root as stored: runtime marks and the runtime's `contenteditable` left out, script-made
 * elements dropped, a duplicated id kept on its first holder only, `data-uo-text` set, and
 * paragraphs holding blocks made `div`s. `replaced` when the root itself became a `div`.
 */
function cleaned(
  root: HTMLElement,
  made: WeakSet<Node>,
  editable: string | null | undefined,
): { html: string; replaced: boolean } {
  const copy = root.cloneNode(true) as HTMLElement;
  const live = [root, ...root.querySelectorAll('*')];
  const copies = [copy, ...copy.querySelectorAll('*')];
  const diffs = new Map<Element, Record<string, string>>();
  const drop: Element[] = [];
  live.forEach((element, i) => {
    const twin = copies[i];
    if (!twin) return;
    if (i > 0 && made.has(element)) {
      drop.push(twin);
      return;
    }
    for (const name of twin.getAttributeNames()) {
      if (name.startsWith(RT_PREFIX)) twin.removeAttribute(name);
    }
    const id = twin.getAttribute(ID);
    if (id !== null && byId(id) !== element) twin.removeAttribute(ID);
    if (needsNormalizing(element)) diffs.set(twin, paragraphStyleDiff(element));
  });
  for (const twin of drop) twin.remove();
  if (editable !== undefined) {
    if (editable === null) copy.removeAttribute('contenteditable');
    else copy.setAttribute('contenteditable', editable);
  }
  copy.setAttribute(TEXT, '');
  let top: Element = copy;
  for (const [paragraph, diff] of diffs) {
    if (paragraph !== copy && !copy.contains(paragraph)) continue;
    if (!needsNormalizing(paragraph)) continue;
    const block = normalize(paragraph, diff);
    if (paragraph === copy) top = block;
  }
  return top === copy
    ? { html: copy.innerHTML, replaced: false }
    : { html: top.outerHTML, replaced: true };
}

/**
 * Nodes a design script adds to the edited root while it is edited (CANVAS-EDIT-027): mutations
 * the runtime's own handlers and the browser's editing make are taken at the end of the handler
 * that made them (`ownMutations`), so what reaches the observer came from elsewhere.
 */
const watcher = new MutationObserver((records) => {
  const s = session;
  if (!s) return;
  for (const record of records) {
    for (const node of record.addedNodes) {
      if (!(node instanceof Element)) continue;
      s.made.add(node);
      for (const inner of node.querySelectorAll('*')) s.made.add(inner);
    }
  }
});

/** Takes the mutations made so far as the runtime's or the browser's editing. */
function ownMutations(): void {
  watcher.takeRecords();
}

/** A runtime listener whose mutations are its own. */
function own<E extends Event>(listener: (event: E) => void): (event: E) => void {
  return (event) => {
    try {
      listener(event);
    } finally {
      ownMutations();
    }
  };
}

/** The elements a design script made inside a root: no id of their own, and not the runtime's. */
function scriptMade(root: Element): WeakSet<Node> {
  const out = new WeakSet<Node>();
  for (const element of root.querySelectorAll('*')) {
    if (idOf(element) === null && !adopted.has(element)) out.add(element);
  }
  return out;
}

/** Elements the runtime wrote into the stored form: a render matches them by position. */
function adoptAll(root: Element, made: WeakSet<Node>): void {
  for (const element of root.querySelectorAll('*')) if (!made.has(element)) adopted.add(element);
}

/** The operations that store a root's text. */
function textOps(
  root: HTMLElement,
  made: WeakSet<Node>,
  hadText: boolean,
  editable: string | null | undefined,
): FrameOp[] {
  const id = idOf(root);
  if (id === null) return [];
  const { html, replaced } = cleaned(root, made, editable);
  adoptAll(root, made);
  const frame = frameId();
  if (replaced) return [{ type: 'replaceElement', frame, element: id, html }];
  const ops: FrameOp[] = [];
  if (!hadText) ops.push({ type: 'setAttribute', frame, element: id, name: TEXT, value: '' });
  ops.push({ type: 'replaceChildren', frame, element: id, html });
  return ops;
}

/** Sends the session's pending text now (settle, app chords, formatting, the end). */
export function flushText(discrete = false): void {
  const s = session;
  if (!s) return;
  clearTimeout(s.timer);
  s.timer = null;
  if (!s.dirty) return;
  s.dirty = false;
  commit(textOps(s.root, s.made, s.hadText, s.editable), s.key, discrete);
  s.hadText = true;
}

function touched(): void {
  const s = session;
  if (!s) return;
  s.dirty = true;
  s.root.setAttribute(TEXT, '');
  clearTimeout(s.timer);
  s.timer = setTimeout(() => flushText(), 400);
}

// ---------------------------------------------------------------------------------------------
// Starting and ending

/** Pre-wrapped newlines become `<br>`, so the list commands see lines (CANVAS-EDIT-026). */
function prepare(root: Element): void {
  if (!getComputedStyle(root).whiteSpace.startsWith('pre')) return;
  for (const node of textNodes(root, null, 10_000)) {
    const value = node.nodeValue ?? '';
    const parent = node.parentElement;
    if (!value.includes('\n') || !parent || !getComputedStyle(parent).whiteSpace.startsWith('pre'))
      continue;
    const fragment = document.createDocumentFragment();
    value.split('\n').forEach((line, i) => {
      if (i > 0) fragment.appendChild(document.createElement('br'));
      fragment.appendChild(document.createTextNode(line));
    });
    node.replaceWith(fragment);
  }
}

function clearHover(): void {
  for (const element of document.querySelectorAll(`[${HOVER}]`)) element.removeAttribute(HOVER);
}

function begin(root: HTMLElement): void {
  if (session?.root === root) return;
  endEdit(null);
  sessions += 1;
  const id = idOf(root) ?? '';
  const known = id && lastRender?.querySelector(`[${ID}="${CSS.escape(id)}"]`);
  session = {
    rendered: known ? known.innerHTML : withoutMarks(root.innerHTML),
    root,
    key: joinKey('text', `${id}:${sessionPrefix}${sessions}`),
    made: scriptMade(root),
    hadText: root.hasAttribute(TEXT),
    editable: root.getAttribute('contenteditable'),
    dirty: false,
    timer: null,
  };
  root.removeAttribute(HOVER);
  prepare(root);
  root.setAttribute(ACTIVE, '');
  root.contentEditable = 'true';
  ownMutations();
  watcher.observe(root, { childList: true, subtree: true });
  setEditing(root);
  syncCursor();
  root.focus({ preventScroll: true });
  lastState = '';
}

function placeCaret(x: number, y: number): void {
  const range = document.caretRangeFromPoint(x + bleed, y + bleed);
  const selection = document.getSelection();
  if (!range || !selection || !session?.root.contains(range.startContainer)) return;
  selection.removeAllRanges();
  selection.addRange(range);
}

function selectAll(root: Element): void {
  const range = document.createRange();
  range.selectNodeContents(root);
  const selection = document.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

function hasRangeIn(root: Element): boolean {
  const selection = document.getSelection();
  return Boolean(
    selection &&
    !selection.isCollapsed &&
    root.contains(selection.anchorNode) &&
    root.contains(selection.focusNode),
  );
}

type EndReason = Events['uo:edit-ended']['reason'];

/** Ends editing: the pending text is committed, the live root is normalized. */
export function endEdit(reason: EndReason | null, at?: { x: number; y: number }): void {
  const s = session;
  if (!s) return;
  flushText(true);
  session = null;
  watcher.disconnect();
  const root = s.root;
  clearHover();
  if (s.editable === null) root.removeAttribute('contenteditable');
  else root.setAttribute('contenteditable', s.editable);
  root.removeAttribute(ACTIVE);
  textRange = null;
  setEditing(null);
  syncCursor();
  const selection = document.getSelection();
  if (selection && root.contains(selection.anchorNode)) selection.removeAllRanges();
  if (document.activeElement === root) root.blur();
  const ended = normalizeLive(root);
  // Renders left the root alone while it was edited: with every commit echoed, the last one
  // brings the engine's ids for the runs and blocks the browser made (CANVAS-EDIT-004).
  if (echoed()) renderAgain(ended);
  // spec: `uo:edit-ended` carries the point of a right-click, so the editor opens its menu there,
  // and of a click outside the text, so the editor picks what was clicked.
  if (reason) emit({ type: 'uo:edit-ended', reason, ...at });
}

/** The most text `uo:edit` types in one message. */
const TYPED_MAX = 1000;

/**
 * Types what was pressed before the editor had the keyboard (CANVAS-EDIT-026) at the selection,
 * as typing there would: characters replace a selection, U+0008 deletes back.
 */
function typeIn(text: string): void {
  text
    .slice(0, TYPED_MAX)
    .split('\u0008')
    .forEach((part, i) => {
      if (i > 0) document.execCommand('delete', false);
      if (part) document.execCommand('insertText', false, part);
    });
  remember();
  touched();
}

/**
 * `uo:edit`: the root at a point (or the named element) is made editable; `text` is then typed
 * at its selection. Named while it is edited already, it keeps its selection.
 */
export function startEdit(m: {
  x?: number;
  y?: number;
  element?: string;
  selectAll: boolean;
  text?: string;
}): Reply<'uo:edit'> {
  const hasPoint = Number.isFinite(m.x) && Number.isFinite(m.y);
  let root: HTMLElement | null = null;
  if (typeof m.element === 'string') {
    const named = byId(m.element);
    root = editableRoot(named) && isTextBlock(named) ? named : candidate(named);
  } else if (hasPoint) {
    root = candidate(document.elementFromPoint(Number(m.x) + bleed, Number(m.y) + bleed));
  }
  if (!root) return null;
  begin(root);
  if (m.selectAll) selectAll(root);
  else if (hasPoint) placeCaret(Number(m.x), Number(m.y));
  remember();
  if (typeof m.text === 'string' && m.text) typeIn(m.text);
  postTextState();
  const id = idOf(root);
  return id === null ? null : { element: id };
}

// ---------------------------------------------------------------------------------------------
// Selection and text state

function validRange(range: Range | null): range is Range {
  const root = session?.root;
  if (!root || !range || isLocked(root)) return false;
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return false;
  for (const locked of root.querySelectorAll(LOCKED))
    if (range.intersectsNode(locked)) return false;
  return true;
}

function remember(): void {
  const selection = document.getSelection();
  const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
  if (validRange(range)) textRange = range.cloneRange();
}

function restoreSelection(): Selection | null {
  const selection = document.getSelection();
  if (!selection || !session) return null;
  session.root.focus({ preventScroll: true });
  if (validRange(textRange)) {
    selection.removeAllRanges();
    selection.addRange(textRange);
  }
  return selection;
}

function commandStates(): Record<FormatCommand, boolean> {
  const out = {} as Record<FormatCommand, boolean>;
  for (const command of FORMATS) out[command] = commandState(command);
  return out;
}

/** `uo:text-state`: the toolbar's pressed commands and the selected run's type. */
function postTextState(): void {
  const s = session;
  if (!s || !connected()) return;
  const id = idOf(s.root);
  if (id === null) return;
  const range = validRange(textRange) ? textRange : null;
  const nodes = textNodes(s.root, range && !range.collapsed ? range : null, 1);
  const holder =
    nodes[0]?.parentElement ?? (range ? elementOf(range.startContainer) : null) ?? s.root;
  const cs = getComputedStyle(holder);
  const style: Partial<Record<TextField, string>> = {};
  for (const [field, name] of Object.entries(TEXT_FIELDS) as [
    TextField,
    keyof CSSStyleDeclaration,
  ][]) {
    style[field] = String(cs[name]);
  }
  style.textDecorationLine = runDecoration(holder, s.root);
  const state = { element: id, commands: commandStates(), style };
  const key = JSON.stringify(state);
  if (key === lastState) return;
  lastState = key;
  emit({ type: 'uo:text-state', ...state });
}

// ---------------------------------------------------------------------------------------------
// Formatting (CANVAS-EDIT-028)

/** Lists a command made keep their markers through design resets. */
function styleLists(root: Element, command: FormatCommand, range: Range | null): void {
  if (command !== 'ordered' && command !== 'unordered') return;
  for (const list of root.querySelectorAll<HTMLElement>('ul,ol')) {
    if (range && !range.intersectsNode(list)) continue;
    list.style.listStyleType = list.localName === 'ol' ? 'decimal' : 'disc';
    list.style.paddingInlineStart = '1.5em';
    list.style.marginBlock = '0';
  }
}

function formatEditing(command: FormatCommand): void {
  const s = session;
  if (!s) return;
  const selection = restoreSelection();
  if (!selection) return;
  document.execCommand(EXEC[command], false);
  if (session !== s) return;
  styleLists(s.root, command, selection.rangeCount > 0 ? selection.getRangeAt(0) : null);
  remember();
  touched();
  flushText(true);
  postTextState();
}

/** Runs `fn` with the root editable, focused and wholly selected; then puts it back. */
function wholly<T>(root: HTMLElement, fn: () => T): T {
  const editable = root.getAttribute('contenteditable');
  root.setAttribute('contenteditable', 'true');
  root.focus({ preventScroll: true });
  selectAll(root);
  try {
    return fn();
  } finally {
    document.getSelection()?.removeAllRanges();
    root.blur();
    if (editable === null) root.removeAttribute('contenteditable');
    else root.setAttribute('contenteditable', editable);
  }
}

function commandState(command: FormatCommand): boolean {
  try {
    return document.queryCommandState(EXEC[command]);
  } catch {
    return false;
  }
}

/**
 * Whole layers: each picked text block is made editable and fully selected for the one command.
 * One batch of `replaceChildren`.
 */
// spec: "uniform formatting toggles off" is read across the pick, so the acceptance (two
// paragraphs, one already bold, both end bold) holds: when every layer is already on, the command
// turns all off; otherwise it runs on the layers not yet wholly on, and the rest are left alone.
function formatLayers(ids: readonly string[], command: FormatCommand): FrameOp[] {
  const roots = ids
    .map(byId)
    .filter((el): el is HTMLElement => editableRoot(el) && isTextBlock(el));
  for (const root of roots) prepare(root);
  const states = roots.map((root) => wholly(root, () => commandState(command)));
  const allOn = states.length > 0 && states.every(Boolean);
  const ops: FrameOp[] = [];
  roots.forEach((root, i) => {
    if (!allOn && states[i]) return;
    const made = scriptMade(root);
    const hadText = root.hasAttribute(TEXT);
    wholly(root, () => document.execCommand(EXEC[command], false));
    styleLists(root, command, null);
    root.setAttribute(TEXT, '');
    ops.push(...textOps(root, made, hadText, undefined));
    normalizeLive(root);
  });
  return ops;
}

/** `uo:format`: the edited selection, or else the named layers. */
export function format(m: { command: FormatCommand; elements?: string[] }): Reply<'uo:format'> {
  if (!FORMATS.includes(m.command)) return {};
  if (session) {
    formatEditing(m.command);
    return {};
  }
  const ops = formatLayers(Array.isArray(m.elements) ? m.elements : [], m.command);
  return ops.length > 0 ? { ops } : {};
}

// ---------------------------------------------------------------------------------------------
// Run styles and the layer-wide rule (CANVAS-EDIT-029)

/** The selected run while editing, or null when the selection is the whole text. */
function runRange(root: Element): Range | null {
  remember();
  if (session?.root !== root || !validRange(textRange) || textRange.collapsed) return null;
  return textRange.toString().trim() === (root.textContent ?? '').trim() ? null : textRange;
}

/** Widens the selection over runs it covers whole, so the run itself is restyled. */
function coverRuns(range: Range, root: Element): void {
  for (;;) {
    const node = range.startContainer;
    const run = node.nodeType === Node.TEXT_NODE ? node.parentElement : null;
    if (!run || run === root || range.startOffset !== 0 || run.firstChild !== node) break;
    if (!RUN_TAGS.has(run.localName)) break;
    range.setStartBefore(run);
  }
  for (;;) {
    const node = range.endContainer;
    const run = node.nodeType === Node.TEXT_NODE ? node.parentElement : null;
    if (!run || run === root || range.endOffset !== (node.nodeValue ?? '').length) break;
    if (run.lastChild !== node || !RUN_TAGS.has(run.localName)) break;
    range.setEndAfter(run);
  }
}

/** insertHTML keeps edge spaces with no-break spaces: the plain spaces come back. */
function restoreSpaces(root: Element, before: string): void {
  const after = root.textContent ?? '';
  if (after.length !== before.length || !after.includes(' ')) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let offset = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const value = node.nodeValue ?? '';
    let fixed = '';
    for (let i = 0; i < value.length; i++) {
      fixed += value[i] === ' ' && before[offset + i] === ' ' ? ' ' : value[i];
    }
    if (fixed !== value) node.nodeValue = fixed;
    offset += value.length;
  }
}

/**
 * Styles the selected text through `insertHTML` (browser undo): each selected text node in its
 * own run, styled with the rescue; a run split in two loses its id on the second part.
 */
function styleRange(root: HTMLElement, styles: StylePatch): void {
  if (!validRange(textRange)) return;
  const range = textRange.cloneRange();
  coverRuns(range, root);
  const endNode = range.endContainer;
  const padEnd =
    endNode.nodeType === Node.TEXT_NODE && endNode.nodeValue?.[range.endOffset] === ' ';
  if (padEnd) range.setEnd(endNode, range.endOffset + 1);
  const startNode = range.startContainer;
  const padStart =
    startNode.nodeType === Node.TEXT_NODE &&
    range.startOffset > 0 &&
    startNode.nodeValue?.[range.startOffset - 1] === ' ';
  if (padStart) range.setStart(startNode, range.startOffset - 1);
  const partial = new Set<string>();
  for (const node of root.querySelectorAll(`[${ID}]`)) {
    if (!range.intersectsNode(node)) continue;
    const whole = document.createRange();
    whole.selectNode(node);
    if (
      range.compareBoundaryPoints(Range.START_TO_START, whole) > 0 ||
      range.compareBoundaryPoints(Range.END_TO_END, whole) < 0
    ) {
      const id = node.getAttribute(ID);
      if (id !== null) partial.add(id);
    }
  }
  const common = range.commonAncestorContainer;
  const host = common instanceof Element ? common : common.parentElement;
  if (!host) return;
  const fragment = range.cloneContents();
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(fragment, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (/\S/.test(node.nodeValue ?? '')) nodes.push(node as Text);
  }
  const first = nodes[0];
  const last = nodes[nodes.length - 1];
  if (!first || !last) return;
  // The spaces taken along stand apart from the runs, unstyled.
  if (padStart && first.nodeValue?.startsWith(' ')) nodes[0] = first.splitText(1);
  const tail = nodes[nodes.length - 1] ?? last;
  if (padEnd && tail.nodeValue?.endsWith(' ')) tail.splitText((tail.nodeValue ?? '').length - 1);
  for (const node of nodes) {
    let run = node.parentNode;
    if (
      !(run instanceof HTMLElement) ||
      run.childNodes.length !== 1 ||
      !RUN_TAGS.has(run.localName)
    ) {
      const span = document.createElement('span');
      node.parentNode?.insertBefore(span, node);
      span.appendChild(node);
      run = span;
    }
    const element = run as HTMLElement;
    // The copy is detached: a bare copy of its chain, put where the selection sits for the length
    // of the check, stands in for it when author rules are matched.
    const standIn = element.cloneNode(false) as Element;
    let chain: Node = standIn;
    for (let up = element.parentNode; up && up !== fragment; up = up.parentNode) {
      const shell = up.cloneNode(false);
      shell.appendChild(chain);
      chain = shell;
    }
    host.appendChild(chain);
    try {
      writeStyles(element, styles, standIn);
    } finally {
      chain.parentNode?.removeChild(chain);
    }
    element.setAttribute(RUN_MARK, '');
  }
  for (const node of fragment.querySelectorAll(`[${ID}]`)) {
    const id = node.getAttribute(ID);
    if (id !== null && partial.has(id)) node.removeAttribute(ID);
  }
  const holder = document.createElement('div');
  holder.appendChild(fragment);
  const text = root.textContent ?? '';
  root.focus({ preventScroll: true });
  const selection = document.getSelection();
  if (!selection) return;
  selection.removeAllRanges();
  selection.addRange(range);
  document.execCommand('insertHTML', false, holder.innerHTML);
  restoreSpaces(root, text);
  snapshots.set(root, root.textContent ?? '');
  const runs = [...root.querySelectorAll(`[${RUN_MARK}]`)];
  for (const run of runs) run.removeAttribute(RUN_MARK);
  const firstRun = runs[0];
  const lastRun = runs[runs.length - 1];
  if (firstRun && lastRun) {
    const selected = document.createRange();
    selected.setStartBefore(firstRun);
    selected.setEndAfter(lastRun);
    selection.removeAllRanges();
    selection.addRange(selected);
    textRange = selected.cloneRange();
  }
}

interface RunPreview extends GesturePart {
  root: HTMLElement;
  styled: { element: HTMLElement; original: string | null }[];
  created: HTMLElement[];
  nodes: Text[];
}

function unwrap(element: Element): void {
  while (element.firstChild) element.before(element.firstChild);
  element.remove();
}

/** Puts a run preview back: styles restored, made spans unwrapped, the selection rebuilt. */
function undoPreview(part: RunPreview): void {
  for (const { element, original } of part.styled) {
    if (original === null) element.removeAttribute('style');
    else element.setAttribute('style', original);
  }
  for (const span of part.created) unwrap(span);
  const first = part.nodes[0];
  const last = part.nodes[part.nodes.length - 1];
  if (first && last && session?.root === part.root && first.isConnected && last.isConnected) {
    const range = document.createRange();
    range.setStart(first, 0);
    range.setEnd(last, (last.nodeValue ?? '').length);
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    textRange = range.cloneRange();
  }
  part.styled = [];
  part.created = [];
  part.nodes = [];
}

/** A scrub's live preview of a run, outside the browser's undo. */
function previewRun(root: HTMLElement, styles: StylePatch): void {
  const part = gesturePart<RunPreview>('text-run', () => {
    const made: RunPreview = {
      root,
      styled: [],
      created: [],
      nodes: [],
      cancel: () => undoPreview(made),
      ops: () => [],
    };
    return made;
  });
  if (!part || !validRange(textRange)) return;
  if (part.nodes.length === 0) {
    const range = textRange;
    const start = range.startContainer;
    const end = range.endContainer;
    if (end instanceof Text && range.endOffset < end.length) {
      end.splitText(range.endOffset);
      range.setEnd(end, end.length);
    }
    if (start instanceof Text && range.startOffset > 0) {
      const rest = start.splitText(range.startOffset);
      range.setStart(rest, 0);
      if (end === start) range.setEnd(rest, rest.length);
    }
    part.nodes = textNodes(root, range, 10_000).filter(
      (node) =>
        !(node === range.endContainer && range.endOffset === 0) &&
        !(node === range.startContainer && range.startOffset === node.length),
    );
    for (const node of part.nodes) {
      let run = node.parentElement;
      if (
        !run ||
        run === root ||
        run.childNodes.length !== 1 ||
        getComputedStyle(run).display !== 'inline'
      ) {
        const span = document.createElement('span');
        node.before(span);
        span.appendChild(node);
        part.created.push(span);
        run = span;
      } else part.styled.push({ element: run, original: run.getAttribute('style') });
    }
  }
  for (const element of [...part.styled.map((s) => s.element), ...part.created]) {
    writeStyles(element, styles);
  }
}

interface LayerClear extends GesturePart {
  runs: Map<HTMLElement, string | null>;
  renamed: { element: Element; span: HTMLElement }[];
  roots: Map<HTMLElement, WeakSet<Node>>;
}

function layerPart(): LayerClear | null {
  return gesturePart<LayerClear>('text-layer', () => {
    const part: LayerClear = {
      runs: new Map(),
      renamed: [],
      roots: new Map(),
      cancel: () => {
        for (const [element, original] of part.runs) {
          if (original === null) element.removeAttribute('style');
          else element.setAttribute('style', original);
        }
        for (const { element, span } of part.renamed.toReversed()) {
          while (span.firstChild) element.appendChild(span.firstChild);
          span.replaceWith(element);
        }
      },
      ops: () => {
        const out: FrameOp[] = [];
        for (const [root, made] of part.roots) {
          const id = idOf(root);
          if (id === null) continue;
          const { html, replaced } = cleaned(
            root,
            made,
            session?.root === root ? session.editable : undefined,
          );
          adoptAll(root, made);
          // A root that holds blocks is stored normalized, whole (as a text commit is).
          out.push({
            type: replaced ? 'replaceElement' : 'replaceChildren',
            frame: frameId(),
            element: id,
            html,
          });
        }
        return out;
      },
    };
    return part;
  });
}

/** A text value on the layer: its runs drop their own copy, and tags it replaces become spans. */
function clearRuns(root: HTMLElement, styles: StylePatch): void {
  const names = Object.keys(styles).filter((name) => LAYER_PROPERTIES.has(name));
  if (names.length === 0 || root.firstElementChild === null) return;
  const part = layerPart();
  if (!part) return;
  const made = part.roots.get(root) ?? scriptMade(root);
  let changed = false;
  for (const run of root.querySelectorAll<HTMLElement>('*')) {
    if (isLocked(run) || made.has(run) || getComputedStyle(run).display !== 'inline') continue;
    const before = run.getAttribute('style');
    for (const name of names) run.style.removeProperty(name);
    if (run.getAttribute('style') === '') run.removeAttribute('style');
    if (run.getAttribute('style') !== before) {
      if (!part.runs.has(run)) part.runs.set(run, before);
      changed = true;
    }
    if (!names.some((name) => FORMAT_TAGS[name]?.has(run.localName))) continue;
    const span = document.createElement('span');
    for (const attribute of run.attributes) span.setAttribute(attribute.name, attribute.value);
    while (run.firstChild) span.appendChild(run.firstChild);
    run.replaceWith(span);
    part.renamed.push({ element: run, span });
    adopted.add(span);
    changed = true;
  }
  if (changed && !part.roots.has(root)) part.roots.set(root, made);
}

/**
 * Styles a target of a style gesture. While editing with part of the text selected, font family,
 * size, weight and colour go to the selection's runs; other values go to the layer, clearing its
 * runs' own copy of a text property.
 */
export function styleTarget(element: Element, styles: StylePatch, step: GesturePhase): void {
  const run: StylePatch = {};
  const rest: StylePatch = {};
  const range = element instanceof HTMLElement ? runRange(element) : null;
  for (const [name, value] of Object.entries(styles)) {
    if (range && RUN_PROPERTIES.has(name)) run[name] = value;
    else rest[name] = value;
  }
  if (Object.keys(run).length > 0 && element instanceof HTMLElement) {
    if (step === 'preview') previewRun(element, run);
    else {
      const part = gesturePart<RunPreview>('text-run', () => ({
        root: element,
        styled: [],
        created: [],
        nodes: [],
        cancel: () => undefined,
        ops: () => [],
      }));
      if (part) undoPreview(part);
      styleRange(element, run);
      touched();
      flushText(true);
      postTextState();
    }
  }
  if (Object.keys(rest).length === 0) return;
  if (element instanceof HTMLElement) clearRuns(element, rest);
  patch(element, rest);
}

// ---------------------------------------------------------------------------------------------
// Markdown lists and the events while editing

const LIST_MARKERS: Record<string, FormatCommand> = {
  '-': 'unordered',
  '*': 'unordered',
  '1.': 'ordered',
};
const LINE_REPLACED =
  /^(img|svg|video|canvas|input|textarea|select|button|iframe|object|embed|math)$/;

function isBlock(element: Element): boolean {
  const display = getComputedStyle(element).display;
  return !display.startsWith('inline') && display !== 'contents' && display !== 'none';
}

/**
 * The range from the start of the caret's line to the caret, or null when more than a marker's
 * few characters, or anything not text, is drawn before it on the line.
 */
function lineBefore(node: Text, offset: number, root: Element): Range | null {
  const range = document.createRange();
  range.setStart(node, 0);
  range.setEnd(node, offset);
  let text = (node.nodeValue ?? '').slice(0, offset);
  const scan = (n: Node): 'line' | 'more' | 'drawn' => {
    if (n instanceof Text) {
      text = (n.nodeValue ?? '') + text;
      range.setStart(n, 0);
      return text.trim().length > 3 ? 'drawn' : 'more';
    }
    if (!(n instanceof Element)) return 'more';
    if (n.localName === 'br' || isBlock(n)) return 'line';
    const display = getComputedStyle(n).display;
    if (display === 'none') return 'more';
    if ((display !== 'inline' && display !== 'contents') || LINE_REPLACED.test(n.localName))
      return 'drawn';
    for (let child = n.lastChild; child; child = child.previousSibling) {
      const found = scan(child);
      if (found !== 'more') return found;
    }
    return 'more';
  };
  for (let at: Node = node; at !== root;) {
    for (let prev = at.previousSibling; prev; prev = prev.previousSibling) {
      const found = scan(prev);
      if (found === 'line') return range;
      if (found === 'drawn') return null;
    }
    const parent = at.parentNode;
    if (!parent) return null;
    if (parent !== root && parent instanceof Element && isBlock(parent)) return range;
    at = parent;
  }
  return range;
}

/** A space after `-`, `*` or `1.` at a line's start, outside a list, makes the list. */
function markdownList(event: InputEvent): boolean {
  const s = session;
  if (!s || event.inputType !== 'insertText' || event.data !== ' ' || isLocked(s.root))
    return false;
  const selection = document.getSelection();
  if (!selection || selection.rangeCount === 0 || !selection.isCollapsed) return false;
  const node = selection.anchorNode;
  if (!(node instanceof Text) || !s.root.contains(node) || node.parentElement?.closest('li'))
    return false;
  const marker = lineBefore(node, selection.anchorOffset, s.root);
  const match = marker && /^\s*(-|\*|1\.)[  ]$/.exec(marker.toString());
  const command = match?.[1] === undefined ? undefined : LIST_MARKERS[match[1]];
  if (!marker || !command || !validRange(marker)) return false;
  selection.removeAllRanges();
  selection.addRange(marker);
  document.execCommand('delete', false);
  remember();
  formatEditing(command);
  return true;
}

function onInput(event: Event): void {
  const s = session;
  if (!s || !isTrusted(event)) return;
  const target = apply(readTarget, event, []) as Node | null;
  if (!target || !s.root.contains(target)) return;
  const input = event as InputEvent;
  if (input.inputType === 'historyRedo') {
    const before = snapshots.get(s.root);
    if (before !== undefined) restoreSpaces(s.root, before);
  }
  if (markdownList(input)) return;
  remember();
  touched();
  postTextState();
}

const FORMAT_KEYS: Record<string, FormatCommand> = { b: 'bold', i: 'italic', u: 'underline' };

function onKeyDown(event: KeyboardEvent): void {
  if (!session || !isTrusted(event)) return;
  const k = readKey(event);
  const mod = IS_MAC ? k.meta : k.ctrl;
  if (k.composing || !mod || k.alt) return;
  let command: FormatCommand | undefined;
  if (!k.shift) command = FORMAT_KEYS[k.code.replace(/^Key/, '').toLowerCase()];
  else if (k.code === 'KeyX') command = 'strikethrough';
  else if (k.code === 'Digit7') command = 'ordered';
  else if (k.code === 'Digit8') command = 'unordered';
  if (!command) return;
  prevent(event);
  stop(event);
  remember();
  formatEditing(command);
}

function point(event: MouseEvent): { x: number; y: number } {
  return { x: event.clientX - bleed, y: event.clientY - bleed };
}

function onPointer(event: MouseEvent): void {
  if (!session || !isTrusted(event)) return;
  // The design's own handlers do not see presses while text is edited.
  stop(event);
  if (event.type === 'mousedown') pressedEditable = candidate(event.target as Node | null) !== null;
}

function onClick(event: MouseEvent): void {
  if (!session || !isTrusted(event)) return;
  prevent(event);
  stop(event);
  const root = candidate(event.target as Node | null);
  if (root && root !== session.root) {
    begin(root);
    const at = point(event);
    if (event.detail <= 1 && !hasRangeIn(root)) placeCaret(at.x, at.y);
    remember();
    postTextState();
  } else if (!root && !pressedEditable) endEdit('outside', point(event));
  pressedEditable = false;
}

function onMove(event: MouseEvent): void {
  if (!session || !isTrusted(event)) return;
  const root = candidate(event.target as Node | null);
  for (const element of document.querySelectorAll(`[${HOVER}]`)) {
    if (element !== root) element.removeAttribute(HOVER);
  }
  if (root && root !== session.root) root.setAttribute(HOVER, '');
}

function onContextMenu(event: MouseEvent): void {
  if (!session || !isTrusted(event)) return;
  prevent(event);
  stop(event);
  endEdit('context', point(event));
}

function onPaste(event: ClipboardEvent): void {
  const s = session;
  if (!s || !isTrusted(event) || !s.root.contains(event.target as Node | null)) return;
  prevent(event);
  stop(event);
  document.execCommand('insertText', false, event.clipboardData?.getData('text/plain') ?? '');
}

function onSelection(): void {
  if (!session) return;
  remember();
  postTextState();
}

/** Ends editing when a render locks or hides the edited element, before the morph. */
function beforeRender(doc: Document, local: boolean): void {
  const s = session;
  if (!s) return;
  const id = idOf(s.root);
  const next = id === null ? null : doc.querySelector(`[${ID}="${CSS.escape(id)}"]`);
  if (!next || next.closest(`${LOCKED},[data-uo-hidden="true"]`)) {
    endEdit('locked');
    return;
  }
  const now = next.innerHTML;
  // A batch not made here (undo, redo, a link's update) changed the element's content: its content wins, and the text
  // not yet sent is dropped, so it never overwrites that batch (CANVAS-EDIT-027).
  if (!local && now !== s.rendered) {
    clearTimeout(s.timer);
    s.timer = null;
    s.dirty = false;
    endEdit('changed');
    return;
  }
  s.rendered = now;
}

export function installText(): void {
  relayHooks.flush = () => flushText();
  relayHooks.escape = () => {
    if (!session) return false;
    endEdit('escape');
    return true;
  };
  styleHooks.flush = () => flushText();
  morphHooks.before = beforeRender;
  addFlusher(() => flushText());
  // The iframe goes (a page or tab switch, a hidden frame): the text typed last is sent first.
  beforeGone(() => flushText(true));
  // What the runtime's handlers and the browser's editing change is not a script's: each takes
  // its mutations when it ends. The browser's own editing comes before `input`, taken there.
  afterMessage(ownMutations);
  const capture = { capture: true };
  window.addEventListener('input', own(onInput), capture);
  window.addEventListener('keydown', own(onKeyDown), capture);
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'dblclick', 'auxclick']) {
    window.addEventListener(type, own(onPointer) as EventListener, capture);
  }
  window.addEventListener('click', own(onClick), capture);
  window.addEventListener('mousemove', own(onMove), capture);
  window.addEventListener('contextmenu', own(onContextMenu), capture);
  window.addEventListener('paste', own(onPaste), capture);
  document.addEventListener('selectionchange', own(onSelection));
  window.addEventListener('focus', own(onFrameFocus));
}

/**
 * The editor gets the keyboard when the frame does. A frame's own `focus()` before the frame has
 * focus is refused (a cross-origin frame without a user gesture), so `begin` may leave the body
 * focused; the host then focuses the frame, and the edited root takes the focus here, keeping its
 * selection (CANVAS-EDIT-026).
 */
function onFrameFocus(): void {
  const s = session;
  if (!s || document.activeElement === s.root) return;
  const selection = document.getSelection();
  const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0).cloneRange() : null;
  s.root.focus({ preventScroll: true });
  if (range && selection && s.root.contains(range.startContainer)) {
    selection.removeAllRanges();
    selection.addRange(range);
  }
}
