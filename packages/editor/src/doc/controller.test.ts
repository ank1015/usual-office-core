import { bodyParagraphs, type Op, Document as LocalDocument } from '@usual-office/core/docs';
import { afterEach, expect, test, vi } from 'vitest';

import type { ApplyOptions } from '../editor/editor.tsx';
import { OUTSIDE } from '../host.tsx';
import { DocController } from './controller.ts';
import * as dom from './dom.ts';
import { DocState } from './docState.ts';

// The view of the document of the editor these tests stand for.
let docState = new DocState();
import { DocIndex, textOf } from './model.ts';
import { fragmentHtml } from './clipboard.ts';
import { PAGE_GAP } from './pages.ts';

const documentId = 'doc';
const at = (offset: number, paragraph = 'a') => ({ paragraph, at: offset });
const range = (from: number, to = from, paragraph = 'a') => ({
  anchor: at(from, paragraph),
  focus: at(to, paragraph),
});
const layout = { pages: 1, pieces: new Map(), splitParagraphs: new Map() };
const styles = new Map();

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  docState = new DocState();
});

function open(texts = ['cat']) {
  const model = LocalDocument.create();

  model.apply({
    type: 'setDoc',
    paragraphs: texts.map((text, i) => ({
      id: String.fromCharCode(97 + i),
      style: 'Normal',
      runs: text ? [{ text }] : [],
    })),
  });
  const apply = vi.fn((input: Op | Op[], _options?: ApplyOptions) => {
    for (const op of Array.isArray(input) ? input : [input]) model.apply(op);
    return true;
  });
  const editor = {
    model,
    documentId,
    canRedo: false,
    apply,
    undo: vi.fn(),
    redo: vi.fn(),
    setError: vi.fn(),
  };
  const root = Object.assign(new EventTarget(), {
    focus: vi.fn(),
    querySelector: () => null,
    querySelectorAll: () => [],
    getClientRects: () => [{}],
  });
  const faces = new Set<{ status: FontFaceLoadStatus }>();
  const document = Object.assign(new EventTarget(), {
    fonts: Object.assign(new EventTarget(), { [Symbol.iterator]: () => faces.values() }),
    getSelection: () => null,
  });
  Object.assign(root, { ownerDocument: document });
  vi.stubGlobal('document', document);
  vi.stubGlobal('window', { matchMedia: () => new EventTarget() });
  vi.stubGlobal('ClipboardItem', vi.fn());
  let frozen: DocIndex | undefined;
  const setLayout = vi.fn();
  const refresh = vi.fn();
  const control = new DocController({
    docState,
    editor: OUTSIDE,
    redraw: vi.fn(),
    refresh,
    setLayout,
    setFrozen: (doc) => {
      frozen = doc;
    },
  });
  function draw() {
    const liveIndex = new DocIndex(model.view());
    const drawn = frozen ?? liveIndex;
    control.update({ editor, liveIndex, page: drawn.doc.page, styles });
    return drawn;
  }
  draw();
  const element = root as unknown as HTMLDivElement;
  const detach = control.attach(element, element);
  const close = control.open(documentId);
  const event = (type: string, data: object = {}) =>
    root.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), data));
  const type = (data: string) => event('beforeinput', { inputType: 'insertText', data });
  const text = () => bodyParagraphs(model.view().blocks).map(textOf);
  return {
    faces,
    refresh,
    control,
    model,
    root,
    draw,
    apply,
    event,
    type,
    text,
    setLayout,
    close: () => {
      detach();
      close();
    },
    select: control.finder.select,
  };
}

test.each(['', '語'])('composition over a selection commits only its final text (%j)', (data) => {
  const doc = open();
  doc.select(range(0, 3));
  doc.event('keydown', { key: 'Process', keyCode: 229 });
  doc.event('compositionstart');
  doc.event('compositionend', { data });
  expect(doc.text()).toEqual([data || 'cat']);
  expect(doc.apply).toHaveBeenCalledTimes(data ? 1 : 0);
  if (data)
    expect(doc.apply.mock.calls[0]?.[0]).toEqual([
      expect.objectContaining({ type: 'deleteText' }),
      expect.objectContaining({ type: 'insertText' }),
    ]);
  else expect(docState.view().selection).toEqual(range(0, 3));
});

test.each(['denied', 'moved', 'rewritten', 'copied'])(
  'ribbon Cut waits for the original selection to be copied (%s)',
  async (outcome) => {
    const doc = open();
    doc.select(range(0, 3));
    const write = Promise.withResolvers<void>();
    vi.stubGlobal('navigator', { clipboard: { write: () => write.promise } });
    const finished = doc.control.actions.cut();
    expect(doc.text()).toEqual(['cat']);
    if (outcome === 'moved') doc.select(range(2));
    if (outcome === 'rewritten') {
      doc.model.apply({
        type: 'setDoc',
        paragraphs: [{ id: 'a', style: 'Normal', runs: [{ text: 'dog' }] }],
      });
      doc.draw();
    }
    if (outcome === 'denied') write.reject(new Error('denied'));
    else write.resolve();
    await finished;
    expect(doc.text()).toEqual([
      outcome === 'copied' ? '' : outcome === 'rewritten' ? 'dog' : 'cat',
    ]);
  },
);

const transfer = (data: Record<string, string>) => ({
  types: Object.keys(data),
  files: [],
  getData: (type: string) => data[type] ?? '',
});

test('paste without readable image data preserves selected text, and copied empty paragraphs still paste', async () => {
  const doc = open();
  doc.select(range(0, 3));
  vi.stubGlobal('navigator', { clipboard: { read: async () => [{ types: ['image/png'] }] } });
  await doc.control.actions.paste('keep');
  expect(doc.apply).not.toHaveBeenCalled();
  doc.event('paste', { clipboardData: transfer({ 'image/png': '' }) });
  doc.event('beforeinput', {
    inputType: 'insertFromPaste',
    dataTransfer: transfer({ 'image/png': '' }),
  });
  expect(doc.apply).not.toHaveBeenCalled();
  const html = fragmentHtml(
    [
      { id: 'p', style: 'Title' },
      { id: 'q', style: 'Normal' },
    ],
    styles,
  );
  doc.event('paste', { clipboardData: transfer({ 'text/html': html, 'text/plain': '\n' }) });
  expect(doc.text()).toEqual(['', '']);
  expect(bodyParagraphs(doc.model.view().blocks)[0]?.style).toBe('Title');
});

test.each(['closed', 'moved', 'current'])(
  'a clipboard read belongs to the document and selection that requested it (%s)',
  async (outcome) => {
    const doc = open();
    doc.select(range(1, 2));
    const read = Promise.withResolvers<unknown[]>();
    vi.stubGlobal('navigator', { clipboard: { read: () => read.promise } });
    const finished = doc.control.actions.paste('keep');
    if (outcome === 'closed') doc.close();
    if (outcome === 'moved') doc.select(range(0));
    read.resolve([{ types: ['text/plain'], getType: async () => new Blob(['X']) }]);
    await finished;
    expect(doc.text()).toEqual([outcome === 'current' ? 'cXt' : 'cat']);
  },
);

test('typing groups end on reopening and moving away and back', () => {
  const first = open(['']);
  first.type('A');
  const initial = first.apply.mock.calls[0]?.[1]?.group;
  first.close();
  const doc = open(['A']);
  doc.select(range(1));
  doc.type('B');
  const reopened = doc.apply.mock.calls[0]?.[1]?.group;
  doc.type('C');
  expect(doc.apply.mock.calls[1]?.[1]?.group).toBe(reopened);
  doc.select(range(0));
  doc.select(range(3));
  doc.type('D');
  expect(new Set([initial, reopened, doc.apply.mock.calls[2]?.[1]?.group]).size).toBe(3);
});

test('rapid native arrow moves end typing even when selectionchange is coalesced', () => {
  const doc = open(['']);
  doc.type('A');
  doc.draw();
  Object.assign(document, { activeElement: doc.root });
  const selection = vi.spyOn(dom, 'readSelection').mockReturnValue(range(1));
  doc.event('keydown', { key: 'ArrowLeft' });
  selection.mockReturnValue(range(0));
  doc.event('keydown', { key: 'ArrowRight' });
  selection.mockReturnValue(range(1));
  doc.type('B');
  expect(doc.apply.mock.calls[1]?.[1]?.group).not.toBe(doc.apply.mock.calls[0]?.[1]?.group);
});

test('a native drag ends the press, so later selection changes are kept at once', () => {
  // Nothing here is an element: the editor's own mouse handling leaves these events alone.
  vi.stubGlobal('Element', function Element() {});
  const doc = open();
  const frame = vi.fn(() => 1);
  vi.stubGlobal('requestAnimationFrame', frame);
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const selection = vi.spyOn(dom, 'readSelection').mockReturnValue(range(1));
  doc.event('mousedown', { button: 0 });
  doc.event('dragstart');
  selection.mockReturnValue(range(2));
  document.dispatchEvent(new Event('selectionchange'));
  expect(docState.view().selection).toEqual(range(2));
  expect(frame).not.toHaveBeenCalled();
  doc.close();
});

function measuredPieces(doc: ReturnType<typeof open>, count: number) {
  const geometry = vi.fn(() => ({ top: 0, bottom: 1000 }));
  const pieces = Array.from({ length: count }, (_, i) => ({
    dataset: { p: 'a', from: String(i), to: String(i + 1) },
    querySelector: () => null,
    getBoundingClientRect: geometry,
  }));
  Object.assign(doc.root, { querySelectorAll: () => pieces });
  vi.stubGlobal('getComputedStyle', () => ({ paddingTop: '0', paddingBottom: '0' }));
  vi.stubGlobal(
    'Range',
    class {
      selectNodeContents() {}
      getClientRects() {
        return [];
      }
    },
  );
  return geometry;
}

function layOut(doc: ReturnType<typeof open>) {
  doc.control.layOut({
    index: doc.draw(),
    styles,
    layout,
    scale: 1,
    pageGap: PAGE_GAP,
    layoutRefresh: 0,
    redrawn: 0,
  });
}

test('a 300-page paragraph reads each piece geometry once per layout', () => {
  const doc = open(['x'.repeat(300)]);
  const geometry = measuredPieces(doc, 300);
  layOut(doc);
  expect(doc.setLayout.mock.calls[0]?.[0].pages).toBe(300);
  expect(geometry.mock.calls.length).toBe(300);
});

test('only fonts needed during measurement invalidate the cached layout', () => {
  const doc = open();
  const gallery = { status: 'unloaded' as FontFaceLoadStatus };
  const body = { status: 'loading' as FontFaceLoadStatus };
  doc.faces.add(gallery);
  doc.faces.add(body);
  measuredPieces(doc, 1);
  layOut(doc);
  const loaded = (...fontfaces: (typeof gallery)[]) =>
    document.fonts.dispatchEvent(Object.assign(new Event('loadingdone'), { fontfaces }));
  gallery.status = 'loaded';
  loaded(gallery);
  expect(doc.refresh).not.toHaveBeenCalled();
  body.status = 'loaded';
  loaded(body, gallery);
  expect(doc.refresh).toHaveBeenCalledOnce();
});

test('a paragraph reintroduced after deletion is measured again', () => {
  const doc = open(['x', 'y']);
  const geometry = measuredPieces(doc, 1);
  layOut(doc);
  doc.model.apply({ type: 'removeParagraphs', paragraphs: ['a'] });
  layOut(doc);
  geometry.mockClear();
  doc.model.apply({
    type: 'insertParagraphs',
    after: undefined,
    paragraphs: [{ id: 'a', style: 'Normal', runs: [{ text: 'x' }] }],
  });
  layOut(doc);
  expect(geometry).toHaveBeenCalledOnce();
});

test('forward deletion keeps moving across text and breaks already suggested for deletion', () => {
  const doc = open(['ab', 'cd']);
  docState.set({ mode: 'Reviewing' });
  for (let key = 0; key < 4; key++) doc.event('beforeinput', { inputType: 'deleteContentForward' });
  doc.model.apply({ type: 'acceptSuggestions' });
  expect(doc.text()).toEqual(['d']);
});

test('a four-line paste replacing a selection can be rejected as one change', () => {
  const doc = open(['original']);
  doc.select(range(0, 8));
  docState.set({ mode: 'Reviewing' });
  doc.event('paste', { clipboardData: transfer({ 'text/plain': 'one\ntwo\nthree\nfour' }) });
  expect(doc.apply).toHaveBeenCalledTimes(1);
  const marked = doc.model.toJson();
  doc.model.apply({ type: 'rejectSuggestions' });
  expect(doc.text()).toEqual(['original']);
  using accepted = LocalDocument.fromJson(marked);
  accepted.apply({ type: 'acceptSuggestions' });
  expect(bodyParagraphs(accepted.view().blocks).map(textOf)).toEqual([
    'one',
    'two',
    'three',
    'four',
  ]);
});
