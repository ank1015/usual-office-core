import { load } from '@usual-office/core';
// The canvas panels' harness page (harness/canvas-panels.html): a canvas in memory and the
// export, import, prototype, comment, token and asset parts on their own, driven by the browser
// tests through `window.harness`. Not part of the app.

import { Canvas, type Op } from '@usual-office/core/canvas';
import { type ComponentType, StrictMode, createElement, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';

import '../../../ui/chrome.css';
import '../../../ui/ribbon-shared.css';
import '../../../editor/chrome.css';
import '../../../editor/editor.css';
import '../../../fonts.css';
import '../../../styles.css';
import { DialogHost } from '../../../editor/ribbon/hosts.tsx';
import { Toasts } from '../../../editor/toast.tsx';
import { type ActionSource, actions } from '../../actions.ts';
import { registerParts } from '../../register.ts';
import { CanvasSession, localAuthor } from '../../session.ts';
import { setIoContext, stageCenter } from '../context.ts';
import { type ExportRequest, exportElement, exportFrames } from '../exportFrames.ts';
import { type Incoming, importFiles } from '../importFiles.ts';
import { frameDocument } from '../storybook/frame.ts';
import { type Captured, importBatch } from '../storybook/write.ts';
import { copyFramesTo, pasteData } from '../clipboard.ts';
import { type PasteHow, copyFrames, cutFrames, pasteFrames } from '../frameClipboard.ts';
import { clipboardImport } from '../importCommands.ts';
import { parseInteractions } from '../../prototype/interactions.ts';
import { PresentWindow, present } from '../../prototype/present.tsx';
import { browserHistory } from './browserHistory.ts';
import { PrototypePane } from '../../prototype/PrototypePane.tsx';
import { ProtoOverlay } from '../../prototype/ProtoOverlay.tsx';
import { AssetsTab } from '../../assets/AssetsTab.tsx';
import { ComponentSection } from '../../assets/ComponentSection.tsx';
import { TokensTab } from '../../tokens/TokensTab.tsx';
import './harness.css';

await Promise.all([load({ engines: ['book'] }), load({ engines: ['canvas'] })]);
registerParts();

const context = () => ({
  author: { kind: 'person' as const, id: 'me', name: 'You' },
  at: Date.now(),
});

let canvas = Canvas.create();
let session = new CanvasSession(canvas, { author: localAuthor('You') });
setIoContext(session, { tabName: () => 'Design' });

/** The parts a test can show on the page, by name. */
const parts = new Map<string, ComponentType<{ session: CanvasSession }>>([
  ['prototype', PrototypePane],
  ['stage-overlay', ProtoOverlay],
  ['assets', AssetsTab],
  ['tokens', TokensTab],
  ['component-section', ComponentSection],
]);
let shown: string | undefined;
let version = 0;
const pageListeners = new Set<() => void>();
const refresh = () => {
  version++;
  for (const listener of pageListeners) listener();
};

function Page() {
  useSyncExternalStore(
    (listener) => {
      pageListeners.add(listener);
      return () => pageListeners.delete(listener);
    },
    () => version,
  );
  const part = shown === undefined ? undefined : parts.get(shown);
  return (
    <div className="editor harness-page">
      {part ? (
        <div className="harness-part" data-part={shown}>
          {createElement(part, { key: version, session })}
        </div>
      ) : null}
      <DialogHost />
      <Toasts />
    </div>
  );
}

async function describe(blob: Blob, name: string) {
  const type = blob.type;
  let width: number | undefined;
  let height: number | undefined;
  if (type.startsWith('image/png') || type.startsWith('image/jpeg')) {
    const bitmap = await createImageBitmap(blob);
    width = bitmap.width;
    height = bitmap.height;
    bitmap.close();
  }
  const text =
    type.startsWith('image/svg') || type.startsWith('text/') ? await blob.text() : undefined;
  return { name, type, size: blob.size, width, height, text };
}

/** The pixel at (x, y) of a PNG or JPEG, as [r, g, b, a]. */
async function pixel(blob: Blob, x: number, y: number) {
  const bitmap = await createImageBitmap(blob);
  const c = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('no 2d context');
  ctx.drawImage(bitmap, 0, 0);
  return Array.from(ctx.getImageData(x, y, 1, 1).data);
}

const lastFiles: Blob[] = [];

const harness = {
  get canvas() {
    return canvas;
  },
  get session() {
    return session;
  },
  apply(ops: Op[]) {
    return canvas.apply(ops, context()).changes.length;
  },
  /** Applies through the session, as the editor does: one undo step. */
  edit(ops: Op[]) {
    return session.apply(ops) !== undefined;
  },
  /** Runs a registered command, as its menu item would. */
  run(id: string, source: ActionSource = 'menu') {
    return actions.run(id, { session, source });
  },
  /** Shows a registered part (`harness.parts`) on the page. */
  show(name: string) {
    shown = name;
    refresh();
  },
  parts,
  addPng(id: string, base64: string, name = `${id}.png`) {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    canvas.apply([{ type: 'addAsset', id, name, mime: 'image/png', bytes }], context());
  },
  async exportFrames(request: Omit<ExportRequest, 'source'>) {
    const result = await exportFrames({ ...request, source: { canvas } });
    lastFiles.splice(0, lastFiles.length, ...result.files.map((f) => f.blob));
    return {
      notes: result.notes,
      unread: result.unread,
      files: await Promise.all(result.files.map((f) => describe(f.blob, f.name))),
    };
  },
  async exportElement(request: Omit<Parameters<typeof exportElement>[0], 'source'>) {
    const result = await exportElement({ ...request, source: { canvas } });
    lastFiles.splice(0, lastFiles.length, ...result.files.map((f) => f.blob));
    return {
      notes: result.notes,
      files: await Promise.all(result.files.map((f) => describe(f.blob, f.name))),
    };
  },
  /** A PNG of this size in one colour, as base64. */
  async makePng(width: number, height: number, color = '#f00') {
    const c = new OffscreenCanvas(width, height);
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('no 2d context');
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, width, height);
    const bytes = new Uint8Array(
      await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer(),
    );
    let text = '';
    for (const byte of bytes) text += String.fromCharCode(byte);
    return btoa(text);
  },
  /** The frame document of a Storybook build of these files (CANVAS-IO-018). */
  storybookDocument(files: Record<string, string | number>, stories?: string[]) {
    // A number is a file of that many zero bytes.
    const folder = new Map(
      Object.entries(files).map(([path, body]) => [
        path,
        new Blob([typeof body === 'number' ? new Uint8Array(body) : body]),
      ]),
    );
    return frameDocument(folder, stories);
  },
  /** A Storybook import's batch for these captures, applied (CANVAS-IO-018). */
  async storybookImport(captured: Captured[], folder = 'storybook-static') {
    let n = 0;
    const written = await importBatch(canvas, folder, captured, undefined, (p) => `${p}${++n}`);
    session.applyOrThrow(written.ops);
    return { tokensLeftOut: written.tokensLeftOut, created: written.created };
  },
  /** Imports files as a drop or pick does, the row centred on `center`. */
  async importFiles(
    files: {
      name: string;
      type?: string;
      base64?: string;
      text?: string;
      path?: string;
      /** The size the file claims, to test limits without its bytes. */
      size?: number;
    }[],
    center = { x: 0, y: 0 },
  ) {
    const read: string[] = [];
    const incoming: Incoming[] = files.map((file) => {
      const bytes =
        file.base64 !== undefined
          ? Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0))
          : new TextEncoder().encode(file.text ?? '');
      return {
        name: file.name,
        type: file.type ?? '',
        path: file.path ?? file.name,
        size: file.size ?? bytes.length,
        bytes: async () => {
          read.push(file.name);
          return bytes;
        },
      };
    });
    const result = await importFiles(session, incoming, { center, unnamed: 'Dropped image' });
    return { ...result, read, entries: result.frames.map((id) => canvas.frame(id)) };
  },
  /** Pastes this clipboard text as the editing part's paste does: plans, then applies. */
  async paste(text: string) {
    const data = new DataTransfer();
    data.setData('text/plain', text);
    const planned = clipboardImport(canvas, session.view.page, data, stageCenter(session));
    if (!planned) return false;
    const { ops, frames } = await planned;
    if (ops.length) session.apply(ops, { select: frames });
    return true;
  },
  /** Every pixel of an exported PNG or JPEG, as RGBA bytes. */
  async pixels(file: number) {
    const blob = lastFiles[file];
    if (!blob) throw new Error('no such file');
    const bitmap = await createImageBitmap(blob);
    const c = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('no 2d context');
    ctx.drawImage(bitmap, 0, 0);
    return Array.from(ctx.getImageData(0, 0, bitmap.width, bitmap.height).data);
  },
  /** Present over the editor (CANVAS-PROTO-019); false with nothing to present. */
  present(frame?: string) {
    return present(session, frame);
  },
  /** Shows the present window's player on the page, as the shell does for `?present`. */
  presentWindow(frame?: string, page?: string) {
    parts.set('present-window', ({ session: open }) => (
      <PresentWindow session={open} frame={frame} page={page} history={browserHistory()} />
    ));
    harness.show('present-window');
  },
  /** The TypeScript parser's reading of an element's attributes, beside the engine's. */
  parseInteractions(attributes: Record<string, string>) {
    return parseInteractions((name) => attributes[name]);
  },
  /** Opens another canvas tab: `canvas` and `session` are the new tab's from now on. */
  newTab(name = 'Second') {
    canvas = Canvas.create();
    session = new CanvasSession(canvas, { author: localAuthor('You') });
    setIoContext(session, { tabName: () => name });
    refresh();
  },
  /** Copies the selected frames as ⌘C does; gives the system clipboard's HTML and text. */
  async copy(cut = false) {
    const copied = cut ? cutFrames(session) : copyFrames(session);
    await copied?.saved;
    return copied && { html: copied.html, text: copied.text };
  },
  pasteFrames(html: string, how?: PasteHow) {
    return pasteFrames(session, html, how);
  },
  /** A copy, cut or paste as the Edit commands make them; gives whether it was taken and the data. */
  clipboardEvent(type: 'copy' | 'cut' | 'paste', data: Record<string, string> = {}) {
    const clipboardData = new DataTransfer();
    for (const [key, value] of Object.entries(data)) clipboardData.setData(key, value);
    const took =
      type === 'paste'
        ? pasteData(session, clipboardData)
        : copyFramesTo(session, clipboardData, type === 'cut');
    return {
      took,
      html: clipboardData.getData('text/html'),
      text: clipboardData.getData('text/plain'),
    };
  },
  pixel(file: number, x: number, y: number) {
    const blob = lastFiles[file];
    if (!blob) throw new Error('no such file');
    return pixel(blob, x, y);
  },
};

declare global {
  interface Window {
    harness: typeof harness;
  }
}
window.harness = harness;

const root = document.getElementById('root');
if (root === null) throw new Error('no #root');
createRoot(root).render(
  <StrictMode>
    <Page />
  </StrictMode>,
);
document.body.dataset['ready'] = 'true';
